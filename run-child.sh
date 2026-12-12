
#!/usr/bin/env bash
set -e

MODE="${1:-metro}"
APP_DIR="/home/jbhabibur/circle/parental-control-dev/child"
DEVICE_ID="${ANDROID_DEVICE_ID:-9a8a11cb}"
METRO_PORT=8082

if [ ! -d "$APP_DIR" ]; then
  echo "Error: child folder not found at $APP_DIR"
  exit 1
fi

adb -s "$DEVICE_ID" reverse tcp:$METRO_PORT tcp:$METRO_PORT >/dev/null 2>&1 || true
adb -s "$DEVICE_ID" reverse tcp:5000 tcp:5000 >/dev/null 2>&1 || true
adb -s "$DEVICE_ID" reverse tcp:4000 tcp:4000 >/dev/null 2>&1 || true

case "$MODE" in
  build)
    echo "=== [CHILD -> $DEVICE_ID] Build & Run ==="
    cd "$APP_DIR"
    npx react-native run-android --device="$DEVICE_ID" --port=$METRO_PORT
    ;;
  owner)
    echo "=== [CHILD -> $DEVICE_ID] Provision Device Owner ==="
    adb -s "$DEVICE_ID" shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver
    ;;
  metro|js|reload)
    echo "=== [CHILD -> $DEVICE_ID] Metro Server (Port $METRO_PORT) ==="
    cd "$APP_DIR"
    npx react-native start --port=$METRO_PORT --reset-cache
    ;;
  debug|logs)
    echo "=== [CHILD -> $DEVICE_ID] Live Debug Logs (Ctrl+C to stop) ==="
    adb -s "$DEVICE_ID" logcat "*:S" ReactNative:V ReactNativeJS:V AndroidRuntime:E
    ;;
  *)
    echo "Usage: $0 [build|owner|metro|debug]"
    echo "  build -> Full Android build (when Kotlin/native code changes)"
    echo "  owner -> Set Device Owner on a fresh test device"
    echo "  metro -> Start Metro bundler on port $METRO_PORT (when JS/JSX changes)"
    echo "  debug -> Stream React Native & Android/Kotlin error logs"
    exit 1
    ;;
esac
