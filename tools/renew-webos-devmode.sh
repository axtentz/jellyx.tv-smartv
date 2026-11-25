#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Jellyx.tv Smart TV — LG webOS Developer Mode Timer Renewal Script
# ==============================================================================
# LG webOS Developer Mode expires automatically (typically every 50–1000 hours).
# Run this script via cron (e.g. every 12 hours) to keep the TV dev session alive.
#
# Cron example (`crontab -e`):
#   0 */12 * * * WEBOS_DEV_SESSION_TOKEN="your-token-here" /path/to/tools/renew-webos-devmode.sh >> /var/log/jellyx-webos-devmode.log 2>&1
#
# Where to get the session token:
#   1. Open the Developer Mode app on your LG TV and enable Key Server / Dev Mode.
#   2. Fetch the token via: `ares-novacom --device <tv-name> --getkey` or from
#      `/var/luna/preferences/devmode_enabled` / LG Developer Mode session URL.
# ==============================================================================

SESSION_TOKEN="${1:-${WEBOS_DEV_SESSION_TOKEN:-}}"
ENDPOINT="https://developer.lge.com/secure/ResetDevModeSession.dev"

if [[ -z "${SESSION_TOKEN}" ]]; then
  echo "[renew-webos-devmode] ERROR: Missing session token." >&2
  echo "Usage: WEBOS_DEV_SESSION_TOKEN=<token> $0" >&2
  exit 1
fi

if ! command -v curl >/dev/null 2>&1; then
  echo "[renew-webos-devmode] ERROR: curl is required." >&2
  exit 1
fi

TIMESTAMP="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
RESPONSE="$(curl -fsS --max-time 15 "${ENDPOINT}?sessionToken=${SESSION_TOKEN}")"

echo "[${TIMESTAMP}] webOS DevMode renewal response: ${RESPONSE}"
