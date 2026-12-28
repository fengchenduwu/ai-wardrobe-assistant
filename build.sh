#!/usr/bin/env bash
# 衣橱助理 v1 手动构建流水线：aapt2 + javac + d8 + zipalign + apksigner
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"
export JAVA_HOME="$ROOT/toolchain/jdk-17.0.21.1+2"
export PATH="$JAVA_HOME/bin:$PATH"
BT="$ROOT/toolchain/android-sdk/build-tools/34.0.0"
ANDROID_JAR="$ROOT/toolchain/android-sdk/platforms/android-34/android.jar"
SRC="$ROOT/app/src/main"
OUT="$ROOT/build"
rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "== aapt2 compile =="
"$BT/aapt2" compile --dir "$SRC/res" -o "$OUT/compiled.zip"

echo "== aapt2 link =="
"$BT/aapt2" link -o "$OUT/unsigned.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$SRC/AndroidManifest.xml" \
  -A "$SRC/assets" \
  --java "$OUT/gen" \
  "$OUT/compiled.zip"

echo "== javac =="
find "$SRC/java" "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
javac -encoding UTF-8 -source 8 -target 8 -cp "$ANDROID_JAR:$ROOT/app/libs/ort-classes.jar" -d "$OUT/classes" @"$OUT/sources.txt"

echo "== d8 =="
"$BT/d8" --lib "$ANDROID_JAR" --min-api 26 --output "$OUT/dex" $(find "$OUT/classes" -name '*.class') "$ROOT/app/libs/ort-classes.jar"

echo "== package dex =="
cp "$OUT/unsigned.apk" "$OUT/with-dex.apk"
(cd "$OUT/dex" && zip -q "$OUT/with-dex.apk" classes.dex)
mkdir -p "$OUT/lib/arm64-v8a"
cp "$SRC/jniLibs/arm64-v8a/"*.so "$OUT/lib/arm64-v8a/"
(cd "$OUT" && zip -q -r "$OUT/with-dex.apk" lib)

echo "== zipalign =="
"$BT/zipalign" -f 4 "$OUT/with-dex.apk" "$OUT/aligned.apk"

if [ ! -f "$ROOT/wardrobe.keystore" ]; then
  echo "== generate self-signed keystore =="
  keytool -genkeypair -keystore "$ROOT/wardrobe.keystore" -alias yichu \
    -keyalg RSA -keysize 2048 -validity 3650 \
    -storepass ${KEYSTORE_PASSWORD:?set KEYSTORE_PASSWORD} -keypass ${KEYSTORE_PASSWORD:?set KEYSTORE_PASSWORD} \
    -dname "CN=Yichu Assistant, OU=Prototype, O=Yichu, L=Shanxi, ST=Shanxi, C=CN"
fi

echo "== apksigner sign =="
mkdir -p "$ROOT/dist"
"$BT/apksigner" sign --ks "$ROOT/wardrobe.keystore" --ks-key-alias yichu \
  --ks-pass pass:${KEYSTORE_PASSWORD:?set KEYSTORE_PASSWORD} --key-pass pass:${KEYSTORE_PASSWORD:?set KEYSTORE_PASSWORD} \
  --out "$ROOT/dist/ai-wardrobe-v1.apk" "$OUT/aligned.apk"

echo "== apksigner verify =="
"$BT/apksigner" verify --verbose --print-certs "$ROOT/dist/ai-wardrobe-v1.apk"
echo "BUILD OK: $ROOT/dist/ai-wardrobe-v1.apk"
ls -lh "$ROOT/dist/ai-wardrobe-v1.apk"
