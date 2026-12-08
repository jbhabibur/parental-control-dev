#!/usr/bin/env bash
set -Eeuo pipefail

# ==========================================
# CONFIGURATION
# ==========================================

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

API_PORT="${API_PORT:-5000}"
OUT_DIR="$HOME/Downloads/release-apks"

mkdir -p "$OUT_DIR"

# app:package
APPS=(
  "parent:com.parentapp"
  "child:com.childapp"
  "safebrowser:com.safebrowser"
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

for cmd in adb node npm npx awk grep; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "ERROR: $cmd is not installed (or not in PATH)."
    exit 1
  }
done

echo ""
echo "=========================================="
echo " PARENTAL CONTROL RELEASE BUILD + INSTALL + RUN"
echo " (Standalone Release - No Metro Required)"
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

# ==========================================
# DETECT CONNECTED DEVICES & REQUIRE EMULATOR + PHYSICAL DEVICE
# - Parent (emulator only)       -> emulator-*
# - Child + SafeBrowser (physical) -> non-emulator-*
# ==========================================

echo ""
echo "[1/6] Detecting ADB devices (Emulator for Parent + Physical device for Child/SafeBrowser)..."

adb start-server >/dev/null

mapfile -t DEVICES < <(
  adb devices | awk '$2 == "device" {print $1}'
)

if [[ ${#DEVICES[@]} -eq 0 ]]; then
  echo "ERROR: No authorized ADB devices found."
  adb devices
  exit 1
fi

EMULATOR_DEVICE="$(printf '%s\n' "${DEVICES[@]}" | awk '/^emulator-/ {print; exit}')"

mapfile -t PHYSICAL_DEVICES < <(
  printf '%s\n' "${DEVICES[@]}" | awk '$0 !~ /^emulator-/ {print}'
)

if [[ -z "$EMULATOR_DEVICE" ]]; then
  echo "ERROR: Parent target (emulator) not found. Start an emulator and try again."
  adb devices
  exit 1
fi

if [[ ${#PHYSICAL_DEVICES[@]} -eq 0 ]]; then
  echo "ERROR: Child/SafeBrowser target (physical Android device) not found. Connect a physical device with USB debugging ON."
  adb devices
  exit 1
fi

echo "Connected devices:"
printf ' - %s\n' "${DEVICES[@]}"

# ==========================================
# ASSIGN DEVICES
# ==========================================

echo ""
echo "[2/6] Assigning devices..."

PARENT_DEVICE="$EMULATOR_DEVICE"
CHILD_BROWSER_DEVICES=("${PHYSICAL_DEVICES[@]}")

echo ""
echo "Device Assignment:"
echo "Parent (emulator only)       -> $PARENT_DEVICE"
echo "Child + SafeBrowser (physical) -> ${CHILD_BROWSER_DEVICES[*]}"

for d in "$PARENT_DEVICE" "${CHILD_BROWSER_DEVICES[@]}"; do
  if ! is_connected "$d"; then
    echo "ERROR: Device $d is not connected/authorized."
    exit 1
  fi
done

# ==========================================
# BUILD ALL RELEASE APKs
# ==========================================

echo ""
echo "[3/6] Building release applications (bundle embedded, no Metro needed)..."

for entry in "${APPS[@]}"; do

  IFS=: read -r app package <<< "$entry"

  APP_DIR="$BASE_DIR/$app"

  echo ""
  echo "------------------------------------------"
  echo "Building release: $app"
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

  (
    cd "$APP_DIR/android"
    chmod +x ./gradlew
    if [[ "$DEPS_CHANGED" == true ]]; then
      echo "Dependencies changed -> clean build..."
      ./gradlew clean
    fi
    ./gradlew assembleRelease
  )

  # Every native package must be autolinked into the APK, otherwise the app
  # crashes with "TurboModuleRegistry ... could not be found".
  if ! native_linked "$APP_DIR"; then
    echo "Native modules missing from $app release build -> clean rebuild..."
    (
      cd "$APP_DIR/android"
      rm -rf app/build app/.cxx build
      ./gradlew clean
      ./gradlew assembleRelease
    )
    native_linked "$APP_DIR" || { echo "ERROR: native modules still not linked for $app"; exit 1; }
  fi

  APK="$APP_DIR/android/app/build/outputs/apk/release/app-release.apk"

  if [[ ! -f "$APK" ]]; then
    echo "ERROR: Release APK not found: $APK"
    exit 1
  fi

  cp "$APK" "$OUT_DIR/$app-release.apk"

  echo "RELEASE BUILD SUCCESSFUL: $app"
  echo "APK: $OUT_DIR/$app-release.apk"

done

# ==========================================
# INSTALL RELEASE APKs
# ==========================================

echo ""
echo "[4/6] Installing release applications..."

for entry in "${APPS[@]}"; do

  IFS=: read -r app package <<< "$entry"
  mapfile -t TARGET_DEVICES < <(devices_for "$app")

  for DEVICE in "${TARGET_DEVICES[@]}"; do
    if ! is_connected "$DEVICE"; then
      echo "ERROR: Device disconnected: $DEVICE"
      exit 1
    fi

    echo ""
    echo "Installing $app release on $DEVICE..."

    if ! adb -s "$DEVICE" install -r "$OUT_DIR/$app-release.apk"; then
      echo "Install failed (signature mismatch?) -> uninstalling old $package and retrying..."
      adb -s "$DEVICE" uninstall "$package" >/dev/null 2>&1 || true
      adb -s "$DEVICE" install "$OUT_DIR/$app-release.apk"
    fi

    echo "INSTALL SUCCESSFUL: $app -> $DEVICE"
  done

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
echo "[5/6] Launching applications..."

for entry in "${APPS[@]}"; do

  IFS=: read -r app package <<< "$entry"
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
echo "[6/6] Completed!"

echo ""
echo "=========================================="
echo " ALL RELEASE OPERATIONS COMPLETED"
echo "=========================================="

echo ""
echo "DEVICE ASSIGNMENT:"
echo "Parent (emulator only)         : $PARENT_DEVICE"
echo "Child + SafeBrowser (physical) : ${CHILD_BROWSER_DEVICES[*]}"

echo ""
echo "BACKEND API:"
echo "Backend API : $API_PORT (Metro not required)"

echo ""
echo "RELEASE APK FILES:"
ls -lh "$OUT_DIR"

echo ""
echo "=========================================="
echo " RELEASE BUILD + INSTALL + RUN SUCCESSFUL"
echo "=========================================="