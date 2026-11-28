#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

CHILD_DEVICE="147823857M003972"
SAFEBROWSER_PACKAGE="com.safebrowser"

# ----------------------------------------
# 0. Sync Environment
# ----------------------------------------

echo ""
echo "========== SYNC ENVIRONMENT =========="

if [ -n "${1:-}" ]; then
  "$PROJECT_ROOT/sync-env.sh" "$1"
elif [ -x "$PROJECT_ROOT/sync-env.sh" ]; then
  "$PROJECT_ROOT/sync-env.sh"
fi

# ----------------------------------------
# 1. Check ADB Device
# ----------------------------------------

echo ""
echo "========== CHECK DEVICE =========="

adb start-server

CONNECTED_DEVICES=$(adb devices | awk 'NR>1 && $2=="device" {print $1}')

echo "${CONNECTED_DEVICES:-No devices connected}"

if ! echo "$CONNECTED_DEVICES" | grep -qx "$CHILD_DEVICE"; then
  echo "ERROR: Child device not connected: $CHILD_DEVICE"
  exit 1
fi

# ----------------------------------------
# 2. SafeBrowser Build
# ----------------------------------------

echo ""
echo "========== 1. SAFEBROWSER BUILD =========="

cd "$PROJECT_ROOT/safebrowser/android"

./gradlew assembleRelease

SAFEBROWSER_APK="$PROJECT_ROOT/safebrowser/android/app/build/outputs/apk/release/app-release.apk"

if [ ! -f "$SAFEBROWSER_APK" ]; then
  echo "ERROR: SafeBrowser APK not found."
  exit 1
fi

# ----------------------------------------
# 3. SafeBrowser Install
# ----------------------------------------

echo ""
echo "========== 2. SAFEBROWSER INSTALL =========="

adb -s "$CHILD_DEVICE" install -r "$SAFEBROWSER_APK"

# ----------------------------------------
# 4. SafeBrowser Run
# ----------------------------------------

echo ""
echo "========== 3. SAFEBROWSER RUN =========="

adb -s "$CHILD_DEVICE" shell monkey -p "$SAFEBROWSER_PACKAGE" 1

echo ""
echo "=========================================="
echo "SAFEBROWSER BUILD, INSTALL AND RUN COMPLETED!"
echo "=========================================="
echo "SafeBrowser APK : $SAFEBROWSER_APK"
echo ""