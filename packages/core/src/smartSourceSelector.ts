import { NETWORK_PROBE_CONSTANTS, SMART_SOURCE_CONSTANTS } from './constants';
import type {
  DeviceCapabilities,
  JellyxMediaStream,
  JellyxSource,
  TvPlatformId,
  VideoRangeType,
} from './types';

export interface SelectSourceInput {
  sources: readonly JellyxSource[];
  capabilities?: DeviceCapabilities | null;
  estimatedBandwidthBps?: number | null;
  manualSourceIndex?: number | null;
}

export interface SelectSourceAsyncInput {
  sources: readonly JellyxSource[];
  capabilities?: DeviceCapabilities | null;
  estimateBandwidthBps?: (sourcePath: string) => Promise<number>;
  manualSourceIndex?: number | null;
}

export interface SmartSourceSelectionResult {
  source: JellyxSource;
  probeInvoked: boolean;
  probeTargetPath: string | null;
}

interface ClassifiedSource {
  source: JellyxSource;
  is4kOrHdr: boolean;
  videoRangeType: VideoRangeType;
  requiredBitrateBps: number;
}

const HDR_4K_RANGE_TYPES: ReadonlySet<VideoRangeType> = new Set([
  'DOVI',
  'DOVI_WITH_HDR10',
  'DOVI_WITH_HDR10_PLUS',
  'HDR10',
  'HDR10_PLUS',
]);

const DOLBY_VISION_RANGE_TYPES: ReadonlySet<VideoRangeType> = new Set([
  'DOVI',
  'DOVI_WITH_HDR10',
  'DOVI_WITH_HDR10_PLUS',
]);

const SAFE_FALLBACK_CAPABILITIES: DeviceCapabilities = {
  supportsDolbyVision: false,
  supportsHdr10Plus: false,
  supportsHdr10: false,
  supports4kHevcHw: false,
  isLowRamDevice: true,
  totalRamMb: 0,
};

export function isHighEndDevice(capabilities: DeviceCapabilities): boolean {
  return (
    !capabilities.isLowRamDevice &&
    capabilities.totalRamMb >= SMART_SOURCE_CONSTANTS.highEndMinRamMb &&
    capabilities.supports4kHevcHw
  );
}

function isIncompleteLocalSource(source: JellyxSource): boolean {
  return (
    source.type === 'LOCAL' &&
    (source.path.toLowerCase().endsWith('.download') || source.size <= 0)
  );
}

function classifySource(source: JellyxSource): ClassifiedSource {
  const videoStream = source.mediaStreams.find((s) => s.type === 'VIDEO');
  const width = videoStream?.width ?? 0;
  const videoRangeType: VideoRangeType = videoStream?.videoRangeType ?? 'SDR';
  const is4kOrHdr =
    width >= SMART_SOURCE_CONSTANTS.uhdMinWidth || HDR_4K_RANGE_TYPES.has(videoRangeType);
  const requiredBitrateBps =
    source.bitrate ?? videoStream?.bitRate ?? SMART_SOURCE_CONSTANTS.defaultAssumedBitrateBps;

  return {
    source,
    is4kOrHdr,
    videoRangeType,
    requiredBitrateBps,
  };
}

function isHdrCompatible(
  videoRangeType: VideoRangeType,
  capabilities: DeviceCapabilities,
): boolean {
  switch (videoRangeType) {
    case 'DOVI':
      // Pure Dolby Vision Profile 5 without HDR10 fallback requires native DV support
      return capabilities.supportsDolbyVision;
    case 'DOVI_WITH_HDR10':
    case 'DOVI_WITH_HDR10_PLUS':
    case 'HDR10_PLUS':
    case 'HDR10':
      return (
        capabilities.supportsDolbyVision ||
        capabilities.supportsHdr10Plus ||
        capabilities.supportsHdr10
      );
    default:
      return true;
  }
}

function minByBitrate(entries: readonly ClassifiedSource[]): ClassifiedSource | undefined {
  let best: ClassifiedSource | undefined;
  for (let i = 0; i < entries.length; i += 1) {
    const item = entries[i]!;
    if (!best || item.requiredBitrateBps < best.requiredBitrateBps) {
      best = item;
    }
  }
  return best;
}

interface SelectionPlan {
  immediateSource?: JellyxSource;
  fallbackSource?: JellyxSource;
  compatibleHighEndCandidates?: ClassifiedSource[];
  probeTargetPath: string | null;
}

function buildSelectionPlan(
  sources: readonly JellyxSource[],
  capabilitiesInput?: DeviceCapabilities | null,
  manualSourceIndex?: number | null,
): SelectionPlan {
  if (sources.length === 0) {
    throw new Error('Media sources list must not be empty');
  }

  if (
    manualSourceIndex !== null &&
    manualSourceIndex !== undefined &&
    manualSourceIndex >= 0 &&
    manualSourceIndex < sources.length
  ) {
    return {
      immediateSource: sources[manualSourceIndex]!,
      probeTargetPath: null,
    };
  }

  const validLocal = sources.find(
    (source) => source.type === 'LOCAL' && !isIncompleteLocalSource(source),
  );
  if (validLocal) {
    return {
      immediateSource: validLocal,
      probeTargetPath: null,
    };
  }

  const filteredPlayable = sources.filter((source) => !isIncompleteLocalSource(source));
  const playableSources = filteredPlayable.length > 0 ? filteredPlayable : sources;

  if (playableSources.length === 1) {
    return {
      immediateSource: playableSources[0]!,
      probeTargetPath: null,
    };
  }

  const capabilities = capabilitiesInput ?? SAFE_FALLBACK_CAPABILITIES;
  const classified = playableSources.map(classifySource);

  const sdrCandidates = classified.filter((entry) => !entry.is4kOrHdr);
  const fallbackEntry = minByBitrate(sdrCandidates) ?? minByBitrate(classified)!;
  const fallbackSource = fallbackEntry.source;

  if (!isHighEndDevice(capabilities)) {
    return {
      immediateSource: fallbackSource,
      probeTargetPath: null,
    };
  }

  const compatibleHighEndCandidates = classified
    .filter((entry) => entry.is4kOrHdr && isHdrCompatible(entry.videoRangeType, capabilities))
    .sort((a, b) => b.requiredBitrateBps - a.requiredBitrateBps);

  if (compatibleHighEndCandidates.length === 0) {
    return {
      immediateSource: fallbackSource,
      probeTargetPath: null,
    };
  }

  const primaryCandidate = compatibleHighEndCandidates[0]!;
  return {
    fallbackSource,
    compatibleHighEndCandidates,
    probeTargetPath: primaryCandidate.source.path,
  };
}

function pickFromBandwidth(
  compatibleHighEndCandidates: readonly ClassifiedSource[],
  fallbackSource: JellyxSource,
  estimatedBandwidthBps: number,
): JellyxSource {
  const match = compatibleHighEndCandidates.find((candidate) => {
    const requiredWithSafety = Math.trunc(
      candidate.requiredBitrateBps * SMART_SOURCE_CONSTANTS.bandwidthSafetyFactor,
    );
    return estimatedBandwidthBps >= requiredWithSafety;
  });
  return match ? match.source : fallbackSource;
}

/**
 * Resolves the optimal media source along with whether a bandwidth probe was required.
 */
export function resolveSourceSelection(
  input: SelectSourceInput,
): SmartSourceSelectionResult {
  const plan = buildSelectionPlan(
    input.sources,
    input.capabilities,
    input.manualSourceIndex,
  );

  if (plan.immediateSource) {
    return {
      source: plan.immediateSource,
      probeInvoked: false,
      probeTargetPath: null,
    };
  }

  const bandwidthBps =
    input.estimatedBandwidthBps ?? NETWORK_PROBE_CONSTANTS.defaultConservativeBps;
  const source = pickFromBandwidth(
    plan.compatibleHighEndCandidates!,
    plan.fallbackSource!,
    bandwidthBps,
  );

  return {
    source,
    probeInvoked: true,
    probeTargetPath: plan.probeTargetPath,
  };
}

/**
 * Selects the optimal media source 1:1 with `SmartSourceSelector.kt`.
 */
export function selectSource(input: SelectSourceInput): JellyxSource {
  return resolveSourceSelection(input).source;
}

/**
 * Asynchronous variant that only invokes `estimateBandwidthBps` when a high-end HDR/4K
 * candidate requires network verification.
 */
export async function selectSourceAsync(
  input: SelectSourceAsyncInput,
): Promise<SmartSourceSelectionResult> {
  const plan = buildSelectionPlan(
    input.sources,
    input.capabilities,
    input.manualSourceIndex,
  );

  if (plan.immediateSource) {
    return {
      source: plan.immediateSource,
      probeInvoked: false,
      probeTargetPath: null,
    };
  }

  const bandwidthBps = input.estimateBandwidthBps
    ? await input.estimateBandwidthBps(plan.probeTargetPath!)
    : NETWORK_PROBE_CONSTANTS.defaultConservativeBps;

  const source = pickFromBandwidth(
    plan.compatibleHighEndCandidates!,
    plan.fallbackSource!,
    bandwidthBps,
  );

  return {
    source,
    probeInvoked: true,
    probeTargetPath: plan.probeTargetPath,
  };
}

function isAudioStreamSupported(
  stream: JellyxMediaStream,
  capabilities: DeviceCapabilities,
): boolean {
  const codec = stream.codec.trim().toLowerCase();
  if (codec === 'truehd' || codec === 'mlp' || codec === 'mlp fba') {
    return capabilities.supportsTrueHd === true;
  }
  if (
    codec === 'dts' ||
    codec === 'dca' ||
    codec === 'dtshd' ||
    codec.indexOf('dts-') === 0
  ) {
    return capabilities.supportsDts === true;
  }
  const hasAtmosTag =
    (stream.profile ?? '').toLowerCase().indexOf('atmos') >= 0 ||
    (stream.title ?? '').toLowerCase().indexOf('atmos') >= 0 ||
    (stream.displayTitle ?? '').toLowerCase().indexOf('atmos') >= 0;
  if (hasAtmosTag && capabilities.supportsAtmos === false) {
    return false;
  }
  return true;
}

/**
 * Returns `true` when the source has audio streams and none can be direct-played
 * by the device without audio transcoding (e.g. TrueHD/DTS on Smart TVs).
 */
export function needsAudioTranscode(
  source: JellyxSource,
  capabilities: DeviceCapabilities,
): boolean {
  const audioStreams = source.mediaStreams.filter((stream) => stream.type === 'AUDIO');
  if (audioStreams.length === 0) {
    return false;
  }
  return !audioStreams.some((stream) => isAudioStreamSupported(stream, capabilities));
}

/**
 * Returns `true` for LG webOS when the video stream is Dolby Vision and the container
 * or path indicates an MKV file (webOS native HTML5/MSE pipeline requires MP4/TS for DV).
 */
export function needsDolbyVisionContainerRemux(
  source: JellyxSource,
  platformId: TvPlatformId,
): boolean {
  if (platformId !== 'webos') {
    return false;
  }

  const hasDolbyVision = source.mediaStreams.some((stream) => {
    if (stream.type !== 'VIDEO') return false;
    if (stream.videoRangeType && DOLBY_VISION_RANGE_TYPES.has(stream.videoRangeType)) {
      return true;
    }
    return Boolean(stream.videoDoViTitle && stream.videoDoViTitle.trim().length > 0);
  });

  if (!hasDolbyVision) {
    return false;
  }

  const container = (source.container ?? '').trim().toLowerCase();
  if (container === 'mkv' || container === 'matroska') {
    return true;
  }

  const rawPath = source.path.trim();
  const qIdx = rawPath.indexOf('?');
  const pathWithoutQuery = (qIdx >= 0 ? rawPath.slice(0, qIdx) : rawPath).toLowerCase();
  if (pathWithoutQuery.endsWith('.mkv')) {
    return true;
  }

  const query = qIdx >= 0 ? rawPath.slice(qIdx + 1).toLowerCase() : '';
  return query.indexOf('container=mkv') >= 0 || query.indexOf('container=matroska') >= 0;
}
