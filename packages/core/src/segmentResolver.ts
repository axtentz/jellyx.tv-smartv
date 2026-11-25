import { SEGMENT_CONSTANTS } from './constants';
import type { JellyxChapter, JellyxSegment, JellyxSegmentType } from './types';

export interface OfficialMediaSegmentDto {
  type: string;
  startTicks: number;
  endTicks: number;
}

export interface SegmentProviders {
  getCachedSegments?: (itemId: string) => Promise<JellyxSegment[] | null | undefined>;
  getOfficialSegments?: (
    itemId: string,
  ) => Promise<Array<OfficialMediaSegmentDto | JellyxSegment> | null | undefined>;
  getIntroSkipperSegments?: (
    itemId: string,
  ) => Promise<JellyxSegment[] | string | Record<string, unknown> | null | undefined>;
  chapters?: readonly JellyxChapter[] | null;
  durationMs?: number | null;
  getItemChaptersAndDuration?: (
    itemId: string,
  ) => Promise<{ chapters: JellyxChapter[]; durationMs?: number | null } | null | undefined>;
}

const INTRO_CHAPTER_REGEX = /^(intro|opening|op|pr[oó]logo)\b/i;
const OUTRO_CHAPTER_REGEX = /^(outro|ending|ed|credits|cr[eé]ditos)\b/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeSegmentType(rawType: string): JellyxSegmentType | null {
  const upper = rawType.trim().toUpperCase();
  if (upper === 'INTRO') return 'INTRO';
  if (upper === 'OUTRO') return 'OUTRO';
  return null;
}

function isJellyxSegment(value: unknown): value is JellyxSegment {
  if (!isRecord(value)) return false;
  return (
    (value.type === 'INTRO' || value.type === 'OUTRO') &&
    typeof value.startMs === 'number' &&
    typeof value.endMs === 'number'
  );
}

/**
 * Maps official Jellyfin MediaSegment API DTOs (10,000 ticks = 1 ms) into `JellyxSegment`s.
 */
export function mapOfficialMediaSegments(
  dtos: ReadonlyArray<OfficialMediaSegmentDto | JellyxSegment>,
): JellyxSegment[] {
  const result: JellyxSegment[] = [];
  for (let i = 0; i < dtos.length; i += 1) {
    const entry = dtos[i]!;
    if (isJellyxSegment(entry)) {
      if (entry.endMs > entry.startMs) {
        result.push({
          type: entry.type,
          startMs: entry.startMs,
          endMs: entry.endMs,
        });
      }
      continue;
    }

    const segType = normalizeSegmentType(entry.type);
    if (!segType) continue;
    const startMs = Math.trunc(entry.startTicks / 10_000);
    const endMs = Math.trunc(entry.endTicks / 10_000);
    if (endMs > startMs) {
      result.push({
        type: segType,
        startMs,
        endMs,
      });
    }
  }
  return result;
}

function parseIntroSkipperSegmentObject(
  obj: unknown,
  type: JellyxSegmentType,
): JellyxSegment | null {
  if (!isRecord(obj)) return null;
  const startSec = obj.IntroStart;
  const endSec = obj.IntroEnd;
  if (
    typeof startSec !== 'number' ||
    typeof endSec !== 'number' ||
    !Number.isFinite(startSec) ||
    !Number.isFinite(endSec)
  ) {
    return null;
  }
  if (endSec <= startSec) {
    return null;
  }
  return {
    type,
    startMs: Math.round(startSec * 1000),
    endMs: Math.round(endSec * 1000),
  };
}

/**
 * Parses IntroSkipper plugin JSON (`Introduction` / `Credits` with `IntroStart` / `IntroEnd` in seconds).
 */
export function parseIntroSkipperJson(
  rawJson: string | Record<string, unknown> | null | undefined,
): JellyxSegment[] {
  if (!rawJson) return [];

  let parsed: unknown;
  if (typeof rawJson === 'string') {
    if (rawJson.trim().length === 0) return [];
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return [];
    }
  } else {
    parsed = rawJson;
  }

  if (!isRecord(parsed)) return [];

  const result: JellyxSegment[] = [];
  const intro = parseIntroSkipperSegmentObject(parsed.Introduction, 'INTRO');
  if (intro) result.push(intro);
  const credits = parseIntroSkipperSegmentObject(parsed.Credits, 'OUTRO');
  if (credits) result.push(credits);
  return result;
}

/**
 * Extracts INTRO and OUTRO segments from named chapter markers using Jellyx v0.1.7 bounds.
 */
export function extractSegmentsFromChapters(
  chapters: readonly JellyxChapter[],
  durationMs?: number | null,
): JellyxSegment[] {
  if (chapters.length === 0) return [];
  const segments: JellyxSegment[] = [];

  for (let i = 0; i < chapters.length; i += 1) {
    const chapter = chapters[i]!;
    const name = (chapter.name ?? '').trim();
    if (name.length === 0) continue;

    const nextChapter = chapters[i + 1];
    const nextStart =
      nextChapter !== undefined
        ? nextChapter.startPositionMs
        : durationMs !== undefined && durationMs !== null
          ? durationMs
          : null;

    if (INTRO_CHAPTER_REGEX.test(name)) {
      if (nextStart !== null) {
        const lengthMs = nextStart - chapter.startPositionMs;
        if (
          lengthMs >= SEGMENT_CONSTANTS.minIntroDurationMs &&
          lengthMs <= SEGMENT_CONSTANTS.maxIntroDurationMs
        ) {
          segments.push({
            type: 'INTRO',
            startMs: chapter.startPositionMs,
            endMs: nextStart,
          });
        }
      }
    } else if (OUTRO_CHAPTER_REGEX.test(name)) {
      const endPos =
        nextStart !== null
          ? nextStart
          : chapter.startPositionMs + SEGMENT_CONSTANTS.defaultOutroFallbackMs;
      if (endPos > chapter.startPositionMs) {
        segments.push({
          type: 'OUTRO',
          startMs: chapter.startPositionMs,
          endMs: endPos,
        });
      }
    }
  }

  return segments;
}

/**
 * 4-tier asynchronous segment resolution cascade:
 * 1) Local/DB cache
 * 2) Official Jellyfin MediaSegment API
 * 3) IntroSkipper plugin endpoint
 * 4) Named chapter markers fallback
 */
export async function resolveSegments(
  itemId: string,
  providers: SegmentProviders,
): Promise<JellyxSegment[]> {
  if (providers.getCachedSegments) {
    try {
      const cached = await providers.getCachedSegments(itemId);
      if (cached && cached.length > 0) {
        return cached;
      }
    } catch {
      // Ignore tier-1 cache error and fall through
    }
  }

  if (providers.getOfficialSegments) {
    try {
      const officialRaw = await providers.getOfficialSegments(itemId);
      if (officialRaw && officialRaw.length > 0) {
        const mapped = mapOfficialMediaSegments(officialRaw);
        if (mapped.length > 0) {
          return mapped;
        }
      }
    } catch {
      // Ignore tier-2 official API failure and fall through
    }
  }

  if (providers.getIntroSkipperSegments) {
    try {
      const introSkipperRaw = await providers.getIntroSkipperSegments(itemId);
      if (Array.isArray(introSkipperRaw)) {
        if (introSkipperRaw.length > 0) {
          return introSkipperRaw;
        }
      } else if (introSkipperRaw) {
        const parsed = parseIntroSkipperJson(introSkipperRaw);
        if (parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Ignore tier-3 plugin failure and fall through
    }
  }

  if (providers.chapters !== undefined && providers.chapters !== null) {
    return extractSegmentsFromChapters(providers.chapters, providers.durationMs);
  }

  if (providers.getItemChaptersAndDuration) {
    try {
      const itemData = await providers.getItemChaptersAndDuration(itemId);
      if (itemData && itemData.chapters.length > 0) {
        return extractSegmentsFromChapters(
          itemData.chapters,
          itemData.durationMs ?? providers.durationMs,
        );
      }
    } catch {
      return [];
    }
  }

  return [];
}
