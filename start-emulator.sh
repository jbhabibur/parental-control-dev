#!/usr/bin/env bash

# Exit immediately if a command exits with a non-zero status
set -e

PROJECT_ROOT="$HOME/projects/parental-control-dev"
PARENT_DIR="$PROJECT_ROOT/parent"
CHILD_DIR="$PROJECT_ROOT/child"
SERVER_DIR="$PROJECT_ROOT/server"

PARENT_DEVICE="emulator-5554"
CHILD_DEVICE="9a8a11cb"

PARENT_PORT=8082
CHILD_PORT=8081
BACKEND_PORT=5000

# Cleanup background processes when script exits (Ctrl+C)
cleanup() {
  echo ""
  echo "Stopping Backend Server and Metro Bundlers..."
  kill $SERVER_PID $PARENT_METRO_PID $CHILD_METRO_PID 2>/dev/null || true
  exit 0
}
trap cleanup SIGINT SIGTERM

# Free previously occupied ports if any
echo "0. Cleaning up old processes on ports $BACKEND_PORT, $CHILD_PORT, $PARENT_PORT..."
pkill -f "nodemon src/server.js" 2>/dev/null || true
fuser -k "$BACKEND_PORT/tcp" "$CHILD_PORT/tcp" "$PARENT_PORT/tcp" 2>/dev/null || true
sleep 1

echo "1. Checking connected ADB devices..."
CONNECTED_DEVICES=$(adb devices | grep -v "List" | awk 'NF && $2=="device" {print $1}')
echo "$CONNECTED_DEVICES"

echo "2. Setting up ADB reverse port forwarding..."
if echo "$CONNECTED_DEVICES" | grep -qx "$PARENT_DEVICE"; then
  adb -s "$PARENT_DEVICE" reverse tcp:$PARENT_PORT tcp:$PARENT_PORT || true
  adb -s "$PARENT_DEVICE" reverse tcp:$BACKEND_PORT tcp:$BACKEND_PORT || true
else
  echo "Warning: Parent device ($PARENT_DEVICE) not connected."
fi

if echo "$CONNECTED_DEVICES" | grep -qx "$CHILD_DEVICE"; then
  adb -s "$CHILD_DEVICE" reverse tcp:$CHILD_PORT tcp:$CHILD_PORT || true
  adb -s "$CHILD_DEVICE" reverse tcp:$BACKEND_PORT tcp:$BACKEND_PORT || true
else
  echo "Warning: Child device ($CHILD_DEVICE) not connected!"
fi

echo "3. Starting Backend Server (Logs: server.log)..."
cd "$SERVER_DIR"
npm run dev > "$PROJECT_ROOT/server.log" 2>&1 &
SERVER_PID=$!

echo "4. Starting Parent Metro Bundler on port $PARENT_PORT (Logs: metro-parent.log)..."
cd "$PARENT_DIR"
npx react-native start --reset-cache --port=$PARENT_PORT > "$PROJECT_ROOT/metro-parent.log" 2>&1 &
PARENT_METRO_PID=$!

echo "5. Starting Child Metro Bundler on port $CHILD_PORT (Logs: metro-child.log)..."
cd "$CHILD_DIR"
npx react-native start --reset-cache --port=$CHILD_PORT > "$PROJECT_ROOT/metro-child.log" 2>&1 &
CHILD_METRO_PID=$!

# Give Metro bundlers a few seconds to initialize
sleep 5

if echo "$CONNECTED_DEVICES" | grep -qx "$PARENT_DEVICE"; then
  echo "6. Building & installing Parent App on $PARENT_DEVICE..."
  cd "$PARENT_DIR"
  npx react-native run-android --device="$PARENT_DEVICE" --port=$PARENT_PORT
else
  echo "6. Skipping Parent App install ($PARENT_DEVICE not connected)."
fi

if echo "$CONNECTED_DEVICES" | grep -qx "$CHILD_DEVICE"; then
  echo "7. Building & installing Child App on $CHILD_DEVICE..."
  cd "$CHILD_DIR"
  npx react-native run-android --device="$CHILD_DEVICE" --port=$CHILD_PORT
  echo "   Granting self-heal Accessibility permission & binding AppBlockerAccessibilityService on $CHILD_DEVICE..."
  adb -s "$CHILD_DEVICE" shell pm grant com.childapp android.permission.WRITE_SECURE_SETTINGS 2>/dev/null || true
  adb -s "$CHILD_DEVICE" shell settings put secure enabled_accessibility_services com.android.settings/com.android.settings.accessibility.accessibilitymenu.AccessibilityMenuService 2>/dev/null || true
  adb -s "$CHILD_DEVICE" shell settings put secure enabled_accessibility_services com.childapp/com.childapp.AppBlockerAccessibilityService 2>/dev/null || true
  adb -s "$CHILD_DEVICE" shell settings put secure accessibility_enabled 1 2>/dev/null || true
else
  echo "7. Cannot install Child App: device $CHILD_DEVICE is not connected!"
  echo "   Please plug in the Child phone, allow USB debugging, and verify with 'adb devices'."
fi

echo "=========================================================="
echo "All services and apps are running!"
echo "Backend Log : tail -f $PROJECT_ROOT/server.log"
echo "Parent Metro: tail -f $PROJECT_ROOT/metro-parent.log"
echo "Child Metro : tail -f $PROJECT_ROOT/metro-child.log"
echo "Press Ctrl+C to stop all servers and Metro bundlers."
echo "=========================================================="

# Keep script running to hold background processes
wait