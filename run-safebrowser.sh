#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_PORT="${API_PORT:-5000}"
DEVICE="${DEVICE:-emulator-5554}"
METRO_PORT="${METRO_PORT:-8083}"

PIDS=()

cleanup() {
  echo ""
  echo "Stopping background Metro server..."
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT INT TERM

wait_for_metro() {
  local port="$1"
  local log_file="$2"
  local retries=30

  for ((i = 1; i <= retries; i++)); do
    if curl -s "http://127.0.0.1:${port}/status" 2>/dev/null | grep -q "packager-status:running"; then
      echo "Metro is running on port ${port}."
      return 0
    fi
    sleep 1
  done

  echo "Warning: Metro on port ${port} did not report ready within ${retries}s. Check ${log_file}."
}

ensure_device_connected() {
  local dev="$1"
  if ! adb devices | awk -v d="$dev" '$1 == d && $2 == "device" { found=1 } END { exit !found }'; then
    echo "Error: Device '$dev' is not connected or not in 'device' state."
    adb devices
    return 1
  fi
}

start_metro_once() {
  local app_dir="$1"
  local metro_port="$2"
  local app_path="$BASE_DIR/$app_dir"
  local log_file="/tmp/metro-${app_dir}.log"

  fuser -k "${metro_port}/tcp" 2>/dev/null || true

  (
    cd "$app_path"
    npx react-native start --port "$metro_port" --reset-cache
  ) > "$log_file" 2>&1 &
  PIDS+=($!)

  wait_for_metro "$metro_port" "$log_file"
}

deploy_app_to_device() {
  local app_dir="$1"
  local device="$2"
  local metro_port="$3"
  local app_path="$BASE_DIR/$app_dir"

  ensure_device_connected "$device"

  adb -s "$device" reverse "tcp:${metro_port}" "tcp:${metro_port}"
  adb -s "$device" reverse "tcp:${API_PORT}" "tcp:${API_PORT}"

  echo "Building, installing, and launching '$app_dir' on '$device' (port $metro_port)..."
  (
    cd "$app_path"
    npx react-native run-android --device "$device" --port "$metro_port"
  )
  echo "Completed '$app_dir' on '$device'."
}

ensure_device_connected "$DEVICE"

if [ -d "$BASE_DIR/safebrowser/android" ]; then
  echo ""
  echo "=========================================================="
  echo "Starting: safebrowser | Device: $DEVICE | Metro Port: $METRO_PORT"
  echo "=========================================================="
  start_metro_once "safebrowser" "$METRO_PORT"
  deploy_app_to_device "safebrowser" "$DEVICE" "$METRO_PORT"
else
  echo "Error: '$BASE_DIR/safebrowser/android' directory not found!"
  exit 1
fi

echo ""
echo "=========================================================="
echo "safebrowser built, installed, and launched on $DEVICE (port $METRO_PORT)."
echo "Metro log: /tmp/metro-safebrowser.log"
echo "Press Ctrl+C to stop Metro."
echo "=========================================================="

wait