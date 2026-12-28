package com.yichu.assistant;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.FloatBuffer;
import java.util.Collections;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/** 手机本地 AI 抠图：u2netp 模型（4.7MB，Apache-2.0）在设备上跑，不联网、不占服务器算力。 */
public final class Matting {
    private static OrtEnvironment env;
    private static OrtSession session;

    private Matting() {}

    private static synchronized OrtSession session(Context ctx) throws Exception {
        if (session == null) {
            env = OrtEnvironment.getEnvironment();
            InputStream in = ctx.getAssets().open("u2netp.onnx");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[65536];
            int n;
            while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
            in.close();
            OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
            opts.setIntraOpNumThreads(2);
            session = env.createSession(buf.toByteArray(), opts);
        }
        return session;
    }

    /** 输入 dataURL 或纯 base64 JPEG，输出白底方形图 dataURL；失败返回空串。 */
    public static String whiteBackground(Context ctx, String dataUrl) {
        try {
            String b64 = dataUrl;
            int comma = b64.indexOf(',');
            if (comma >= 0) b64 = b64.substring(comma + 1);
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            Bitmap src = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (src == null) return "";
            int maxSide = 1000;
            float scale = Math.min(1f, (float) maxSide / Math.max(src.getWidth(), src.getHeight()));
            int w = Math.max(1, Math.round(src.getWidth() * scale));
            int h = Math.max(1, Math.round(src.getHeight() * scale));
            Bitmap img = Bitmap.createScaledBitmap(src, w, h, true);

            Bitmap small = Bitmap.createScaledBitmap(img, 320, 320, true);
            int[] px = new int[320 * 320];
            small.getPixels(px, 0, 320, 0, 0, 320, 320);
            float[] mean = {0.485f, 0.456f, 0.406f};
            float[] std = {0.229f, 0.224f, 0.225f};
            FloatBuffer tensor = FloatBuffer.allocate(3 * 320 * 320);
            for (int c = 0; c < 3; c++) {
                for (int i = 0; i < 320 * 320; i++) {
                    int p = px[i];
                    int v = c == 0 ? Color.red(p) : c == 1 ? Color.green(p) : Color.blue(p);
                    tensor.put((v / 255f - mean[c]) / std[c]);
                }
            }
            tensor.rewind();
            OrtSession s = session(ctx);
            String inputName = s.getInputNames().iterator().next();
            float[][][][] out;
            try (OnnxTensor t = OnnxTensor.createTensor(env, tensor, new long[]{1, 3, 320, 320});
                 OrtSession.Result r = s.run(Collections.singletonMap(inputName, t))) {
                out = (float[][][][]) r.get(0).getValue();
            }
            float min = Float.MAX_VALUE, max = -Float.MAX_VALUE;
            for (int y = 0; y < 320; y++) for (int x = 0; x < 320; x++) {
                float v = out[0][0][y][x];
                if (v < min) min = v;
                if (v > max) max = v;
            }
            float range = Math.max(1e-6f, max - min);
            int[] maskPx = new int[320 * 320];
            for (int y = 0; y < 320; y++) for (int x = 0; x < 320; x++) {
                int a = Math.round((out[0][0][y][x] - min) / range * 255f);
                maskPx[y * 320 + x] = Color.argb(a, 255, 255, 255);
            }
            Bitmap maskSmall = Bitmap.createBitmap(maskPx, 320, 320, Bitmap.Config.ARGB_8888);
            Bitmap mask = Bitmap.createScaledBitmap(maskSmall, w, h, true);

            // 衣服包围盒（mask>0.5）
            int[] mp = new int[w * h];
            mask.getPixels(mp, 0, w, 0, 0, w, h);
            int minX = w, minY = h, maxX = -1, maxY = -1, fg = 0;
            for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
                if (Color.alpha(mp[y * w + x]) > 128) {
                    fg++;
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                }
            }
            float fgRatio = (float) fg / (w * h);
            if (maxX < minX || fgRatio < 0.02f || fgRatio > 0.95f) return "";

            // 白底合成：先画白，再用 mask 的 alpha 贴衣服
            Bitmap comp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(comp);
            canvas.drawColor(Color.WHITE);
            Bitmap garment = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            int[] ip = new int[w * h];
            img.getPixels(ip, 0, w, 0, 0, w, h);
            for (int i = 0; i < w * h; i++) {
                ip[i] = (Color.alpha(mp[i]) << 24) | (ip[i] & 0x00FFFFFF);
            }
            garment.setPixels(ip, 0, w, 0, 0, w, h);
            canvas.drawBitmap(garment, 0, 0, new Paint(Paint.FILTER_BITMAP_FLAG));

            int pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.06f) + 8;
            int sx = Math.max(0, minX - pad), sy = Math.max(0, minY - pad);
            int sw = Math.min(w - sx, (maxX - minX + 1) + pad * 2);
            int sh = Math.min(h - sy, (maxY - minY + 1) + pad * 2);
            Bitmap outBmp = Bitmap.createBitmap(1000, 1000, Bitmap.Config.ARGB_8888);
            Canvas oc = new Canvas(outBmp);
            oc.drawColor(Color.WHITE);
            float os = Math.min(1000f / sw, 1000f / sh);
            int dw = Math.round(sw * os), dh = Math.round(sh * os);
            oc.drawBitmap(comp, new Rect(sx, sy, sx + sw, sy + sh),
                    new Rect((1000 - dw) / 2, (1000 - dh) / 2, (1000 + dw) / 2, (1000 + dh) / 2),
                    new Paint(Paint.FILTER_BITMAP_FLAG));
            ByteArrayOutputStream jpg = new ByteArrayOutputStream();
            outBmp.compress(Bitmap.CompressFormat.JPEG, 88, jpg);
            return "data:image/jpeg;base64," + Base64.encodeToString(jpg.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable t) {
            return "";
        }
    }
}
