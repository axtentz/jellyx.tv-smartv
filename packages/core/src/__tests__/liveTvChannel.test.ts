import { describe, expect, it } from 'vitest';
import liveTvFixture from '../../../../spec/fixtures/live-tv-channels.json';
import {
  cleanChannelTitle,
  computeProgramProgress,
  groupChannels,
  inferChannelGroup,
  mapBaseItemToChannel,
  mapProgramDto,
  resolveChannelPrograms,
  sortLiveTvChannels,
} from '../index';

describe('LiveTvChannel (golden fixture + grouping + EPG progress)', () => {
  for (const testCase of liveTvFixture.channelMappingCases) {
    it(testCase.name, () => {
      const channel = mapBaseItemToChannel(testCase.dto);
      expect(channel.id).toBe(testCase.dto.id);
      expect(channel.channelNumber).toBe(testCase.expected.channelNumber);
      if ('name' in testCase.expected && testCase.expected.name !== undefined) {
        expect(channel.name).toBe(testCase.expected.name);
      }
      if (
        'currentProgramName' in testCase.expected &&
        testCase.expected.currentProgramName !== undefined
      ) {
        expect(channel.currentProgram?.name).toBe(
          testCase.expected.currentProgramName,
        );
      }
      if ('canPlay' in testCase.expected && testCase.expected.canPlay !== undefined) {
        expect(channel.canPlay).toBe(testCase.expected.canPlay);
      }
      if (
        'canDownload' in testCase.expected &&
        testCase.expected.canDownload !== undefined
      ) {
        expect(channel.canDownload).toBe(testCase.expected.canDownload);
      }
    });
  }

  for (const testCase of liveTvFixture.channelSortingCases) {
    it(testCase.name, () => {
      const mapped = testCase.channels.map((ch) =>
        mapBaseItemToChannel({
          id: ch.id,
          name: ch.name,
          channelNumber: ch.channelNumber,
          isFavorite: ch.isFavorite,
        }),
      );
      const sorted = sortLiveTvChannels(mapped);
      expect(sorted.map((c) => c.id)).toEqual(testCase.expectedOrder);
    });
  }

  for (const testCase of liveTvFixture.epgResolutionCases) {
    it(testCase.name, () => {
      const programs = testCase.programs.map(mapProgramDto);
      const { currentProgram, nextProgram } = resolveChannelPrograms(
        null,
        programs,
        testCase.now,
      );
      expect(currentProgram?.name).toBe(testCase.expected.currentProgramName);
      expect(nextProgram?.name).toBe(testCase.expected.nextProgramName);
    });
  }

  it('cleanChannelTitle removes IPTV tags and collapses spaces', () => {
    expect(cleanChannelTitle('  ESPN 2 [1080p] [Geo-blocked] (720p)  ')).toBe(
      'ESPN 2',
    );
    expect(cleanChannelTitle('   ')).toBe('Canal TV');
  });

  it('inferChannelGroup covers all 9 canonical categories + explicit tag override', () => {
    expect(inferChannelGroup('ESPN HD')).toBe('⚽ Deportes');
    expect(inferChannelGroup('Ecuavisa')).toBe('🇪🇨 Ecuador');
    expect(inferChannelGroup('Antena 3')).toBe('🇪🇸 España');
    expect(inferChannelGroup('HBO Family')).toBe('🎬 Cine y Series');
    expect(inferChannelGroup('CNN en Español')).toBe('📰 Noticias');
    expect(inferChannelGroup('Cartoon Network')).toBe('👶 Infantil y Anime');
    expect(inferChannelGroup('National Geographic')).toBe('🌍 Cultura y Docs');
    expect(inferChannelGroup('MTV Hits')).toBe('🎵 Música');
    expect(inferChannelGroup('Caracol TV')).toBe('🌎 Latam y Variedades');
    expect(inferChannelGroup('Canal Random 99')).toBe('📡 General');
    expect(inferChannelGroup('ESPN HD', ['Premium VIP'])).toBe('Premium VIP');
  });

  it('computeProgramProgress computes bounded [0, 1] ratio', () => {
    expect(
      computeProgramProgress(
        '2026-11-13T20:00:00Z',
        '2026-11-13T21:00:00Z',
        '2026-11-13T20:15:00Z',
      ),
    ).toBeCloseTo(0.25, 5);
    expect(
      computeProgramProgress(
        '2026-11-13T20:00:00Z',
        '2026-11-13T21:00:00Z',
        '2026-11-13T22:00:00Z',
      ),
    ).toBe(1);
    expect(
      computeProgramProgress(
        '2026-11-13T20:00:00Z',
        '2026-11-13T20:00:00Z',
        '2026-11-13T20:00:00Z',
      ),
    ).toBeNull();
  });

  it('groupChannels summarizes ALL, FAV and sorted category counts', () => {
    const channels = [
      mapBaseItemToChannel({ id: '1', name: 'ESPN', isFavorite: true }),
      mapBaseItemToChannel({ id: '2', name: 'ESPN 2', isFavorite: false }),
      mapBaseItemToChannel({ id: '3', name: 'Ecuavisa', isFavorite: true }),
    ];
    const grouped = groupChannels(channels);
    expect(grouped.categories[0]).toEqual({
      id: 'ALL',
      label: '📡 Todos',
      count: 3,
    });
    expect(grouped.categories[1]).toEqual({
      id: 'FAV',
      label: '⭐ Favoritos',
      count: 2,
    });
    expect(grouped.categories[2]).toEqual({
      id: '⚽ Deportes',
      label: '⚽ Deportes',
      count: 2,
    });
    expect(grouped.groups['🇪🇨 Ecuador']).toHaveLength(1);
  });
});
