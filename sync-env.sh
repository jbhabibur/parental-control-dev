#!/usr/bin/env bash
set -e

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$PROJECT_ROOT/.env"

if [ -n "$1" ]; then
  NEW_URL="${1%/}"
  if [ -f "$ENV_FILE" ] && grep -q "^SERVER_URL=" "$ENV_FILE"; then
    sed -i "s|^SERVER_URL=.*|SERVER_URL=$NEW_URL|" "$ENV_FILE"
  else
    echo "SERVER_URL=$NEW_URL" >> "$ENV_FILE"
  fi
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE not found."
  exit 1
fi

SERVER_URL=$(grep -E '^SERVER_URL=' "$ENV_FILE" | head -n1 | cut -d'=' -f2- | tr -d '[:space:]')
SERVER_URL="${SERVER_URL%/}"

if [ -z "$SERVER_URL" ]; then
  echo "ERROR: SERVER_URL is empty in $ENV_FILE"
  exit 1
fi

for APP in child parent safebrowser; do
  TARGET="$PROJECT_ROOT/$APP/src/config/server.ts"
  mkdir -p "$(dirname "$TARGET")"
  cat > "$TARGET" <<EOF
// Auto-generated from root .env by sync-env.sh — do not hardcode URLs elsewhere.
export const SERVER_URL = '$SERVER_URL';
export const API_BASE_URL = \`\${SERVER_URL}/api\`;
EOF
done

GRADLE_PROPS="$PROJECT_ROOT/child/android/gradle.properties"
if grep -q "^SERVER_URL=" "$GRADLE_PROPS"; then
  sed -i "s|^SERVER_URL=.*|SERVER_URL=$SERVER_URL|" "$GRADLE_PROPS"
else
  printf "\n# Backend base URL (synced from root .env)\nSERVER_URL=%s\n" "$SERVER_URL" >> "$GRADLE_PROPS"
fi

echo "Synced SERVER_URL=$SERVER_URL to child, parent, safebrowser, and child/android/gradle.properties."
