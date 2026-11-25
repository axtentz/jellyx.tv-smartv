#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Jellyx.tv Smart TV — Samsung Tizen DUID Registration & .wgt Signing Helper
# ==============================================================================
# Usage:
#   ./tools/sign-tizen.sh [PROFILE_NAME] [TV_IP]
#
# Environment variables:
#   TIZEN_PROFILE   Security profile name in Tizen Certificate Manager (default: JellyxSamsung)
#   TIZEN_TV_IP     Optional Samsung TV IP for sdb connect + DUID lookup
#   TIZEN_WGT       Path to unsigned .wgt (default: apps/tizen/release/jellyx-tizen-v0.1.7.wgt)
#   TIZEN_OUT_DIR   Output directory for signed .wgt (default: apps/tizen/release/signed)
#   TIZEN_DOCKER    Set to 1 to run via Docker image (ghcr.io/samsung/tizen-studio or custom)
#   TIZEN_DOCKER_IMAGE Docker image name if TIZEN_DOCKER=1
#
# Prerequisites (native):
#   - Samsung Tizen Studio CLI (`tizen`, `sdb`) installed and in PATH
#   - Samsung Distributor Certificate (with registered TV DUIDs) + Author Certificate
#     configured under Certificate Manager (`tizen security-profiles list`)
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

PROFILE_NAME="${1:-${TIZEN_PROFILE:-JellyxSamsung}}"
TV_IP="${2:-${TIZEN_TV_IP:-}}"
WGT_PATH="${TIZEN_WGT:-${REPO_ROOT}/apps/tizen/release/jellyx-tizen-v0.1.7.wgt}"
OUT_DIR="${TIZEN_OUT_DIR:-${REPO_ROOT}/apps/tizen/release/signed}"
USE_DOCKER="${TIZEN_DOCKER:-0}"
DOCKER_IMAGE="${TIZEN_DOCKER_IMAGE:-tizen-studio-cli:latest}"

if [[ ! -f "${WGT_PATH}" ]]; then
  echo "[sign-tizen] ERROR: Unsigned .wgt not found at ${WGT_PATH}" >&2
  echo "[sign-tizen] Run: npm run build && node tools/package-tizen.mjs" >&2
  exit 1
fi

mkdir -p "${OUT_DIR}"

if [[ -n "${TV_IP}" ]] && command -v sdb >/dev/null 2>&1; then
  echo "[sign-tizen] Connecting to Samsung TV at ${TV_IP}:26101..."
  sdb connect "${TV_IP}:26101" || true
  echo "[sign-tizen] Connected devices and DUID:"
  sdb devices || true
  sdb capability 2>/dev/null | grep -i duid || true
fi

if [[ "${USE_DOCKER}" == "1" ]]; then
  if ! command -v docker >/dev/null 2>&1; then
    echo "[sign-tizen] ERROR: TIZEN_DOCKER=1 requested but docker is not installed." >&2
    exit 1
  fi
  echo "[sign-tizen] Signing via Docker (${DOCKER_IMAGE}) with profile '${PROFILE_NAME}'..."
  docker run --rm \
    -v "${REPO_ROOT}:/workspace" \
    -v "${HOME}/tizen-studio-data:/root/tizen-studio-data" \
    -w /workspace \
    "${DOCKER_IMAGE}" \
    tizen package -t wgt -s "${PROFILE_NAME}" -o /workspace/apps/tizen/release/signed -- "${WGT_PATH#${REPO_ROOT}/}"
else
  if ! command -v tizen >/dev/null 2>&1; then
    echo "[sign-tizen] ERROR: 'tizen' CLI not found in PATH." >&2
    echo "[sign-tizen] Install Samsung Tizen Studio CLI or re-run with TIZEN_DOCKER=1." >&2
    exit 1
  fi
  echo "[sign-tizen] Signing ${WGT_PATH} with profile '${PROFILE_NAME}'..."
  tizen package -t wgt -s "${PROFILE_NAME}" -o "${OUT_DIR}" -- "${WGT_PATH}"
fi

SIGNED_WGT="${OUT_DIR}/$(basename "${WGT_PATH}")"
if [[ -f "${SIGNED_WGT}" ]]; then
  sha256sum "${SIGNED_WGT}" > "${SIGNED_WGT}.sha256"
  echo "[sign-tizen] Signed package ready: ${SIGNED_WGT}"
  echo "[sign-tizen] Install on TV via: sdb install \"${SIGNED_WGT}\""
else
  echo "[sign-tizen] Completed. Check ${OUT_DIR} for signed output."
fi
