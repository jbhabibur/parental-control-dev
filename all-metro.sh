#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="$HOME/projects/parental-control"
API_PORT="${API_PORT:-5000}"

# Device mapping:
# - parent runs on Emulator (emulator-5554)
# - child and safebrowser run on Physical Android device (9a8a11cb)
PARENT_DEVICE="${PARENT_DEVICE:-emulator-5554}"
CHILD_DEVICE="${CHILD_DEVICE:-9a8a11cb}"
BROWSER_DEVICE="${BROWSER_DEVICE:-$CHILD_DEVICE}"

# Sequential execution order: parent -> child -> safebrowser
APPS=(
  "parent:${PARENT_DEVICE}:8081"
  "child:${CHILD_DEVICE}:8082"
  "safebrowser:${BROWSER_DEVICE}:8083"
)

PIDS=()

cleanup() {
  echo ""
  echo "Stopping background Metro servers..."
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

# Verify required devices upfront
ensure_device_connected "$PARENT_DEVICE"
if [ "$CHILD_DEVICE" = "$BROWSER_DEVICE" ]; then
  ensure_device_connected "$CHILD_DEVICE"
else
  ensure_device_connected "$CHILD_DEVICE"
  ensure_device_connected "$BROWSER_DEVICE"
fi

for entry in "${APPS[@]}"; do
  IFS=":" read -r app_dir device metro_port <<< "$entry"
  app_path="$BASE_DIR/$app_dir"
  log_file="/tmp/metro-${app_dir}.log"

  if [ ! -d "$app_path/android" ]; then
    echo "Skipping '$app_dir': directory '$app_path/android' not found."
    continue
  fi

  ensure_device_connected "$device"

  echo ""
  echo "=========================================================="
  echo "Starting: $app_dir | Device: $device | Metro Port: $metro_port"
  echo "=========================================================="

  # 1. Free Metro port if already in use
  fuser -k "${metro_port}/tcp" 2>/dev/null || true

  # 2. Start Metro bundler in background for this app
  (
    cd "$app_path"
    npx react-native start --port "$metro_port" --reset-cache
  ) > "$log_file" 2>&1 &
  PIDS+=($!)

  # 3. Wait until Metro packager responds
  wait_for_metro "$metro_port" "$log_file"

  # 4. Configure adb reverse for Metro and backend API
  adb -s "$device" reverse "tcp:${metro_port}" "tcp:${metro_port}"
  adb -s "$device" reverse "tcp:${API_PORT}" "tcp:${API_PORT}"

  # 5. Build, install, and launch sequentially before moving to next app
  echo "Building, installing, and launching '$app_dir' on '$device'..."
  (
    cd "$app_path"
    npx react-native run-android --device "$device" --port "$metro_port"
  )

  echo "Completed '$app_dir' on '$device'."
done

echo ""
echo "=========================================================="
echo "All apps built, installed, and launched sequentially."
echo "Metro logs:"
echo "  /tmp/metro-parent.log"
echo "  /tmp/metro-child.log"
echo "  /tmp/metro-safebrowser.log"
echo "Press Ctrl+C to stop all Metro servers."
echo "=========================================================="

wait