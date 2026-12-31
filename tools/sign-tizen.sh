#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Jellyx.tv Smart TV — Samsung Tizen DUID Registration & .wgt Signing Helper
# ==============================================================================
# Usage:
#   ./tools/sign-tizen.sh [--install] [PROFILE_NAME] [TV_IP]
#
# Flags:
#   --install       Install the signed .wgt onto the TV via `sdb install` (requires TV_IP)
#
# Environment variables:
#   TIZEN_PROFILE   Security profile name in Tizen Certificate Manager (default: JellyxSamsung)
#   TIZEN_TV_IP     Optional Samsung TV IP for sdb connect + DUID lookup
#   TIZEN_WGT       Path to unsigned .wgt (default: apps/tizen/release/jellyx-tizen-v<version>.wgt)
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

INSTALL_ON_TV=0
POSITIONAL=()
for arg in "$@"; do
  case "${arg}" in
    --install)
      INSTALL_ON_TV=1
      ;;
    -h|--help)
      echo "Usage: ./tools/sign-tizen.sh [--install] [PROFILE_NAME] [TV_IP]"
      exit 0
      ;;
    *)
      POSITIONAL+=("${arg}")
      ;;
  esac
done

TIZEN_VERSION="$(node -p "require('${REPO_ROOT}/apps/tizen/package.json').version" 2>/dev/null || echo "0.1.7")"

PROFILE_NAME="${POSITIONAL[0]:-${TIZEN_PROFILE:-JellyxSamsung}}"
TV_IP="${POSITIONAL[1]:-${TIZEN_TV_IP:-}}"
WGT_PATH="${TIZEN_WGT:-${REPO_ROOT}/apps/tizen/release/jellyx-tizen-v${TIZEN_VERSION}.wgt}"
OUT_DIR="${TIZEN_OUT_DIR:-${REPO_ROOT}/apps/tizen/release/signed}"
USE_DOCKER="${TIZEN_DOCKER:-0}"
DOCKER_IMAGE="${TIZEN_DOCKER_IMAGE:-tizen-studio-cli:latest}"

if [[ ! -f "${WGT_PATH}" ]]; then
  echo "[sign-tizen] ERROR: Unsigned .wgt not found at ${WGT_PATH}" >&2
  echo "[sign-tizen] Run: npm run build && node tools/package-tizen.mjs" >&2
  exit 1
fi

mkdir -p "${OUT_DIR}"

STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "${STAGE_DIR}"' EXIT

if command -v unzip >/dev/null 2>&1; then
  unzip -q -o "${WGT_PATH}" -d "${STAGE_DIR}"
elif command -v python3 >/dev/null 2>&1; then
  python3 -m zipfile -e "${WGT_PATH}" "${STAGE_DIR}"
else
  echo "[sign-tizen] ERROR: Neither 'unzip' nor 'python3' found to extract ${WGT_PATH}." >&2
  exit 1
fi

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
    -v "${STAGE_DIR}:/tmp/tizen-stage" \
    -v "${OUT_DIR}:/out" \
    -v "${HOME}/tizen-studio-data:${HOME}/tizen-studio-data" \
    -e HOME="${HOME}" \
    -w /workspace \
    "${DOCKER_IMAGE}" \
    tizen package -t wgt -s "${PROFILE_NAME}" -o /out -- /tmp/tizen-stage
else
  if ! command -v tizen >/dev/null 2>&1; then
    echo "[sign-tizen] ERROR: 'tizen' CLI not found in PATH." >&2
    echo "[sign-tizen] Install Samsung Tizen Studio CLI or re-run with TIZEN_DOCKER=1." >&2
    exit 1
  fi
  echo "[sign-tizen] Signing ${WGT_PATH} (staged at ${STAGE_DIR}) with profile '${PROFILE_NAME}'..."
  tizen package -t wgt -s "${PROFILE_NAME}" -o "${OUT_DIR}" -- "${STAGE_DIR}"
fi

SIGNED_WGT="${OUT_DIR}/$(basename "${WGT_PATH}")"
if [[ ! -f "${SIGNED_WGT}" ]]; then
  SIGNED_WGT="$(ls -t "${OUT_DIR}"/*.wgt 2>/dev/null | head -n1 || true)"
fi

if [[ -n "${SIGNED_WGT}" && -f "${SIGNED_WGT}" ]]; then
  sha256sum "${SIGNED_WGT}" > "${SIGNED_WGT}.sha256"
  echo "[sign-tizen] Signed package ready: ${SIGNED_WGT}"
  if [[ "${INSTALL_ON_TV}" == "1" ]]; then
    if [[ -z "${TV_IP}" ]]; then
      echo "[sign-tizen] ERROR: --install requires TV_IP (pass as arg or set TIZEN_TV_IP)." >&2
      exit 1
    fi
    if ! command -v sdb >/dev/null 2>&1; then
      echo "[sign-tizen] ERROR: 'sdb' CLI not found in PATH for --install." >&2
      exit 1
    fi
    echo "[sign-tizen] Installing ${SIGNED_WGT} on TV (${TV_IP}:26101)..."
    sdb install "${SIGNED_WGT}"
  else
    echo "[sign-tizen] Install on TV via: sdb install \"${SIGNED_WGT}\""
  fi
else
  echo "[sign-tizen] Completed. Check ${OUT_DIR} for signed output."
  if [[ "${INSTALL_ON_TV}" == "1" ]]; then
    echo "[sign-tizen] ERROR: No signed .wgt found in ${OUT_DIR} to install." >&2
    exit 1
  fi
fi
