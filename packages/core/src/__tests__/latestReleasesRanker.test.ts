import { describe, expect, it } from 'vitest';
import latestReleasesFixture from '../../../../spec/fixtures/latest-releases.json';
import { rankMovies, rankSeries, type ReleaseCandidate } from '../index';

describe('LatestReleasesRanker (golden fixture)', () => {
  for (const testCase of latestReleasesFixture.movieCases) {
    it(testCase.name, () => {
      const candidates: Array<ReleaseCandidate<string>> = testCase.candidates.map(
        (c) => ({
          id: c.id,
          item: c.name,
          premiereDate: c.premiereDate,
          productionYear: c.productionYear,
          communityRating: c.communityRating,
          name: c.name,
        }),
      );
      const ranked = rankMovies(candidates, { now: latestReleasesFixture.now });
      expect(ranked).toEqual(testCase.expectedOrder);
    });
  }

  for (const testCase of latestReleasesFixture.seriesCases) {
    it(testCase.name, () => {
      const candidates: Array<ReleaseCandidate<string>> =
        testCase.seriesCandidates.map((c) => ({
          id: c.id,
          item: c.name,
          premiereDate: c.premiereDate,
          productionYear: c.productionYear,
          communityRating: c.communityRating,
          name: c.name,
        }));
      const ranked = rankSeries(
        candidates,
        testCase.latestEpisodeDateBySeriesId,
        { now: latestReleasesFixture.now },
      );
      expect(ranked).toEqual(testCase.expectedOrder);
    });
  }

  it('breaks ties by productionYear, communityRating, then name', () => {
    const candidates: Array<ReleaseCandidate<string>> = [
      {
        id: '1',
        item: 'Zebra',
        premiereDate: '2026-06-01T00:00:00',
        productionYear: 2026,
        communityRating: 7.5,
        name: 'Zebra',
      },
      {
        id: '2',
        item: 'Alpha',
        premiereDate: '2026-06-01T00:00:00',
        productionYear: 2026,
        communityRating: 7.5,
        name: 'Alpha',
      },
      {
        id: '3',
        item: 'HigherRated',
        premiereDate: '2026-06-01T00:00:00',
        productionYear: 2026,
        communityRating: 8.9,
        name: 'HigherRated',
      },
    ];
    expect(rankMovies(candidates, { now: '2026-06-15T12:00:00' })).toEqual([
      'HigherRated',
      'Alpha',
      'Zebra',
    ]);
  });
});
