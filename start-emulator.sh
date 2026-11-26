#!/usr/bin/env bash

set -e

PROJECT_ROOT="$HOME/projects/parental-control-dev"
PARENT_DIR="$PROJECT_ROOT/parent"
CHILD_DIR="$PROJECT_ROOT/child"
SAFEBROWSER_DIR="$PROJECT_ROOT/safebrowser"
SERVER_DIR="$PROJECT_ROOT/server"

# Device assignment
PARENT_DEVICE="9a8a11cb"       # Physical Android Phone
CHILD_DEVICE="emulator-5554"   # Android Emulator (hosts Child App + SafeBrowser)

PARENT_PORT=8082
CHILD_PORT=8081
SAFEBROWSER_PORT=8083
BACKEND_PORT=5000

cleanup() {
  echo ""
  echo "Stopping Backend Server and Metro Bundlers..."
  kill "${SERVER_PID:-}" "${PARENT_METRO_PID:-}" "${CHILD_METRO_PID:-}" "${SAFEBROWSER_METRO_PID:-}" 2>/dev/null || true
  exit 0
}
trap cleanup SIGINT SIGTERM

echo "0. Cleaning up old processes..."
pkill -f "nodemon src/server.js" 2>/dev/null || true
fuser -k "$BACKEND_PORT/tcp" "$CHILD_PORT/tcp" "$PARENT_PORT/tcp" "$SAFEBROWSER_PORT/tcp" 2>/dev/null || true
sleep 1

echo "1. Checking connected ADB devices..."
CONNECTED_DEVICES=$(adb devices | awk 'NR>1 && $2=="device" {print $1}')
echo "$CONNECTED_DEVICES"

echo "2. Setting up ADB reverse port forwarding..."

# Parent - Physical Android Phone
if echo "$CONNECTED_DEVICES" | grep -qx "$PARENT_DEVICE"; then
  adb -s "$PARENT_DEVICE" reverse tcp:$PARENT_PORT tcp:$PARENT_PORT
  adb -s "$PARENT_DEVICE" reverse tcp:$BACKEND_PORT tcp:$BACKEND_PORT
else
  echo "WARNING: Parent Physical Android ($PARENT_DEVICE) not connected."
fi

# Child & SafeBrowser - Android Emulator
if echo "$CONNECTED_DEVICES" | grep -qx "$CHILD_DEVICE"; then
  adb -s "$CHILD_DEVICE" reverse tcp:$CHILD_PORT tcp:$CHILD_PORT
  adb -s "$CHILD_DEVICE" reverse tcp:$SAFEBROWSER_PORT tcp:$SAFEBROWSER_PORT
  adb -s "$CHILD_DEVICE" reverse tcp:$BACKEND_PORT tcp:$BACKEND_PORT
else
  echo "WARNING: Child Emulator ($CHILD_DEVICE) not connected."
fi

echo "3. Starting Backend Server..."
cd "$SERVER_DIR"
npm run dev > "$PROJECT_ROOT/server.log" 2>&1 &
SERVER_PID=$!

echo "4. Starting Parent Metro Bundler (Port $PARENT_PORT)..."
cd "$PARENT_DIR"
npx react-native start --reset-cache --port=$PARENT_PORT > "$PROJECT_ROOT/metro-parent.log" 2>&1 &
PARENT_METRO_PID=$!

echo "5. Starting Child Metro Bundler (Port $CHILD_PORT)..."
cd "$CHILD_DIR"
npx react-native start --reset-cache --port=$CHILD_PORT > "$PROJECT_ROOT/metro-child.log" 2>&1 &
CHILD_METRO_PID=$!

echo "6. Starting SafeBrowser Metro Bundler (Port $SAFEBROWSER_PORT)..."
cd "$SAFEBROWSER_DIR"
npx react-native start --reset-cache --port=$SAFEBROWSER_PORT > "$PROJECT_ROOT/metro-safebrowser.log" 2>&1 &
SAFEBROWSER_METRO_PID=$!

sleep 8

# Install Parent on Physical Android Phone
if echo "$CONNECTED_DEVICES" | grep -qx "$PARENT_DEVICE"; then
  echo "7. Building & installing Parent App on Physical Android ($PARENT_DEVICE)..."
  cd "$PARENT_DIR"
  npx react-native run-android --device="$PARENT_DEVICE" --port=$PARENT_PORT
else
  echo "7. Skipping Parent installation."
fi

# Install SafeBrowser and Child on Android Emulator
if echo "$CONNECTED_DEVICES" | grep -qx "$CHILD_DEVICE"; then
  echo "8. Building & installing SafeBrowser App on Android Emulator ($CHILD_DEVICE)..."
  cd "$SAFEBROWSER_DIR"
  npx react-native run-android --device="$CHILD_DEVICE" --port=$SAFEBROWSER_PORT || echo "WARNING: SafeBrowser install blocked if DISALLOW_INSTALL_APPS is active (set ALLOW_ALL in Parent first)."

  echo "9. Building & installing Child App on Android Emulator ($CHILD_DEVICE)..."
  cd "$CHILD_DIR"
  npx react-native run-android --device="$CHILD_DEVICE" --port=$CHILD_PORT || echo "WARNING: Child install skipped if DISALLOW_INSTALL_APPS is active."

  echo "9b. Ensuring Child App is provisioned as Device Owner on Emulator..."
  adb -s "$CHILD_DEVICE" shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver 2>/dev/null || true
else
  echo "8/9. Cannot install SafeBrowser & Child: Emulator not connected!"
fi

echo "=========================================================="
echo "All services and apps are running!"
echo "Parent App      : Physical Android ($PARENT_DEVICE)"
echo "Child App       : Android Emulator ($CHILD_DEVICE)"
echo "SafeBrowser App : Android Emulator ($CHILD_DEVICE)"
echo "Backend         : Port $BACKEND_PORT"
echo "Parent Metro    : Port $PARENT_PORT"
echo "Child Metro     : Port $CHILD_PORT"
echo "SafeBrowserMetro: Port $SAFEBROWSER_PORT"
echo ""
echo "Logs:"
echo "tail -f $PROJECT_ROOT/server.log"
echo "tail -f $PROJECT_ROOT/metro-parent.log"
echo "tail -f $PROJECT_ROOT/metro-child.log"
echo "tail -f $PROJECT_ROOT/metro-safebrowser.log"
echo ""
echo "Press Ctrl+C to stop."
echo "=========================================================="

wait
