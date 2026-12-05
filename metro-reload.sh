#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="$HOME/projects/parental-control"
APP_DIR="parent"
METRO_PORT="${METRO_PORT:-8081}"
API_PORT="${API_PORT:-5000}"
PARENT_DEVICE="${PARENT_DEVICE:-emulator-5554}"
LOG_FILE="/tmp/metro-${APP_DIR}.log"

METRO_PID=""

cleanup() {
  echo ""
  echo "Stopping Metro server for ${APP_DIR}..."
  if [ -n "$METRO_PID" ] && kill -0 "$METRO_PID" 2>/dev/null; then
    kill "$METRO_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

ensure_device_connected() {
  local dev="$1"
  if ! adb devices | awk -v d="$dev" '$1 == d && $2 == "device" { found=1 } END { exit !found }'; then
    echo "Error: Device '$dev' is not connected or not in 'device' state."
    adb devices
    return 1
  fi
}

wait_for_metro() {
  local port="$1"
  local retries=30

  for ((i = 1; i <= retries; i++)); do
    if curl -s "http://127.0.0.1:${port}/status" 2>/dev/null | grep -q "packager-status:running"; then
      echo "Metro is running on port ${port}."
      return 0
    fi
    sleep 1
  done

  echo "Warning: Metro on port ${port} did not report ready within ${retries}s. Check ${LOG_FILE}."
}

reload_parent_app() {
  local dev="$1"
  local port="$2"
  local package_name="${PARENT_PACKAGE:-}"

  if [ -z "$package_name" ] && [ -f "$BASE_DIR/$APP_DIR/android/app/build.gradle" ]; then
    package_name="$(grep -m1 -oE 'applicationId[[:space:]]+"[^"]+"' "$BASE_DIR/$APP_DIR/android/app/build.gradle" | sed -E 's/.*"([^"]+)".*/\1/' || true)"
  fi

  if [ -n "$package_name" ]; then
    # Broadcast reload event to React Native DevSupport receiver if available
    adb -s "$dev" shell am broadcast -a "${package_name}.RELOAD" 2>/dev/null || true
  fi

  # Fallback / direct Metro reload trigger via HTTP
  curl -s -X POST "http://127.0.0.1:${port}/reload" >/dev/null 2>&1 || true
  echo "Triggered reload for '${APP_DIR}' on '${dev}' (port ${port})."
}

ensure_device_connected "$PARENT_DEVICE"

adb -s "$PARENT_DEVICE" reverse "tcp:${METRO_PORT}" "tcp:${METRO_PORT}"
adb -s "$PARENT_DEVICE" reverse "tcp:${API_PORT}" "tcp:${API_PORT}"

fuser -k "${METRO_PORT}/tcp" 2>/dev/null || true

echo "Starting Metro for '${APP_DIR}' on port ${METRO_PORT}..."
(
  cd "$BASE_DIR/$APP_DIR"
  npx react-native start --port "$METRO_PORT" --reset-cache
) > "$LOG_FILE" 2>&1 &
METRO_PID=$!

wait_for_metro "$METRO_PORT"
reload_parent_app "$PARENT_DEVICE" "$METRO_PORT"

echo "Metro log: ${LOG_FILE}"
echo "Press Ctrl+C to stop Metro."
wait "$METRO_PID"