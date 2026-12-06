#!/usr/bin/env bash
set -Eeuo pipefail

# ==========================================
# CONFIGURATION (SAFEBROWSER - DEVICE 894365)
# ==========================================

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

TARGET_DEVICE="8943656b"
APP_NAME="safebrowser"
METRO_PORT="${METRO_PORT:-8083}"
PACKAGE_NAME="com.safebrowser"
API_PORT="${API_PORT:-5000}"
OUT_DIR="$HOME/Downloads/release-apks"
APP_DIR="$BASE_DIR/$APP_NAME"
LOG="/tmp/metro-$APP_NAME.log"

mkdir -p "$OUT_DIR"

trap 'echo ""; echo "ERROR: failed at line $LINENO: $BASH_COMMAND"' ERR

# ==========================================
# NODE (nvm) SETUP
# ==========================================

if ! command -v npx >/dev/null 2>&1; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    # shellcheck disable=SC1091
    source "$NVM_DIR/nvm.sh"
  fi
fi

# ==========================================
# CHECK REQUIRED COMMANDS
# ==========================================

for cmd in adb node npm npx curl awk grep sed; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "ERROR: $cmd is not installed (or not in PATH)."
    exit 1
  }
done

echo ""
echo "=========================================="
echo " SAFEBROWSER BUILD + RUN ON DEVICE $TARGET_DEVICE"
echo "=========================================="

# ==========================================
# HELPERS
# ==========================================

is_target_connected() {
  adb devices | awk -v d="$TARGET_DEVICE" '$1 == d && $2 == "device" { f=1 } END { exit !f }'
}

deps_ok() {
  local dir="$1"
  [[ -d "$dir/node_modules" ]] || return 1
  node -e '
    const fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    const pkg = require(path.join(dir, "package.json"));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    const exts = ["", ".js", ".ts", ".tsx", ".json", "/index.js", "/index.ts", "/index.tsx"];
    const ok = p => exts.some(e => { try { return fs.statSync(p + e).isFile(); } catch { return false; } });
    let bad = [];
    for (const d of deps) {
      const pd = path.join(dir, "node_modules", d);
      let p;
      try { p = JSON.parse(fs.readFileSync(path.join(pd, "package.json"))); }
      catch { bad.push(d + " (missing)"); continue; }
      for (const f of ["react-native", "main"]) {
        if (typeof p[f] === "string" && p[f] && !ok(path.join(pd, p[f]))) {
          bad.push(d + " (broken: " + f + " -> " + p[f] + ")");
        }
      }
    }
    if (bad.length) { console.log("  Problem packages: " + bad.join(", ")); process.exit(1); }
  ' "$dir"
}

native_linked() {
  local dir="$1"
  local list="$dir/android/app/build/generated/autolinking/src/main/java/com/facebook/react/PackageList.java"
  [[ -f "$list" ]] || return 1
  local missing
  missing="$(node -e '
    const fs = require("fs"), path = require("path");
    const [dir, list] = process.argv.slice(1);
    const txt = fs.readFileSync(list, "utf8");
    const pkg = require(path.join(dir, "package.json"));
    const out = [];
    for (const d of Object.keys(pkg.dependencies || {})) {
      if (d === "react-native") continue;
      if (fs.existsSync(path.join(dir, "node_modules", d, "android", "build.gradle")) && !txt.includes("// " + d + "\n")) out.push(d);
    }
    console.log(out.join(" "));
  ' "$dir" "$list")"
  if [[ -n "$missing" ]]; then
    echo "  Not linked: $missing"
    return 1
  fi
}

ensure_dev_server_port() {
  local dir="$1" port="$2"
  local props="$dir/android/gradle.properties"

  touch "$props"
  if grep -q '^reactNativeDevServerPort=' "$props"; then
    sed -i "s/^reactNativeDevServerPort=.*/reactNativeDevServerPort=$port/" "$props"
  else
    printf '\n# Metro dev server port (managed by safebrowser device script)\nreactNativeDevServerPort=%s\n' "$port" >> "$props"
  fi
}

stop_port() {
  local port="$1"
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "$port/tcp" >/dev/null 2>&1 || true
  elif command -v lsof >/dev/null 2>&1; then
    lsof -ti "tcp:$port" | xargs -r kill 2>/dev/null || true
  fi
}

# ==========================================
# [1/6] VERIFY DEVICE 894365 IS CONNECTED
# ==========================================

echo ""
echo "[1/6] Checking ADB connection for device $TARGET_DEVICE..."

adb start-server >/dev/null

if ! is_target_connected; then
  echo "ERROR: Physical device '$TARGET_DEVICE' is not connected or not authorized."
  echo "Check USB cable, USB debugging permission on device $TARGET_DEVICE, and run 'adb devices'."
  adb devices
  exit 1
fi

echo "Target Device Ready: $TARGET_DEVICE"

# ==========================================
# [2/6] BUILD SAFEBROWSER APK
# ==========================================

echo ""
echo "[2/6] Building $APP_NAME for device $TARGET_DEVICE..."

if [[ ! -f "$APP_DIR/package.json" ]]; then
  echo "ERROR: package.json missing in $APP_DIR"
  exit 1
fi

DEPS_CHANGED=false

if ! deps_ok "$APP_DIR"; then
  DEPS_CHANGED=true
  echo "Dependencies missing/broken for $APP_NAME -> running npm install..."
  ( cd "$APP_DIR" && npm install )

  if ! deps_ok "$APP_DIR"; then
    echo "Still broken -> clean reinstall (rm -rf node_modules)..."
    ( cd "$APP_DIR" && rm -rf node_modules && npm install )
    deps_ok "$APP_DIR" || { echo "ERROR: dependencies broken for $APP_NAME"; exit 1; }
  fi
fi

ensure_dev_server_port "$APP_DIR" "$METRO_PORT"

(
  cd "$APP_DIR/android"
  chmod +x ./gradlew
  if [[ "$DEPS_CHANGED" == true ]]; then
    echo "Dependencies changed -> clean build..."
    ./gradlew clean
  fi
  ./gradlew assembleDebug
)

if ! native_linked "$APP_DIR"; then
  echo "Native modules missing from $APP_NAME build -> clean rebuild..."
  (
    cd "$APP_DIR/android"
    rm -rf app/build app/.cxx build
    ./gradlew clean
    ./gradlew assembleDebug
  )
  native_linked "$APP_DIR" || { echo "ERROR: native modules still not linked for $APP_NAME"; exit 1; }
fi

APK="$APP_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
if [[ ! -f "$APK" ]]; then
  echo "ERROR: APK not found: $APK"
  exit 1
fi

cp "$APK" "$OUT_DIR/$APP_NAME-debug.apk"
echo "BUILD SUCCESSFUL: $OUT_DIR/$APP_NAME-debug.apk"

# ==========================================
# [3/6] INSTALL SAFEBROWSER ON 894365
# ==========================================

echo ""
echo "[3/6] Installing $APP_NAME on device $TARGET_DEVICE..."

if ! is_target_connected; then
  echo "ERROR: Device $TARGET_DEVICE disconnected."
  exit 1
fi

if ! adb -s "$TARGET_DEVICE" install -r "$OUT_DIR/$APP_NAME-debug.apk"; then
  echo "Install failed (signature mismatch?) -> reinstalling $PACKAGE_NAME cleanly..."
  adb -s "$TARGET_DEVICE" uninstall "$PACKAGE_NAME" >/dev/null 2>&1 || true
  adb -s "$TARGET_DEVICE" install "$OUT_DIR/$APP_NAME-debug.apk"
fi

echo "INSTALL SUCCESSFUL: $PACKAGE_NAME -> $TARGET_DEVICE"

# ==========================================
# [4/6] ADB REVERSE + START METRO (8083)
# ==========================================

echo ""
echo "[4/6] Configuring ADB reverse and starting Metro on port $METRO_PORT..."

adb -s "$TARGET_DEVICE" reverse "tcp:$METRO_PORT" "tcp:$METRO_PORT"
adb -s "$TARGET_DEVICE" reverse "tcp:$API_PORT" "tcp:$API_PORT"

stop_port "$METRO_PORT"
sleep 1

(
  cd "$APP_DIR"
  nohup npx react-native start --port "$METRO_PORT" --reset-cache \
    > "$LOG" 2>&1 < /dev/null &
  echo $! > "/tmp/metro-$APP_NAME.pid"
)

# ==========================================
# [5/6] WAIT FOR METRO + VERIFY BUNDLE
# ==========================================

echo ""
echo "[5/6] Waiting for Metro on port $METRO_PORT and verifying JS bundle..."

ready=false
for ((i=1; i<=90; i++)); do
  if curl -fsS "http://127.0.0.1:$METRO_PORT/status" 2>/dev/null |
     grep -q "packager-status:running"; then
    ready=true
    break
  fi
  sleep 1
done

if [[ "$ready" != true ]]; then
  echo "ERROR: Metro failed to start for $APP_NAME."
  tail -30 "$LOG" || true
  exit 1
fi

code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 600 \
  "http://127.0.0.1:$METRO_PORT/index.bundle?platform=android&dev=true&minify=false" || echo 000)"

if [[ "$code" != "200" ]]; then
  echo "ERROR: JS bundle for $APP_NAME failed (HTTP $code)."
  grep -A8 "ERROR" "$LOG" | tail -30 || tail -30 "$LOG"
  exit 1
fi

echo "BUNDLE OK: $APP_NAME"

if ! curl -s -o /dev/null --max-time 3 "http://127.0.0.1:$API_PORT"; then
  echo ""
  echo "WARNING: Backend is not responding on port $API_PORT."
  echo "         Start it with: cd \"$BASE_DIR/server\" && npm run dev"
fi

# ==========================================
# [6/6] LAUNCH SAFEBROWSER ON 894365
# ==========================================

echo ""
echo "[6/6] Launching $PACKAGE_NAME on device $TARGET_DEVICE..."

if ! is_target_connected; then
  echo "ERROR: Device $TARGET_DEVICE disconnected."
  exit 1
fi

adb -s "$TARGET_DEVICE" reverse "tcp:$METRO_PORT" "tcp:$METRO_PORT"
adb -s "$TARGET_DEVICE" reverse "tcp:$API_PORT" "tcp:$API_PORT"

adb -s "$TARGET_DEVICE" shell am force-stop "$PACKAGE_NAME" || true
adb -s "$TARGET_DEVICE" shell monkey \
  -p "$PACKAGE_NAME" \
  -c android.intent.category.LAUNCHER 1 >/dev/null

echo ""
echo "=========================================="
echo " SAFEBROWSER RUN COMPLETE ON $TARGET_DEVICE"
echo "=========================================="
echo "Device     : $TARGET_DEVICE"
echo "Package    : $PACKAGE_NAME"
echo "Metro Port : $METRO_PORT"
echo "APK File   : $OUT_DIR/$APP_NAME-debug.apk"
echo "Metro Log  : $LOG"