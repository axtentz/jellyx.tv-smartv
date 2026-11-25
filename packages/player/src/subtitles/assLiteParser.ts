import type { SubtitleCue } from '../types';

export type SubtitleFormat = 'srt' | 'vtt' | 'ass' | 'ssa';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripHtmlAndVttTags(input: string): string {
  const withoutTags = input.replace(/<\/?[a-zA-Z0-9._:-]+(?:\s+[^>]*)?>/g, '');
  return decodeHtmlEntities(withoutTags).trim();
}

/**
 * Strips ASS/SSA override tags `{\...}` and normalizes `\N`, `\n`, and `\h`.
 * Returns `null` when the line is a vector drawing command (`\p1`..`\p9`).
 */
export function stripAssOverrideTags(rawText: string): string | null {
  if (!rawText) return '';

  // Detect ASS vector drawing mode (e.g. {\p1}m 0 0 l 100 100{\p0})
  if (/\{\\[^}]*\\?p[1-9]\d*[^}]*\}/i.test(rawText)) {
    const withoutDrawings = rawText.replace(
      /\{\\[^}]*\\?p[1-9]\d*[^}]*\}[\s\S]*?(?:\{\\[^}]*\\?p0[^}]*\}|$)/gi,
      '',
    );
    if (withoutDrawings.replace(/\{\\[^}]*\}/g, '').trim().length === 0) {
      return null;
    }
    rawText = withoutDrawings;
  }

  const cleaned = rawText
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\N/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\h/g, ' ')
    .replace(/\r/g, '');

  const lines = cleaned.split('\n').map((line) => line.trim());
  const nonEmpty = lines.filter((line) => line.length > 0);
  if (nonEmpty.length === 0) {
    return '';
  }
  return nonEmpty.join('\n');
}

function parseTimestampMs(raw: string): number | null {
  const trimmed = raw.trim();
  // Matches HH:MM:SS.mmm, HH:MM:SS,mmm, HH:MM:SS.cc, or MM:SS.mmm
  const match =
    /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(trimmed);
  if (!match) return null;

  const hours = match[1] !== undefined ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const fracRaw = match[4] ?? '0';

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds)
  ) {
    return null;
  }

  let ms = 0;
  if (fracRaw.length === 1) {
    ms = Number(fracRaw) * 100;
  } else if (fracRaw.length === 2) {
    // ASS uses centiseconds (0.01s = 10ms)
    ms = Number(fracRaw) * 10;
  } else {
    ms = Number(fracRaw.slice(0, 3));
  }

  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
}

function sortCues(cues: SubtitleCue[]): SubtitleCue[] {
  return cues.sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    return a.endMs - b.endMs;
  });
}

/**
 * Lightweight ES2017 SubRip (`.srt`) parser.
 */
export function parseSrt(content: string): SubtitleCue[] {
  if (!content || content.trim().length === 0) return [];
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!.trim();
    if (!block) continue;

    const lines = block.split('\n');
    let timeLineIdx = 0;
    if (lines.length >= 2 && /^\d+$/.test(lines[0]!.trim())) {
      timeLineIdx = 1;
    }

    const timeLine = lines[timeLineIdx];
    if (!timeLine) continue;

    const arrowIdx = timeLine.indexOf('-->');
    if (arrowIdx < 0) continue;

    const startRaw = timeLine.slice(0, arrowIdx).trim();
    const endRaw = timeLine.slice(arrowIdx + 3).trim().split(/\s+/)[0] ?? '';
    const startMs = parseTimestampMs(startRaw);
    const endMs = parseTimestampMs(endRaw);
    if (startMs === null || endMs === null || endMs <= startMs) continue;

    const text = stripHtmlAndVttTags(lines.slice(timeLineIdx + 1).join('\n'));
    if (!text) continue;

    cues.push({ startMs, endMs, text });
  }

  return sortCues(cues);
}

/**
 * Lightweight ES2017 WebVTT (`.vtt`) parser.
 */
export function parseVtt(content: string): SubtitleCue[] {
  if (!content || content.trim().length === 0) return [];
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!.trim();
    if (!block) continue;

    const upper = block.toUpperCase();
    if (
      upper.indexOf('WEBVTT') === 0 ||
      upper.indexOf('NOTE') === 0 ||
      upper.indexOf('STYLE') === 0 ||
      upper.indexOf('REGION') === 0
    ) {
      continue;
    }

    const lines = block.split('\n');
    let timeLineIdx = -1;
    for (let j = 0; j < lines.length; j += 1) {
      if (lines[j]!.indexOf('-->') >= 0) {
        timeLineIdx = j;
        break;
      }
    }
    if (timeLineIdx < 0) continue;

    const timeLine = lines[timeLineIdx]!;
    const arrowIdx = timeLine.indexOf('-->');
    const startRaw = timeLine.slice(0, arrowIdx).trim();
    const afterArrow = timeLine.slice(arrowIdx + 3).trim();
    const endToken = afterArrow.split(/\s+/)[0] ?? '';

    const startMs = parseTimestampMs(startRaw);
    const endMs = parseTimestampMs(endToken);
    if (startMs === null || endMs === null || endMs <= startMs) continue;

    const text = stripHtmlAndVttTags(lines.slice(timeLineIdx + 1).join('\n'));
    if (!text) continue;

    cues.push({ startMs, endMs, text });
  }

  return sortCues(cues);
}

/**
 * Lightweight ES2017 ASS/SSA parser (`AssLiteParser` ~1 MB RAM footprint).
 * Strips override tags `{\...}` and animations, returning clean timed `SubtitleCue[]`.
 */
export function parseAss(content: string): SubtitleCue[] {
  if (!content || content.trim().length === 0) return [];
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const cues: SubtitleCue[] = [];

  let inEventsSection = false;
  let formatColumns: string[] = [
    'layer',
    'start',
    'end',
    'style',
    'name',
    'marginl',
    'marginr',
    'marginv',
    'effect',
    'text',
  ];
  let startIdx = 1;
  let endIdx = 2;
  let textIdx = 9;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.charAt(0) === ';') continue;

    if (trimmed.charAt(0) === '[') {
      inEventsSection = trimmed.toLowerCase() === '[events]';
      continue;
    }

    if (!inEventsSection) {
      // Allow standalone Dialogue lines if [Events] header was omitted in partial payloads
      if (trimmed.toLowerCase().indexOf('dialogue:') !== 0) {
        continue;
      }
    }

    const lower = trimmed.toLowerCase();
    if (lower.indexOf('format:') === 0) {
      const cols = trimmed
        .slice(7)
        .split(',')
        .map((c) => c.trim().toLowerCase());
      if (cols.length >= 3) {
        formatColumns = cols;
        const foundStart = cols.indexOf('start');
        const foundEnd = cols.indexOf('end');
        const foundText = cols.indexOf('text');
        if (foundStart >= 0) startIdx = foundStart;
        if (foundEnd >= 0) endIdx = foundEnd;
        if (foundText >= 0) textIdx = foundText;
      }
      continue;
    }

    if (lower.indexOf('dialogue:') === 0) {
      const payload = trimmed.slice(9).trim();
      const totalCols = formatColumns.length;
      const parts: string[] = [];
      let cursor = 0;

      for (let col = 0; col < totalCols - 1; col += 1) {
        const commaPos = payload.indexOf(',', cursor);
        if (commaPos < 0) {
          parts.push(payload.slice(cursor));
          cursor = payload.length;
          break;
        }
        parts.push(payload.slice(cursor, commaPos));
        cursor = commaPos + 1;
      }
      if (parts.length < totalCols) {
        parts.push(payload.slice(cursor));
      }

      const startRaw = parts[startIdx];
      const endRaw = parts[endIdx];
      const rawText = parts[textIdx];
      if (startRaw === undefined || endRaw === undefined || rawText === undefined) {
        continue;
      }

      const startMs = parseTimestampMs(startRaw);
      const endMs = parseTimestampMs(endRaw);
      if (startMs === null || endMs === null || endMs <= startMs) {
        continue;
      }

      const cleanText = stripAssOverrideTags(rawText);
      if (cleanText === null || cleanText.length === 0) {
        continue;
      }

      cues.push({ startMs, endMs, text: cleanText });
    }
  }

  return sortCues(cues);
}

/**
 * Detects subtitle format from content or explicit hint and parses into `SubtitleCue[]`.
 */
export function parseSubtitles(
  content: string,
  formatHint?: SubtitleFormat,
): SubtitleCue[] {
  if (!content || content.trim().length === 0) return [];
  if (formatHint === 'ass' || formatHint === 'ssa') {
    return parseAss(content);
  }
  if (formatHint === 'vtt') {
    return parseVtt(content);
  }
  if (formatHint === 'srt') {
    return parseSrt(content);
  }

  const trimmed = content.replace(/^\uFEFF/, '').trim();
  if (/^WEBVTT\b/i.test(trimmed)) {
    return parseVtt(trimmed);
  }
  if (
    /^\[Script Info\]/i.test(trimmed) ||
    /^\[Events\]/im.test(trimmed) ||
    /^Dialogue:/im.test(trimmed)
  ) {
    return parseAss(trimmed);
  }
  return parseSrt(trimmed);
}

/**
 * Returns all cues active at `positionMs` (`startMs <= positionMs < endMs`).
 */
export function findActiveCues(
  cues: readonly SubtitleCue[],
  positionMs: number,
): SubtitleCue[] {
  if (cues.length === 0 || !Number.isFinite(positionMs)) return [];
  const active: SubtitleCue[] = [];
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i]!;
    if (cue.startMs > positionMs) {
      break;
    }
    if (positionMs < cue.endMs) {
      active.push(cue);
    }
  }
  return active;
}

export function formatActiveCueText(
  cues: readonly SubtitleCue[],
  positionMs: number,
): string | null {
  const active = findActiveCues(cues, positionMs);
  if (active.length === 0) return null;
  return active.map((c) => c.text).join('\n');
}
