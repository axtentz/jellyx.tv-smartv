import { describe, expect, it, vi } from 'vitest';
import segmentResolverFixture from '../../../../spec/fixtures/segment-resolver.json';
import {
  extractSegmentsFromChapters,
  parseIntroSkipperJson,
  resolveSegments,
  type JellyxChapter,
} from '../index';

describe('SegmentResolver (golden fixture + 4-tier cascade)', () => {
  for (const testCase of segmentResolverFixture.officialMediaSegmentsCases) {
    it(testCase.name, async () => {
      const segments = await resolveSegments('item-official', {
        getCachedSegments: async () => [],
        getOfficialSegments: async () => testCase.officialDtos,
      });
      expect(segments).toEqual(testCase.expected);
    });
  }

  for (const testCase of segmentResolverFixture.introSkipperJsonCases) {
    it(testCase.name, async () => {
      const parsedFromObject = parseIntroSkipperJson(testCase.rawJson);
      expect(parsedFromObject).toEqual(testCase.expected);

      const parsedFromString = parseIntroSkipperJson(
        JSON.stringify(testCase.rawJson),
      );
      expect(parsedFromString).toEqual(testCase.expected);

      const viaCascade = await resolveSegments('item-skipper', {
        getCachedSegments: async () => [],
        getOfficialSegments: async () => [],
        getIntroSkipperSegments: async () => JSON.stringify(testCase.rawJson),
      });
      expect(viaCascade).toEqual(testCase.expected);
    });
  }

  for (const testCase of segmentResolverFixture.chapterFallbackCases) {
    it(testCase.name, async () => {
      const chapters = testCase.chapters as JellyxChapter[];
      const extracted = extractSegmentsFromChapters(
        chapters,
        testCase.durationMs,
      );
      expect(extracted).toEqual(testCase.expected);

      const viaCascade = await resolveSegments('item-chapters', {
        getCachedSegments: async () => [],
        getOfficialSegments: async () => [],
        getIntroSkipperSegments: async () => null,
        chapters,
        durationMs: testCase.durationMs,
      });
      expect(viaCascade).toEqual(testCase.expected);
    });
  }

  it('short-circuits on tier-1 cache and falls back cleanly on provider errors', async () => {
    const officialSpy = vi.fn(async () => []);
    const cached = [{ type: 'INTRO' as const, startMs: 1000, endMs: 30000 }];

    const fromCache = await resolveSegments('item-cached', {
      getCachedSegments: async () => cached,
      getOfficialSegments: officialSpy,
    });
    expect(fromCache).toEqual(cached);
    expect(officialSpy).not.toHaveBeenCalled();

    const fromBrokenApis = await resolveSegments('item-broken', {
      getCachedSegments: async () => {
        throw new Error('DB read failure');
      },
      getOfficialSegments: async () => {
        throw new Error('500');
      },
      getIntroSkipperSegments: async () => {
        throw new Error('timeout');
      },
      getItemChaptersAndDuration: async () => ({
        chapters: [
          { startPositionMs: 10_000, name: 'Prólogo' },
          { startPositionMs: 40_000, name: 'Acto 1' },
          { startPositionMs: 1_200_000, name: 'Créditos' },
        ],
        durationMs: null,
      }),
    });
    expect(fromBrokenApis).toEqual([
      { type: 'INTRO', startMs: 10_000, endMs: 40_000 },
      { type: 'OUTRO', startMs: 1_200_000, endMs: 1_320_000 },
    ]);
  });

  it('ignores intro chapters outside 15s..180s bounds', () => {
    const chapters: JellyxChapter[] = [
      { startPositionMs: 0, name: 'Intro' },
      { startPositionMs: 10_000, name: 'Too Short' }, // 10s < 15s
      { startPositionMs: 20_000, name: 'Opening' },
      { startPositionMs: 250_000, name: 'Too Long' }, // 230s > 180s
    ];
    expect(extractSegmentsFromChapters(chapters, 300_000)).toEqual([]);
  });
});
