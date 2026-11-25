import type { JellyxMediaStream, JellyxSource } from '@jellyx/core';
import type {
  EngineLoadRequest,
  PlaybackTrack,
  PlayerEngineError,
  PlayerEngineEvent,
  PlayerEngineEventListener,
  PlayerEngineId,
  PlayerTelemetry,
} from '../types';

const HDR_RANGES: ReadonlySet<string> = new Set([
  'HDR10',
  'HDR10_PLUS',
  'DOVI',
  'DOVI_WITH_HDR10',
  'DOVI_WITH_HDR10_PLUS',
  'HLG',
]);

export function isHdrStream(stream?: JellyxMediaStream | null): boolean {
  if (!stream) return false;
  if (stream.videoRangeType && HDR_RANGES.has(stream.videoRangeType)) {
    return true;
  }
  return Boolean(stream.videoDoViTitle && stream.videoDoViTitle.trim().length > 0);
}

export function buildBaseTelemetry(
  engine: PlayerEngineId,
  request?: EngineLoadRequest | null,
): PlayerTelemetry {
  const source: JellyxSource | undefined = request?.source;
  const videoStream = source?.mediaStreams.find((s) => s.type === 'VIDEO');
  const audioStream = source?.mediaStreams.find((s) => s.type === 'AUDIO');

  const resolution =
    videoStream && videoStream.width && videoStream.height
      ? `${videoStream.width}x${videoStream.height}`
      : null;

  return {
    engine,
    selectionReason: 'INITIAL',
    fallbackReason: null,
    sourceId: source?.id ?? null,
    resolution,
    codec: videoStream?.codec ?? null,
    isHdr: isHdrStream(videoStream),
    videoBitrateBps: videoStream?.bitRate ?? source?.bitrate ?? null,
    audioBitrateBps: audioStream?.bitRate ?? null,
    bufferAheadSec: 0,
    droppedFrames: 0,
    isLiveTv: request?.isLiveTv ?? false,
  };
}

export function mapJellyxStreamsToTracks(source: JellyxSource): PlaybackTrack[] {
  const tracks: PlaybackTrack[] = [];
  for (let i = 0; i < source.mediaStreams.length; i += 1) {
    const stream = source.mediaStreams[i]!;
    const mappedType =
      stream.type === 'AUDIO'
        ? 'audio'
        : stream.type === 'SUBTITLE'
          ? 'subtitle'
          : 'video';
    const index = stream.index ?? i;
    tracks.push({
      id: `${mappedType}:${index}`,
      index,
      type: mappedType,
      language: stream.language ?? null,
      title: stream.displayTitle ?? stream.title ?? null,
      codec: stream.codec ?? null,
      isExternal: Boolean(stream.isExternal),
      url: stream.path ?? null,
      isDefault: false,
      isForced: false,
    });
  }
  return tracks;
}

export class EngineEventBus {
  private readonly listeners = new Set<PlayerEngineEventListener>();

  subscribe(listener: PlayerEngineEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: PlayerEngineEvent): void {
    const snapshot = Array.from(this.listeners);
    for (let i = 0; i < snapshot.length; i += 1) {
      const fn = snapshot[i];
      if (fn) {
        fn(event);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

export function createEngineError(
  code: string,
  message: string,
  category: PlayerEngineError['category'],
  recoverable: boolean,
  httpStatus?: number,
): PlayerEngineError {
  return {
    code,
    message,
    category,
    recoverable,
    httpStatus,
  };
}
