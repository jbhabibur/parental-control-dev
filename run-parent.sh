
#!/usr/bin/env bash
set -e

MODE="${1:-metro}"
APP_DIR="$HOME/circle/parental-control-dev/parent"
DEVICE_ID="emulator-5554"
METRO_PORT=8081

if [ ! -d "$APP_DIR" ]; then
  echo "Error: parent folder not found at $APP_DIR"
  exit 1
fi

adb -s "$DEVICE_ID" reverse tcp:$METRO_PORT tcp:$METRO_PORT >/dev/null 2>&1 || true
adb -s "$DEVICE_ID" reverse tcp:5000 tcp:5000 >/dev/null 2>&1 || true

case "$MODE" in
  build)
    echo "=== [PARENT -> $DEVICE_ID] Build & Run ==="
    cd "$APP_DIR"
    npx react-native run-android --device="$DEVICE_ID" --port=$METRO_PORT
    ;;
  metro|js|reload)
    echo "=== [PARENT -> $DEVICE_ID] Metro Server (Port $METRO_PORT) ==="
    cd "$APP_DIR"
    npx react-native start --port=$METRO_PORT --reset-cache
    ;;
  debug|logs)
    echo "=== [PARENT -> $DEVICE_ID] Live Debug Logs ==="
    adb -s "$DEVICE_ID" logcat "*:S" ReactNative:V ReactNativeJS:V AndroidRuntime:E
    ;;
  *)
    echo "Usage: $0 [build|metro|debug]"
    exit 1
    ;;
esac
