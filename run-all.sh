#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="$HOME/projects/parental-control"
API_PORT="${API_PORT:-5000}"

# Device IDs mapped to your two connected Android phones
PARENT_DEVICE="${PARENT_DEVICE:-9a8a11cb}"
CHILD_DEVICE="${CHILD_DEVICE:-147823857M003972}"
BROWSER_DEVICE="${BROWSER_DEVICE:-$CHILD_DEVICE}"

# Update folder names below if your project uses a different directory name (e.g., safe-browser)
APPS=(
  "parent:${PARENT_DEVICE}:8081"
  "child:${CHILD_DEVICE}:8082"
  "safebrowser:${BROWSER_DEVICE}:8083"
)

cleanup() {
  echo ""
  echo "Stopping background Metro servers..."
  for pid in "${PIDS[@]:-}"; do
    kill "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT INT TERM

PIDS=()

for entry in "${APPS[@]}"; do
  IFS=":" read -r app_dir device metro_port <<< "$entry"
  app_path="$BASE_DIR/$app_dir"

  if [ ! -d "$app_path/android" ]; then
    echo "Skipping '$app_dir': directory '$app_path/android' not found."
    continue
  fi

  echo "=========================================="
  echo "App: $app_dir | Device: $device | Metro Port: $metro_port"
  echo "=========================================="

  # 1. Kill any existing process occupying the Metro port
  fuser -k "${metro_port}/tcp" 2>/dev/null || true

  # 2. Start Metro bundler in the background
  (
    cd "$app_path"
    npx react-native start --port "$metro_port" --reset-cache
  ) > "/tmp/metro-${app_dir}.log" 2>&1 &
  PIDS+=($!)

  sleep 2

  # 3. Forward Metro and backend API ports via ADB reverse
  adb -s "$device" reverse "tcp:${metro_port}" "tcp:${metro_port}"
  adb -s "$device" reverse "tcp:${API_PORT}" "tcp:${API_PORT}"

  # 4. Build, install, and launch the Android app via Metro
  (
    cd "$app_path"
    npx react-native run-android --device "$device" --port "$metro_port"
  )
done

echo ""
echo "All configured apps processed. Metro logs are running in background:"
echo "  /tmp/metro-parent.log"
echo "  /tmp/metro-child.log"
echo "  /tmp/metro-safebrowser.log"
echo "Press Ctrl+C to stop all Metro servers."
wait