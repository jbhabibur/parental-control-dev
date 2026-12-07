#!/usr/bin/env bash
set -Eeuo pipefail

# ==========================================
# CONFIGURATION
# ==========================================

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

API_PORT="${API_PORT:-5000}"
OUT_DIR="$HOME/Downloads/release-apks"

mkdir -p "$OUT_DIR"

# app:metro_port:package
APPS=(
  "parent:8081:com.parentapp"
  "child:8082:com.childapp"
  "safebrowser:8083:com.safebrowser"
)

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
echo " PARENTAL CONTROL BUILD + INSTALL + RUN"
echo "=========================================="

# ==========================================
# HELPERS
# ==========================================

# Returns all target ADB device serials for a given app name.
devices_for() {
  case "$1" in
    parent)
      printf '%s\n' "$PARENT_DEVICE"
      ;;
    child|safebrowser)
      printf '%s\n' "${CHILD_BROWSER_DEVICES[@]}"
      ;;
  esac
}

is_connected() {
  adb devices | awk -v d="$1" '$1 == d && $2 == "device" { f=1 } END { exit !f }'
}

# Returns 0 if every dependency in package.json is installed and its
# entry file (react-native / main field) actually exists.
deps_ok() {
  local app_dir="$1"
  [[ -d "$app_dir/node_modules" ]] || return 1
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
  ' "$app_dir"
}

# Returns 0 if every dependency that has native Android code appears in the
# generated PackageList.java (i.e. it is compiled into the APK).
native_linked() {
  local app_dir="$1"
  local list="$app_dir/android/app/build/generated/autolinking/src/main/java/com/facebook/react/PackageList.java"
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
  ' "$app_dir" "$list")"
  if [[ -n "$missing" ]]; then
    echo "  Not linked: $missing"
    return 1
  fi
}

# Make sure the app asks Metro on the right port.
ensure_dev_server_port() {
  local app_dir="$1" port="$2"
  local props="$app_dir/android/gradle.properties"

  if grep -q '^reactNativeDevServerPort=' "$props"; then
    sed -i "s/^reactNativeDevServerPort=.*/reactNativeDevServerPort=$port/" "$props"
  else
    printf '\n# Metro dev server port (managed by first-build.sh)\nreactNativeDevServerPort=%s\n' "$port" >> "$props"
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
# DETECT CONNECTED DEVICES & REQUIRE PARENT EMULATOR
# ==========================================

echo ""
echo "[1/8] Detecting ADB devices (Parent emulator is required)..."

adb start-server >/dev/null

mapfile -t DEVICES < <(
  adb devices | awk '$2 == "device" {print $1}'
)

if [[ ${#DEVICES[@]} -eq 0 ]]; then
  echo "ERROR: No authorized ADB devices found."
  echo "Start an emulator (required for Parent) and/or connect physical Android devices (USB debugging ON)."
  adb devices
  exit 1
fi

EMULATOR_DEVICE="$(printf '%s\n' "${DEVICES[@]}" | awk '/^emulator-/ {print; exit}')"

# Parent app requires an emulator; exit full script if missing.
if [[ -z "$EMULATOR_DEVICE" ]]; then
  echo "ERROR: Parent target (emulator) not found. Exiting script."
  exit 1
fi

echo "Connected devices:"
printf ' - %s\n' "${DEVICES[@]}"

# ==========================================
# ASSIGN DEVICES
# - Emulator: Parent app only
# - Physical Android devices: Child + SafeBrowser
#   (falls back to emulator if no physical device is connected)
# ==========================================

echo ""
echo "[2/8] Assigning devices..."

PARENT_DEVICE="$EMULATOR_DEVICE"

mapfile -t PHYSICAL_DEVICES < <(
  printf '%s\n' "${DEVICES[@]}" | awk '$0 !~ /^emulator-/ {print}'
)

if [[ ${#PHYSICAL_DEVICES[@]} -gt 0 ]]; then
  CHILD_BROWSER_DEVICES=("${PHYSICAL_DEVICES[@]}")
else
  echo "WARNING: No physical Android devices found. Child + SafeBrowser will fall back to $EMULATOR_DEVICE."
  CHILD_BROWSER_DEVICES=("$EMULATOR_DEVICE")
fi

echo ""
echo "Device Assignment:"
echo "Parent (emulator only)     -> $PARENT_DEVICE"
echo "Child + SafeBrowser active -> ${CHILD_BROWSER_DEVICES[*]}"

for d in "$PARENT_DEVICE" "${CHILD_BROWSER_DEVICES[@]}"; do
  if ! is_connected "$d"; then
    echo "ERROR: Device $d is not connected/authorized."
    exit 1
  fi
done

# ==========================================
# BUILD ALL APKs
# ==========================================

echo ""
echo "[3/8] Building applications..."

for entry in "${APPS[@]}"; do

  IFS=: read -r app port package <<< "$entry"

  APP_DIR="$BASE_DIR/$app"

  echo ""
  echo "------------------------------------------"
  echo "Building: $app"
  echo "------------------------------------------"

  if [[ ! -f "$APP_DIR/package.json" ]]; then
    echo "ERROR: package.json missing in $APP_DIR"
    exit 1
  fi

  DEPS_CHANGED=false

  if ! deps_ok "$APP_DIR"; then
    DEPS_CHANGED=true
    echo "Dependencies missing/broken for $app -> running npm install..."
    ( cd "$APP_DIR" && npm install )

    if ! deps_ok "$APP_DIR"; then
      echo "Still broken -> clean reinstall (rm -rf node_modules)..."
      ( cd "$APP_DIR" && rm -rf node_modules && npm install )
      deps_ok "$APP_DIR" || { echo "ERROR: dependencies broken for $app"; exit 1; }
    fi
  fi

  ensure_dev_server_port "$APP_DIR" "$port"

  (
    cd "$APP_DIR/android"
    chmod +x ./gradlew
    if [[ "$DEPS_CHANGED" == true ]]; then
      echo "Dependencies changed -> clean build..."
      ./gradlew clean
    fi
    ./gradlew assembleDebug
  )

  # Every native package must be autolinked into the APK, otherwise the app
  # crashes with "TurboModuleRegistry ... could not be found".
  if ! native_linked "$APP_DIR"; then
    echo "Native modules missing from $app build -> clean rebuild..."
    (
      cd "$APP_DIR/android"
      rm -rf app/build app/.cxx build
      ./gradlew clean
      ./gradlew assembleDebug
    )
    native_linked "$APP_DIR" || { echo "ERROR: native modules still not linked for $app"; exit 1; }
  fi

  APK="$APP_DIR/android/app/build/outputs/apk/debug/app-debug.apk"

  if [[ ! -f "$APK" ]]; then
    echo "ERROR: APK not found: $APK"
    exit 1
  fi

  cp "$APK" "$OUT_DIR/$app-debug.apk"

  echo "BUILD SUCCESSFUL: $app"
  echo "APK: $OUT_DIR/$app-debug.apk"

done

# ==========================================
# INSTALL APKs
# ==========================================

echo ""
echo "[4/8] Installing applications..."

for entry in "${APPS[@]}"; do

  IFS=: read -r app port package <<< "$entry"
  mapfile -t TARGET_DEVICES < <(devices_for "$app")

  for DEVICE in "${TARGET_DEVICES[@]}"; do
    if ! is_connected "$DEVICE"; then
      echo "ERROR: Device disconnected: $DEVICE"
      exit 1
    fi

    echo ""
    echo "Installing $app on $DEVICE..."

    if ! adb -s "$DEVICE" install -r "$OUT_DIR/$app-debug.apk"; then
      echo "Install failed (signature mismatch?) -> uninstalling old $package and retrying..."
      adb -s "$DEVICE" uninstall "$package" >/dev/null 2>&1 || true
      adb -s "$DEVICE" install "$OUT_DIR/$app-debug.apk"
    fi

    echo "INSTALL SUCCESSFUL: $app -> $DEVICE"
  done

done

# ==========================================
# CONFIGURE ADB REVERSE + START METRO
# ==========================================

echo ""
echo "[5/8] Configuring ADB reverse and Metro..."

for entry in "${APPS[@]}"; do

  IFS=: read -r app port package <<< "$entry"
  mapfile -t TARGET_DEVICES < <(devices_for "$app")
  APP_DIR="$BASE_DIR/$app"
  LOG="/tmp/metro-$app.log"

  echo ""
  echo "Configuring $app..."

  for DEVICE in "${TARGET_DEVICES[@]}"; do
    adb -s "$DEVICE" reverse "tcp:$port" "tcp:$port"
    adb -s "$DEVICE" reverse "tcp:$API_PORT" "tcp:$API_PORT"
  done

  # Always restart Metro so an old/wrong server (or stale cache) is never reused.
  stop_port "$port"
  sleep 1

  echo "Starting Metro for $app on port $port..."

  (
    cd "$APP_DIR"
    nohup npx react-native start --port "$port" --reset-cache \
      > "$LOG" 2>&1 < /dev/null &
    echo $! > "/tmp/metro-$app.pid"
  )

done

# ==========================================
# WAIT FOR METRO + VERIFY BUNDLES
# ==========================================

echo ""
echo "[6/8] Waiting for Metro servers and building JS bundles..."

for entry in "${APPS[@]}"; do

  IFS=: read -r app port package <<< "$entry"

  ready=false
  for ((i=1; i<=90; i++)); do
    if curl -fsS "http://127.0.0.1:$port/status" 2>/dev/null |
       grep -q "packager-status:running"; then
      ready=true
      break
    fi
    sleep 1
  done

  if [[ "$ready" != true ]]; then
    echo "ERROR: Metro failed to start for $app."
    echo "----- /tmp/metro-$app.log -----"
    tail -30 "/tmp/metro-$app.log" || true
    exit 1
  fi

  echo "Metro READY: $app (port $port). Building bundle..."

  # Pre-build the bundle so JS errors show up here instead of a red screen.
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 600 \
    "http://127.0.0.1:$port/index.bundle?platform=android&dev=true&minify=false" || echo 000)"

  if [[ "$code" != "200" ]]; then
    echo "ERROR: JS bundle for $app failed (HTTP $code)."
    echo "----- errors from /tmp/metro-$app.log -----"
    grep -A8 "ERROR" "/tmp/metro-$app.log" | tail -30 || tail -30 "/tmp/metro-$app.log"
    exit 1
  fi

  echo "BUNDLE OK: $app"

done

# ==========================================
# BACKEND CHECK (warning only)
# ==========================================

if ! curl -s -o /dev/null --max-time 3 "http://127.0.0.1:$API_PORT"; then
  echo ""
  echo "WARNING: Backend is not responding on port $API_PORT."
  echo "         Start it with: cd \"$BASE_DIR/server\" && npm run dev"
fi

# ==========================================
# LAUNCH APPLICATIONS
# ==========================================

echo ""
echo "[7/8] Launching applications..."

for entry in "${APPS[@]}"; do

  IFS=: read -r app port package <<< "$entry"
  mapfile -t TARGET_DEVICES < <(devices_for "$app")

  for DEVICE in "${TARGET_DEVICES[@]}"; do
    echo ""
    echo "Launching $app on $DEVICE..."

    adb -s "$DEVICE" shell am force-stop "$package" || true
    adb -s "$DEVICE" shell monkey \
      -p "$package" \
      -c android.intent.category.LAUNCHER 1 >/dev/null

    echo "LAUNCHED: $app -> $DEVICE"
  done

done

# ==========================================
# FINAL SUMMARY
# ==========================================

echo ""
echo "[8/8] Completed!"

echo ""
echo "=========================================="
echo " ALL OPERATIONS COMPLETED"
echo "=========================================="

echo ""
echo "DEVICE ASSIGNMENT:"
echo "Parent (emulator only)     : $PARENT_DEVICE"
echo "Child + SafeBrowser active : ${CHILD_BROWSER_DEVICES[*]}"

echo ""
echo "METRO PORTS:"
echo "Parent      : 8081"
echo "Child       : 8082"
echo "SafeBrowser : 8083"
echo "Backend API : $API_PORT"

echo ""
echo "APK FILES:"
ls -lh "$OUT_DIR"

echo ""
echo "METRO LOGS:"
echo "/tmp/metro-parent.log"
echo "/tmp/metro-child.log"
echo "/tmp/metro-safebrowser.log"

echo ""
echo "=========================================="
echo " BUILD + INSTALL + RUN SUCCESSFUL"
echo "=========================================="