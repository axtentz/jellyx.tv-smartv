#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SMARTTV_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
LOCAL_PROPS="/home/axel/JELLYX.TV/jellyx/local.properties"
DEFAULT_TELEMETRY_URL="https://telemetry.jellyxtv.duckdns.org"

read_prop() {
  local key="$1"
  local file="$2"
  [[ -f "$file" ]] || return 0
  awk -v k="$key" '
    BEGIN { FS="=" }
    /^[[:space:]]*#/ { next }
    /^[[:space:]]*$/ { next }
    {
      name=$1
      sub(/^[[:space:]]+/, "", name)
      sub(/[[:space:]]+$/, "", name)
      if (name == k) {
        val=substr($0, index($0, "=") + 1)
        sub(/\r$/, "", val)
        sub(/^[[:space:]]+/, "", val)
        sub(/[[:space:]]+$/, "", val)
        if ((val ~ /^".*"$/) || (val ~ /^\x27.*\x27$/)) {
          val=substr(val, 2, length(val) - 2)
        }
        print val
        exit
      }
    }
  ' "$file"
}

KEY_ID="${JELLYXTV_DEBUG_KEY_ID:-$(read_prop "JELLYXTV_DEBUG_KEY_ID" "$LOCAL_PROPS")}"
SECRET="${JELLYXTV_DEBUG_SECRET:-$(read_prop "JELLYXTV_DEBUG_SECRET" "$LOCAL_PROPS")}"
TELEMETRY_URL="${JELLYXTV_DEBUG_TELEMETRY_URL:-$(read_prop "JELLYXTV_DEBUG_TELEMETRY_URL" "$LOCAL_PROPS")}"
if [[ -z "${TELEMETRY_URL}" ]]; then
  TELEMETRY_URL="${DEFAULT_TELEMETRY_URL}"
fi

if [[ -z "${KEY_ID}" ]]; then
  echo "[build-debug-telemetry] ERROR: JELLYXTV_DEBUG_KEY_ID is not set in env or ${LOCAL_PROPS}" >&2
  exit 1
fi
if [[ -z "${SECRET}" ]]; then
  echo "[build-debug-telemetry] ERROR: JELLYXTV_DEBUG_SECRET is not set in env or ${LOCAL_PROPS}" >&2
  exit 1
fi

echo "[build-debug-telemetry] Telemetry enabled (url=${TELEMETRY_URL}, keyId=set, secret=set)"

cd "${SMARTTV_ROOT}"

echo "[build-debug-telemetry] Building debug web-tv (apps/web-tv/dist)..."
VITE_DEBUG_TELEMETRY_ENABLED=true \
VITE_DEBUG_TELEMETRY_URL="${TELEMETRY_URL}" \
VITE_DEBUG_TELEMETRY_KEY_ID="${KEY_ID}" \
VITE_DEBUG_TELEMETRY_SECRET="${SECRET}" \
VITE_DEBUG_TELEMETRY_PLATFORM="web-tv" \
  npm --workspace=@jellyx/app-web-tv run build

echo "[build-debug-telemetry] Building debug tizen (apps/tizen/dist)..."
VITE_DEBUG_TELEMETRY_ENABLED=true \
VITE_DEBUG_TELEMETRY_URL="${TELEMETRY_URL}" \
VITE_DEBUG_TELEMETRY_KEY_ID="${KEY_ID}" \
VITE_DEBUG_TELEMETRY_SECRET="${SECRET}" \
VITE_DEBUG_TELEMETRY_PLATFORM="tizen" \
  npm --workspace=@jellyx/app-tizen run build

echo "[build-debug-telemetry] Packaging debug Tizen .wgt..."
node --input-type=module - "${SMARTTV_ROOT}" <<'EOF'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  MAX_INITIAL_JS_GZIP_BYTES,
  buildZipBuffer,
  formatKb,
  measureInitialJsBudget,
  sha256File,
} from './tools/package-utils.mjs';

const root = process.argv[2];
const tizenDir = join(root, 'apps', 'tizen');
const pkg = JSON.parse(readFileSync(join(tizenDir, 'package.json'), 'utf8'));
const version = pkg.version;
if (!version) {
  throw new Error(`Missing version in ${join(tizenDir, 'package.json')}`);
}

const distDir = join(tizenDir, 'dist');
const releaseDir = join(tizenDir, 'release');
const wgtName = `jellyx-tizen-v${version}-debug.wgt`;
const wgtPath = join(releaseDir, wgtName);
const shaPath = `${wgtPath}.sha256`;

const distConfigPath = join(distDir, 'config.xml');
const rootConfigPath = join(tizenDir, 'config.xml');
if (!existsSync(distConfigPath) && existsSync(rootConfigPath)) {
  copyFileSync(rootConfigPath, distConfigPath);
}

const budget = measureInitialJsBudget(distDir);
console.log('[build-debug-telemetry] Initial JS chunks:');
for (const chunk of budget.chunks) {
  console.log(
    `  - ${chunk.file}: ${formatKb(chunk.rawBytes)} raw | ${formatKb(chunk.gzipBytes)} gzip (${chunk.gzipBytes} B)`,
  );
}
console.log(
  `[build-debug-telemetry] Total initial JS gzip: ${formatKb(budget.totalGzipBytes)} (${budget.totalGzipBytes} B) / limit ${formatKb(MAX_INITIAL_JS_GZIP_BYTES)}`,
);
if (!budget.withinBudget) {
  const msg = `Initial JS gzip budget exceeded: ${budget.totalGzipBytes} B > ${MAX_INITIAL_JS_GZIP_BYTES} B`;
  if (process.env.STRICT_JS_BUDGET === '1') {
    throw new Error(msg);
  }
  console.warn(`[build-debug-telemetry] WARNING: ${msg}`);
}

mkdirSync(releaseDir, { recursive: true });
rmSync(wgtPath, { force: true });
rmSync(shaPath, { force: true });

const zipBuffer = buildZipBuffer(distDir);
writeFileSync(wgtPath, zipBuffer);

const wgtBytes = statSync(wgtPath).size;
const sha256 = sha256File(wgtPath);
writeFileSync(shaPath, `${sha256}  ${wgtName}\n`, 'utf8');

console.log(`[build-debug-telemetry] Debug package created: ${wgtPath} (${formatKb(wgtBytes)}, ${wgtBytes} B)`);
console.log(`[build-debug-telemetry] SHA-256: ${sha256}`);
console.log(`[build-debug-telemetry] Checksum file: ${shaPath}`);
EOF
