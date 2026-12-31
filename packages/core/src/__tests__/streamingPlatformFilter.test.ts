import { describe, expect, it } from 'vitest';
import streamingFixture from '../../../../spec/fixtures/streaming-platforms.json';
import {
  StreamingPlatformCatalog,
  aggregatePlatformItems,
  matchContainerIds,
  matchTagNames,
  matchesContainerName,
} from '../index';

describe('StreamingPlatformFilter (golden fixture)', () => {
  for (const testCase of streamingFixture.studioMatchCases) {
    it(`studioMatchCases: ${testCase.platformId}`, () => {
      const spec = StreamingPlatformCatalog.findById(testCase.platformId);
      expect(spec).not.toBeNull();

      for (const studio of testCase.matchingStudios) {
        expect(StreamingPlatformCatalog.matchesStudioName(spec!, studio)).toBe(
          true,
        );
      }
      for (const studio of testCase.nonMatchingStudios) {
        expect(StreamingPlatformCatalog.matchesStudioName(spec!, studio)).toBe(
          false,
        );
      }
    });
  }

  it('matchStudioIdsCase deduplicates matched studio IDs', () => {
    const { platformId, serverStudios, expectedIds } =
      streamingFixture.matchStudioIdsCase;
    const spec = StreamingPlatformCatalog.findById(platformId);
    expect(spec).not.toBeNull();
    expect(StreamingPlatformCatalog.matchStudioIds(spec!, serverStudios)).toEqual(
      expectedIds,
    );
  });

  for (const testCase of streamingFixture.findByQueryCases) {
    it(`findByQuery("${testCase.query}") -> ${String(testCase.expectedPlatformId)}`, () => {
      const spec = StreamingPlatformCatalog.findByQuery(testCase.query);
      expect(spec ? spec.id : null).toBe(testCase.expectedPlatformId);
    });
  }

  for (const testCase of streamingFixture.findByIdCases) {
    it(`findById("${testCase.id}") -> ${testCase.expectedPlatformId}`, () => {
      const spec = StreamingPlatformCatalog.findById(testCase.id);
      expect(spec?.id).toBe(testCase.expectedPlatformId);
    });
  }
});

describe('StreamingPlatformFilter (4-source aggregation & tokenized matching)', () => {
  it('matchTagNames matches platform tags and rejects ambiguous false positives', () => {
    const netflix = StreamingPlatformCatalog.findById('netflix')!;
    expect(
      matchTagNames(netflix, [
        'Netflix',
        'Netflix Original',
        'Streaming: Netflix',
        'Películas Netflix',
        'Netflix',
        'Drama',
      ]),
    ).toEqual([
      'Netflix',
      'Netflix Original',
      'Streaming: Netflix',
      'Películas Netflix',
    ]);

    const prime = StreamingPlatformCatalog.findById('prime')!;
    expect(
      matchTagNames(prime, [
        'Prime Video',
        'Amazon Originals',
        'Amazon',
        'amazon rainforest',
        'prime minister',
      ]),
    ).toEqual(['Prime Video', 'Amazon Originals', 'Amazon']);

    const hbo = StreamingPlatformCatalog.findById('hbo')!;
    expect(
      matchTagNames(hbo, [
        'HBO Max',
        'Max',
        'HBO Originals',
        'maximus',
        'miramax',
        'mad max',
      ]),
    ).toEqual(['HBO Max', 'Max', 'HBO Originals']);

    const apple = StreamingPlatformCatalog.findById('apple')!;
    expect(
      matchTagNames(apple, [
        'Apple TV+',
        'Apple Originals',
        'apple pie',
        'pineapple',
      ]),
    ).toEqual(['Apple TV+', 'Apple Originals']);
  });

  it('matchesContainerName safely matches BoxSets and UserViews', () => {
    const netflix = StreamingPlatformCatalog.findById('netflix')!;
    expect(matchesContainerName(netflix, 'Netflix')).toBe(true);
    expect(matchesContainerName(netflix, 'Netflix Original')).toBe(true);
    expect(matchesContainerName(netflix, 'Streaming: Netflix')).toBe(true);
    expect(matchesContainerName(netflix, 'Películas Netflix')).toBe(true);

    const disney = StreamingPlatformCatalog.findById('disney')!;
    expect(matchesContainerName(disney, 'Disney Plus')).toBe(true);
    expect(matchesContainerName(disney, 'Disney+ Originals')).toBe(true);

    const hbo = StreamingPlatformCatalog.findById('hbo')!;
    expect(matchesContainerName(hbo, 'HBO Max')).toBe(true);
    expect(matchesContainerName(hbo, 'Max')).toBe(true);
    expect(matchesContainerName(hbo, 'maximus')).toBe(false);
    expect(matchesContainerName(hbo, 'miramax')).toBe(false);
    expect(matchesContainerName(hbo, 'Mad Max')).toBe(false);

    const prime = StreamingPlatformCatalog.findById('prime')!;
    expect(matchesContainerName(prime, 'Amazon Originals')).toBe(true);
    expect(matchesContainerName(prime, 'Prime Video')).toBe(true);
    expect(matchesContainerName(prime, 'amazon rainforest')).toBe(false);
    expect(matchesContainerName(prime, 'prime minister')).toBe(false);

    const apple = StreamingPlatformCatalog.findById('apple')!;
    expect(matchesContainerName(apple, 'Apple TV+')).toBe(true);
    expect(matchesContainerName(apple, 'Apple Originals')).toBe(true);
    expect(matchesContainerName(apple, 'pineapple')).toBe(false);
    expect(matchesContainerName(apple, 'apple pie')).toBe(false);

    const paramount = StreamingPlatformCatalog.findById('paramount')!;
    expect(matchesContainerName(paramount, 'Paramount+')).toBe(true);
    expect(matchesContainerName(paramount, '')).toBe(false);
  });

  it('matchContainerIds deduplicates matching BoxSets and UserViews IDs', () => {
    const prime = StreamingPlatformCatalog.findById('prime')!;
    const ids = matchContainerIds(prime, [
      { id: 'box-1', name: 'Amazon Originals' },
      { id: 'box-2', name: 'Prime Minister Documentary' },
      { id: 'view-1', name: 'Prime Video' },
      { id: 'box-1', name: 'Amazon MGM' },
    ]);
    expect(ids).toEqual(['box-1', 'view-1']);
  });

  it('aggregatePlatformItems merges Studios, Tags, BoxSets, and UserViews without duplicates', () => {
    const merged = aggregatePlatformItems({
      studioItems: [
        { Id: 'm2', Name: 'Zodiac' },
        { Id: 'm1', Name: 'Alpha' },
      ],
      tagItems: [
        { Id: 'm1', Name: 'Alpha' },
        { Id: 'm3', Name: 'Beta' },
      ],
      boxSetItems: [{ Id: 'm4', Name: 'Delta' }],
      userViewItems: [
        { Id: 'm3', Name: 'Beta' },
        { Id: 'm5', Name: 'Charlie' },
      ],
      searchTermItems: [{ Id: 'm2', Name: 'Zodiac' }],
    });

    expect(merged.map((item) => item.Id)).toEqual(['m1', 'm3', 'm5', 'm4', 'm2']);
  });
});
