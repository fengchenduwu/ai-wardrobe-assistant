package com.yichu.assistant;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_EXPORT = 2001;
    private static final int REQ_IMPORT = 2002;
    private static final int REQ_NOTIFY_PERMISSION = 3001;
    private static final String API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
    private static final String DEFAULT_MODEL = "glm-4.6v-flash";

    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private File cameraFile;
    private String pendingExportJson;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setTextZoom(100);

        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;

                Intent launch;
                if (params.isCaptureEnabled()) {
                    // 拍照入口：直接拉起系统相机，不走选择器（部分机型选择器不显示拍照项）
                    launch = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    cameraFile = new File(getCacheDir(), "camera_" + System.currentTimeMillis() + ".jpg");
                    Uri cameraUri = CacheFileProvider.uriFor(cameraFile.getName());
                    launch.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                    launch.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                            | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } else {
                    Intent gallery = new Intent(Intent.ACTION_GET_CONTENT);
                    gallery.setType("image/*");
                    gallery.addCategory(Intent.CATEGORY_OPENABLE);
                    gallery.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    launch = Intent.createChooser(gallery, "选择衣服照片");
                }
                try {
                    startActivityForResult(launch, REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        webView.addJavascriptInterface(new Bridge(), "AndroidBridge");
        webView.loadUrl("file:///android_asset/index.html");

        if (NotifyScheduler.isEnabled(this)) {
            requestNotifyPermissionIfNeeded();
            NotifyScheduler.schedule(this);
        }
    }

    private void requestNotifyPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_NOTIFY_PERMISSION);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            Uri[] results = null;
            if (resultCode == RESULT_OK) {
                if (data != null && data.getClipData() != null) {
                    ClipData clip = data.getClipData();
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data != null && data.getData() != null) {
                    results = new Uri[]{data.getData()};
                } else if (cameraFile != null && cameraFile.exists() && cameraFile.length() > 0) {
                    results = new Uri[]{Uri.fromFile(cameraFile)};
                }
            }
            if (fileCallback != null) {
                fileCallback.onReceiveValue(results);
                fileCallback = null;
            }
        } else if (requestCode == REQ_EXPORT) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null
                    && pendingExportJson != null) {
                try (OutputStream os = getContentResolver().openOutputStream(data.getData())) {
                    if (os != null) os.write(pendingExportJson.getBytes(StandardCharsets.UTF_8));
                    evalJs("window.__toastNative && window.__toastNative('备份已导出')");
                } catch (Exception ignored) {
                }
            }
            pendingExportJson = null;
        } else if (requestCode == REQ_IMPORT) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                try {
                    String text = readAll(data.getData());
                    evalJs("window.__importBackupJson(" + JSONObject.quote(text) + ")");
                } catch (Exception ignored) {
                }
            }
        }
    }

    private String readAll(Uri uri) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (InputStream is = getContentResolver().openInputStream(uri);
             BufferedReader reader = new BufferedReader(
                     new InputStreamReader(is, StandardCharsets.UTF_8))) {
            char[] buf = new char[8192];
            int n;
            while ((n = reader.read(buf)) > 0) sb.append(buf, 0, n);
        }
        return sb.toString();
    }

    private void evalJs(final String js) {
        runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private void callback(String id, JSONObject payload) {
        evalJs("window.__aiCallback(" + JSONObject.quote(id) + ","
                + JSONObject.quote(payload.toString()) + ")");
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(NotifyScheduler.PREFS, MODE_PRIVATE);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    /* ---------------- JS Bridge ---------------- */
    public class Bridge {
        @JavascriptInterface
        public void whiteBackground(final String id, final String dataUrl) {
            new Thread(() -> {
                String out = Matting.whiteBackground(MainActivity.this, dataUrl);
                evalJs("window.__mattingCallback(" + JSONObject.quote(id) + ","
                        + JSONObject.quote(out) + ")");
            }).start();
        }

        @JavascriptInterface
        public String getNativeSettings() {
            try {
                String key = prefs().getString("api_key", "");
                JSONObject obj = new JSONObject();
                obj.put("inApp", true);
                obj.put("hasKey", key != null && !key.isEmpty());
                obj.put("maskedKey", maskKey(key));
                obj.put("model", prefs().getString("model", DEFAULT_MODEL));
                obj.put("notifyEnabled", NotifyScheduler.isEnabled(MainActivity.this));
                obj.put("exactAlarm", NotifyScheduler.canExact(MainActivity.this));
                obj.put("notifyPermission", Build.VERSION.SDK_INT < 33
                        || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        == PackageManager.PERMISSION_GRANTED);
                return obj.toString();
            } catch (Exception e) {
                return "{\"inApp\":true,\"hasKey\":false,\"model\":\"" + DEFAULT_MODEL + "\"}";
            }
        }

        private String maskKey(String key) {
            if (key == null || key.isEmpty()) return "";
            if (key.length() <= 8) return "****";
            return key.substring(0, 4) + "****" + key.substring(key.length() - 4);
        }

        @JavascriptInterface
        public void saveApiSettings(String key, String model) {
            SharedPreferences.Editor editor = prefs().edit();
            if (key != null && !key.trim().isEmpty()) editor.putString("api_key", key.trim());
            editor.putString("model",
                    model == null || model.trim().isEmpty() ? DEFAULT_MODEL : model.trim());
            editor.apply();
        }

        @JavascriptInterface
        public void setDailyNotify(boolean enabled) {
            prefs().edit().putBoolean(NotifyScheduler.KEY_NOTIFY, enabled).apply();
            runOnUiThread(() -> {
                if (enabled) requestNotifyPermissionIfNeeded();
                NotifyScheduler.schedule(MainActivity.this);
            });
        }

        @JavascriptInterface
        public void openExactAlarmSettings() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 31) {
                    try {
                        Intent intent = new Intent(
                                android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                Uri.parse("package:" + getPackageName()));
                        startActivity(intent);
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public void exportBackup(String json) {
            pendingExportJson = json;
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("application/json");
                intent.putExtra(Intent.EXTRA_TITLE, "yichu-backup.json");
                try {
                    startActivityForResult(intent, REQ_EXPORT);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void importBackup() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(intent, REQ_IMPORT);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void testConnection(final String callbackId, String ignored) {
            new Thread(() -> {
                JSONObject payload = new JSONObject();
                try {
                    String key = prefs().getString("api_key", "");
                    if (key == null || key.isEmpty()) {
                        payload.put("ok", false);
                        payload.put("error", "还没填 API Key");
                        callback(callbackId, payload);
                        return;
                    }
                    JSONObject body = new JSONObject();
                    body.put("model", prefs().getString("model", DEFAULT_MODEL));
                    JSONArray messages = new JSONArray();
                    JSONObject msg = new JSONObject();
                    msg.put("role", "user");
                    msg.put("content", "ping");
                    messages.put(msg);
                    body.put("messages", messages);
                    body.put("max_tokens", 1);
                    ApiResult result = postJson(body, key);
                    payload.put("ok", result.ok);
                    if (!result.ok) payload.put("error", result.error);
                } catch (Exception e) {
                    try {
                        payload.put("ok", false);
                        payload.put("error", "网络失败，请检查网络后重试");
                    } catch (Exception ignored2) {
                    }
                }
                callback(callbackId, payload);
            }).start();
        }

        @JavascriptInterface
        public void recognizeGarment(final String callbackId, final String imageDataUrl) {
            new Thread(() -> {
                JSONObject payload = new JSONObject();
                try {
                    String key = prefs().getString("api_key", "");
                    if (key == null || key.isEmpty()) {
                        payload.put("ok", false);
                        payload.put("error", "AI 识别未开通");
                        payload.put("code", "no_key");
                        callback(callbackId, payload);
                        return;
                    }
                    String prompt = "你是一个衣物识别助手。看这张衣服照片，只返回一个 JSON 对象，不要任何解释文字，不要 markdown 代码块。"
                            + "字段：name（简短中文名称，如\"黑色羽绒服\"）、category（只能是 上装/下装/外套/鞋子/配饰/贴身 之一；内衣内裤袜子睡衣归贴身，丝袜归配饰）、"
                            + "color（主色中文）、tempMin（适合温度下限，数字，摄氏度）、tempMax（适合温度上限，数字）、"
                            + "season（春/夏/秋/冬/春秋 之一）、styleTags（风格标签数组，2到4个中文短词）。";
                    JSONObject body = new JSONObject();
                    body.put("model", prefs().getString("model", DEFAULT_MODEL));
                    body.put("temperature", 0.2);
                    JSONArray content = new JSONArray();
                    JSONObject textPart = new JSONObject();
                    textPart.put("type", "text");
                    textPart.put("text", prompt);
                    content.put(textPart);
                    JSONObject imagePart = new JSONObject();
                    imagePart.put("type", "image_url");
                    JSONObject imageUrl = new JSONObject();
                    imageUrl.put("url", imageDataUrl);
                    imagePart.put("image_url", imageUrl);
                    content.put(imagePart);
                    JSONObject msg = new JSONObject();
                    msg.put("role", "user");
                    msg.put("content", content);
                    JSONArray messages = new JSONArray();
                    messages.put(msg);
                    body.put("messages", messages);

                    ApiResult result = postJson(body, key);
                    if (!result.ok) {
                        payload.put("ok", false);
                        payload.put("error", result.error);
                        payload.put("code", result.code);
                    } else {
                        JSONObject resp = new JSONObject(result.body);
                        String text = resp.getJSONArray("choices")
                                .getJSONObject(0).getJSONObject("message").getString("content");
                        payload.put("ok", true);
                        payload.put("result", text);
                    }
                } catch (Exception e) {
                    try {
                        payload.put("ok", false);
                        payload.put("error", "识别失败，请手动归类或稍后重试");
                        payload.put("code", "parse_error");
                    } catch (Exception ignored) {
                    }
                }
                callback(callbackId, payload);
            }).start();
        }
        @JavascriptInterface
        public void generateTryOn(final String callbackId, final String prompt) {
            new Thread(() -> {
                JSONObject payload = new JSONObject();
                try {
                    String key = prefs().getString("api_key", "");
                    if (key == null || key.isEmpty()) {
                        payload.put("ok", false);
                        payload.put("error", "还没填智谱 Key，先到 AI 识别设置填好");
                        payload.put("code", "no_key");
                        callback(callbackId, payload);
                        return;
                    }
                    JSONObject body = new JSONObject();
                    body.put("model", "cogview-3-flash");
                    body.put("prompt", prompt);
                    body.put("size", "768x1344");
                    ApiResult res = postJsonTo(
                            "https://open.bigmodel.cn/api/paas/v4/images/generations", body, key);
                    if (!res.ok) {
                        payload.put("ok", false);
                        payload.put("error", res.error);
                        payload.put("code", res.code);
                        callback(callbackId, payload);
                        return;
                    }
                    JSONObject json = new JSONObject(res.body);
                    String imgUrl = json.getJSONArray("data").getJSONObject(0).getString("url");
                    HttpURLConnection conn = (HttpURLConnection) new URL(imgUrl).openConnection();
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(60000);
                    java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                    try (InputStream in = conn.getInputStream()) {
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                    }
                    conn.disconnect();
                    String b64 = android.util.Base64.encodeToString(
                            bos.toByteArray(), android.util.Base64.NO_WRAP);
                    payload.put("ok", true);
                    payload.put("image", "data:image/png;base64," + b64);
                } catch (Exception e) {
                    try {
                        payload.put("ok", false);
                        payload.put("error", "生成失败，请稍后重试");
                        payload.put("code", "gen_fail");
                    } catch (Exception ignored) { }
                }
                callback(callbackId, payload);
            }).start();
        }
    }

    private static class ApiResult {
        boolean ok;
        String body = "";
        String error = "";
        String code = "";
    }

    private ApiResult postJson(JSONObject body, String apiKey) {
        return postJsonTo(API_URL, body, apiKey);
    }

    private ApiResult postJsonTo(String endpoint, JSONObject body, String apiKey) {
        ApiResult result = new ApiResult();
        HttpURLConnection conn = null;
        try {
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(60000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("Authorization", "Bearer " + apiKey);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = conn.getResponseCode();
            InputStream stream = status >= 200 && status < 300
                    ? conn.getInputStream() : conn.getErrorStream();
            StringBuilder sb = new StringBuilder();
            if (stream != null) {
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    char[] buf = new char[4096];
                    int n;
                    while ((n = reader.read(buf)) > 0) sb.append(buf, 0, n);
                }
            }
            result.body = sb.toString();
            if (status >= 200 && status < 300) {
                result.ok = true;
            } else if (status == 401 || status == 403) {
                result.error = "API Key 无效，请在高级设置里检查";
                result.code = "unauthorized";
            } else if (status == 429) {
                result.error = "识别太频繁被限速了，稍等一下再试";
                result.code = "rate_limited";
            } else {
                result.error = "识别服务返回错误（" + status + "），请稍后重试";
                result.code = "http_" + status;
            }
        } catch (Exception e) {
            result.ok = false;
            result.error = "网络失败，请检查网络后重试";
            result.code = "network";
        } finally {
            if (conn != null) conn.disconnect();
        }
        return result;
    }
}
