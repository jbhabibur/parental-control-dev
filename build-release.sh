
#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

CHILD_DEVICE="147823857M003972"
PARENT_DEVICE="9a8a11cb"

PARENT_PACKAGE="com.parentapp"
SAFEBROWSER_PACKAGE="com.safebrowser"
CHILD_PACKAGE="com.childapp"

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
# 1. Check ADB Devices
# ----------------------------------------

echo ""
echo "========== CHECK DEVICES =========="

adb start-server

CONNECTED_DEVICES=$(adb devices | awk 'NR>1 && $2=="device" {print $1}')

echo "${CONNECTED_DEVICES:-No devices connected}"

if ! echo "$CONNECTED_DEVICES" | grep -qx "$PARENT_DEVICE"; then
  echo "ERROR: Parent device not connected: $PARENT_DEVICE"
  exit 1
fi

if ! echo "$CONNECTED_DEVICES" | grep -qx "$CHILD_DEVICE"; then
  echo "ERROR: Child device not connected: $CHILD_DEVICE"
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
echo "Parent completed successfully."

# ----------------------------------------
# 5. SafeBrowser Build
# ----------------------------------------

echo ""
echo "========== 4. SAFEBROWSER BUILD =========="

cd "$PROJECT_ROOT/safebrowser/android"

./gradlew assembleRelease

SAFEBROWSER_APK="$PROJECT_ROOT/safebrowser/android/app/build/outputs/apk/release/app-release.apk"

if [ ! -f "$SAFEBROWSER_APK" ]; then
  echo "ERROR: SafeBrowser APK not found."
  exit 1
fi

# ----------------------------------------
# 6. SafeBrowser Install
# ----------------------------------------

echo ""
echo "========== 5. SAFEBROWSER INSTALL =========="

adb -s "$CHILD_DEVICE" install -r "$SAFEBROWSER_APK"

# ----------------------------------------
# 7. SafeBrowser Run
# ----------------------------------------

echo ""
echo "========== 6. SAFEBROWSER RUN =========="

adb -s "$CHILD_DEVICE" shell monkey -p "$SAFEBROWSER_PACKAGE" 1

echo ""
echo "SafeBrowser completed successfully."

# ----------------------------------------
# 8. Child Build
# ----------------------------------------

echo ""
echo "========== 7. CHILD BUILD =========="

cd "$PROJECT_ROOT/child/android"

./gradlew assembleRelease

CHILD_APK="$PROJECT_ROOT/child/android/app/build/outputs/apk/release/app-release.apk"

if [ ! -f "$CHILD_APK" ]; then
  echo "ERROR: Child APK not found."
  exit 1
fi

# ----------------------------------------
# 9. Child Install
# ----------------------------------------

echo ""
echo "========== 8. CHILD INSTALL =========="

adb -s "$CHILD_DEVICE" install -r "$CHILD_APK"

# ----------------------------------------
# 10. Device Owner Setup
# ----------------------------------------

echo ""
echo "========== 9. DEVICE OWNER SETUP =========="

adb -s "$CHILD_DEVICE" shell dpm set-device-owner \
  "$CHILD_PACKAGE/.ChildDeviceAdminReceiver"

# ----------------------------------------
# 11. Child Run
# ----------------------------------------

echo ""
echo "========== 10. CHILD RUN =========="

adb -s "$CHILD_DEVICE" shell monkey -p "$CHILD_PACKAGE" 1

echo ""
echo "=========================================="
echo "ALL BUILDS, INSTALLS AND RUNS COMPLETED!"
echo "=========================================="

echo ""
echo "Parent APK      : $PARENT_APK"
echo "SafeBrowser APK : $SAFEBROWSER_APK"
echo "Child APK       : $CHILD_APK"
echo ""
