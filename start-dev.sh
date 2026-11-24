#!/usr/bin/env bash

# Exit immediately if a command exits with a non-zero status
set -e

PROJECT_ROOT="$HOME/projects/parental-control-dev"
PARENT_DIR="$PROJECT_ROOT/parent"
CHILD_DIR="$PROJECT_ROOT/child"
SERVER_DIR="$PROJECT_ROOT/server"

PARENT_DEVICE="147823857M003972"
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

echo "1. Checking connected ADB devices..."
adb devices

echo "2. Setting up ADB reverse port forwarding..."
adb -s "$PARENT_DEVICE" reverse tcp:$PARENT_PORT tcp:$PARENT_PORT
adb -s "$PARENT_DEVICE" reverse tcp:$BACKEND_PORT tcp:$BACKEND_PORT

adb -s "$CHILD_DEVICE" reverse tcp:$CHILD_PORT tcp:$CHILD_PORT
adb -s "$CHILD_DEVICE" reverse tcp:$BACKEND_PORT tcp:$BACKEND_PORT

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

echo "6. Building & installing Parent App on $PARENT_DEVICE..."
cd "$PARENT_DIR"
npx react-native run-android --device="$PARENT_DEVICE" --port=$PARENT_PORT

echo "7. Building & installing Child App on $CHILD_DEVICE..."
cd "$CHILD_DIR"
npx react-native run-android --device="$CHILD_DEVICE" --port=$CHILD_PORT

echo "=========================================================="
echo "All services and apps are running!"
echo "Backend Log : tail -f $PROJECT_ROOT/server.log"
echo "Parent Metro: tail -f $PROJECT_ROOT/metro-parent.log"
echo "Child Metro : tail -f $PROJECT_ROOT/metro-child.log"
echo "Press Ctrl+C to stop all servers and Metro bundlers."
echo "=========================================================="

# Keep script running to hold background processes
wait
