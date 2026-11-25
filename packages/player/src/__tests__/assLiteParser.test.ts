import { describe, expect, it } from 'vitest';
import {
  findActiveCues,
  formatActiveCueText,
  parseAss,
  parseSrt,
  parseSubtitles,
  parseVtt,
  stripAssOverrideTags,
} from '../subtitles/assLiteParser';

describe('assLiteParser', () => {
  it('parses SRT subtitles and strips basic HTML tags', () => {
    const srt = [
      '1',
      '00:00:01,500 --> 00:00:04,250',
      '<i>Hola</i> &amp; bienvenidos',
      '',
      '2',
      '00:00:05,000 --> 00:00:07,000',
      'Segunda línea',
    ].join('\r\n');

    const cues = parseSrt(srt);
    expect(cues).toEqual([
      { startMs: 1500, endMs: 4250, text: 'Hola & bienvenidos' },
      { startMs: 5000, endMs: 7000, text: 'Segunda línea' },
    ]);
  });

  it('parses WebVTT subtitles ignoring header, NOTE, STYLE, and cue settings', () => {
    const vtt = [
      'WEBVTT',
      '',
      'NOTE Esto es un comentario',
      '',
      'STYLE',
      '::cue { color: white; }',
      '',
      '00:10.500 --> 00:13.000 align:start position:10%',
      '<v Speaker>Buenos días</v>',
      '',
      '01:02:03.100 --> 01:02:05.200',
      '<c.yellow>Segunda</c> línea',
    ].join('\n');

    const cues = parseVtt(vtt);
    expect(cues).toEqual([
      { startMs: 10500, endMs: 13000, text: 'Buenos días' },
      { startMs: 3723100, endMs: 3725200, text: 'Segunda línea' },
    ]);
  });

  it('parses ASS/SSA stripping override tags, animations, and vector drawings while preserving dialogue commas', () => {
    const ass = [
      '[Script Info]',
      'Title: Anime Episode 1',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:02.50,0:00:05.75,Default,,0,0,0,,{\\an8\\pos(960,80)\\fad(150,150)\\t(0,500,\\fscx120)}Hola, mundo\\NSegunda línea',
      'Dialogue: 0,0:00:06.00,0:00:08.00,Signs,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}',
      'Dialogue: 0,0:00:09.10,0:00:11.20,Default,,0,0,0,,{\\c&H00FFFF&}Texto\\hlimpio',
    ].join('\n');

    const cues = parseAss(ass);
    expect(cues).toEqual([
      { startMs: 2500, endMs: 5750, text: 'Hola, mundo\nSegunda línea' },
      { startMs: 9100, endMs: 11200, text: 'Texto limpio' },
    ]);
    expect(stripAssOverrideTags('{\\p1}m 0 0 l 50 50{\\p0}')).toBeNull();
  });

  it('auto-detects format in parseSubtitles and resolves active cues by timestamp', () => {
    const cues = parseSubtitles(
      'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Uno\nDialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,Dos',
    );
    expect(findActiveCues(cues, 2500)).toHaveLength(2);
    expect(formatActiveCueText(cues, 2500)).toBe('Uno\nDos');
    expect(formatActiveCueText(cues, 4000)).toBeNull();
  });
});
