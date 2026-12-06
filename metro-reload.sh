#!/usr/bin/env bash
set -Eeuo pipefail

# ==========================================
# FAST METRO RELOAD (NO FULL APK REBUILD)
# ==========================================

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_PORT="${API_PORT:-5000}"

# app:metro_port:package
ALL_APPS=(
  "parent:8081:com.parentapp"
  "child:8082:com.childapp"
  "safebrowser:8083:com.safebrowser"
)

trap 'echo ""; echo "ERROR: failed at line $LINENO: $BASH_COMMAND"' ERR

if ! command -v npx >/dev/null 2>&1; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    # shellcheck disable=SC1091
    source "$NVM_DIR/nvm.sh"
  fi
fi

for cmd in adb node npm npx curl awk grep; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "ERROR: $cmd is not installed (or not in PATH)."
    exit 1
  }
done

# Optional filter: ./reload-metro.sh parent   OR   ./reload-metro.sh child safebrowser
FILTER_APPS=("$@")
TARGET_APPS=()

if [[ ${#FILTER_APPS[@]} -gt 0 ]]; then
  for entry in "${ALL_APPS[@]}"; do
    IFS=: read -r app port package <<< "$entry"
    for f in "${FILTER_APPS[@]}"; do
      if [[ "$app" == "$f" ]]; then
        TARGET_APPS+=("$entry")
        break
      fi
    done
  done
  if [[ ${#TARGET_APPS[@]} -eq 0 ]]; then
    echo "ERROR: Unknown app name. Use: parent, child, safebrowser"
    exit 1
  fi
else
  TARGET_APPS=("${ALL_APPS[@]}")
fi

stop_port() {
  local port="$1"
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "$port/tcp" >/dev/null 2>&1 || true
  elif command -v lsof >/dev/null 2>&1; then
    lsof -ti "tcp:$port" | xargs -r kill 2>/dev/null || true
  fi
}

is_connected() {
  adb devices | awk -v d="$1" '$1 == d && $2 == "device" { f=1 } END { exit !f }'
}

adb start-server >/dev/null
mapfile -t DEVICES < <(adb devices | awk '$2 == "device" {print $1}')

if [[ ${#DEVICES[@]} -eq 0 ]]; then
  echo "ERROR: No connected ADB devices found."
  exit 1
fi

EMULATOR_DEVICE="$(printf '%s\n' "${DEVICES[@]}" | awk '/^emulator-/ {print; exit}')"
mapfile -t PHYSICAL_DEVICES < <(printf '%s\n' "${DEVICES[@]}" | awk '$0 !~ /^emulator-/ {print}')

CHILD_BROWSER_DEVICES=()
if [[ ${#PHYSICAL_DEVICES[@]} -gt 0 ]]; then
  CHILD_BROWSER_DEVICES=("${PHYSICAL_DEVICES[@]}")
elif [[ -n "$EMULATOR_DEVICE" ]]; then
  CHILD_BROWSER_DEVICES=("$EMULATOR_DEVICE")
fi

devices_for() {
  case "$1" in
    parent)
      [[ -n "$EMULATOR_DEVICE" ]] && printf '%s\n' "$EMULATOR_DEVICE"
      ;;
    child|safebrowser)
      if [[ ${#CHILD_BROWSER_DEVICES[@]} -gt 0 ]]; then
        printf '%s\n' "${CHILD_BROWSER_DEVICES[@]}"
      fi
      ;;
  esac
}

echo ""
echo "=========================================="
echo " FAST METRO RESTART & APP RELOAD"
echo "=========================================="

# 1. Restart Metro & configure adb reverse
for entry in "${TARGET_APPS[@]}"; do
  IFS=: read -r app port package <<< "$entry"
  APP_DIR="$BASE_DIR/$app"
  LOG="/tmp/metro-$app.log"

  mapfile -t APP_DEVICES < <(devices_for "$app")
  if [[ ${#APP_DEVICES[@]} -eq 0 ]]; then
    echo "SKIP: No target device for $app"
    continue
  fi

  if [[ ! -d "$APP_DIR" ]]; then
    echo "ERROR: Directory not found: $APP_DIR"
    exit 1
  fi

  for d in "${APP_DEVICES[@]}"; do
    is_connected "$d" && {
      adb -s "$d" reverse "tcp:$port" "tcp:$port" >/dev/null 2>&1 || true
      adb -s "$d" reverse "tcp:$API_PORT" "tcp:$API_PORT" >/dev/null 2>&1 || true
    }
  done

  echo "Restarting Metro for $app on port $port..."
  stop_port "$port"
  sleep 1

  (
    cd "$APP_DIR"
    nohup npx react-native start --port "$port" --reset-cache \
      > "$LOG" 2>&1 < /dev/null &
    echo $! > "/tmp/metro-$app.pid"
  )
done

# 2. Wait for Metro & verify bundle
for entry in "${TARGET_APPS[@]}"; do
  IFS=: read -r app port package <<< "$entry"
  mapfile -t APP_DEVICES < <(devices_for "$app")
  [[ ${#APP_DEVICES[@]} -eq 0 ]] && continue

  ready=false
  for ((i=1; i<=60; i++)); do
    if curl -fsS "http://127.0.0.1:$port/status" 2>/dev/null | grep -q "packager-status:running"; then
      ready=true
      break
    fi
    sleep 1
  done

  if [[ "$ready" != true ]]; then
    echo "ERROR: Metro failed to start for $app (port $port)."
    tail -25 "/tmp/metro-$app.log" || true
    exit 1
  fi

  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 300 \
    "http://127.0.0.1:$port/index.bundle?platform=android&dev=true&minify=false" || echo 000)"

  if [[ "$code" != "200" ]]; then
    echo "ERROR: Bundle failed for $app (HTTP $code)."
    grep -A8 "ERROR" "/tmp/metro-$app.log" | tail -25 || tail -25 "/tmp/metro-$app.log"
    exit 1
  fi

  echo "READY & BUNDLE OK: $app (:$port)"
done

# 3. Reload / relaunch active apps
for entry in "${TARGET_APPS[@]}"; do
  IFS=: read -r app port package <<< "$entry"
  mapfile -t APP_DEVICES < <(devices_for "$app")
  for d in "${APP_DEVICES[@]}"; do
    is_connected "$d" || continue
    echo "Relaunching $app ($package) on $d..."
    adb -s "$d" shell am force-stop "$package" >/dev/null 2>&1 || true
    adb -s "$d" shell monkey -p "$package" -c android.intent.category.LAUNCHER 1 >/dev/null
  done
done

echo ""
echo "Metro reload complete!"