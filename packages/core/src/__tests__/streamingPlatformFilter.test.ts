import { describe, expect, it } from 'vitest';
import streamingFixture from '../../../../spec/fixtures/streaming-platforms.json';
import { StreamingPlatformCatalog } from '../index';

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
