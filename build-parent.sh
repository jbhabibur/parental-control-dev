#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

PARENT_DEVICE="9a8a11cb"
PARENT_PACKAGE="com.parentapp"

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

if ! echo "$CONNECTED_DEVICES" | grep -qx "$PARENT_DEVICE"; then
  echo "ERROR: Parent device not connected: $PARENT_DEVICE"
  exit 1
fi

# ----------------------------------------
# 2. Parent Build
# ----------------------------------------

echo ""
echo "========== 1. PARENT BUILD =========="

cd "$PROJECT_ROOT/parent/android"

./gradlew assembleRelease

PARENT_APK="$PROJECT_ROOT/parent/android/app/build/outputs/apk/release/app-release.apk"

if [ ! -f "$PARENT_APK" ]; then
  echo "ERROR: Parent APK not found."
  exit 1
fi

# ----------------------------------------
# 3. Parent Install
# ----------------------------------------

echo ""
echo "========== 2. PARENT INSTALL =========="

adb -s "$PARENT_DEVICE" install -r "$PARENT_APK"

# ----------------------------------------
# 4. Parent Run
# ----------------------------------------

echo ""
echo "========== 3. PARENT RUN =========="

adb -s "$PARENT_DEVICE" shell monkey -p "$PARENT_PACKAGE" 1

echo ""
echo "=========================================="
echo "PARENT BUILD, INSTALL AND RUN COMPLETED!"
echo "=========================================="
echo "Parent APK : $PARENT_APK"
echo ""