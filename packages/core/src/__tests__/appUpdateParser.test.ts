import { describe, expect, it } from 'vitest';
import appUpdateFixture from '../../../../spec/fixtures/app-update.json';
import {
  compareSemver,
  extractSha256FromText,
  isUpdateNewer,
  parseGitHubReleaseJson,
  parseGitHubReleaseListJson,
  parseUpdateManifestJson,
  selectAssetForPlatform,
  selectSha256Asset,
  type ReleaseAsset,
} from '../index';

describe('AppUpdateParser (golden fixture + Smart TV packages)', () => {
  for (const testCase of appUpdateFixture.semverCases) {
    it(`compareSemver(${testCase.remote}, ${testCase.current}) == ${testCase.expectedSign}`, () => {
      expect(compareSemver(testCase.remote, testCase.current)).toBe(
        testCase.expectedSign,
      );
    });
  }

  for (const testCase of appUpdateFixture.isUpdateNewerCases) {
    it(`isUpdateNewer(${testCase.remoteCode}, ${testCase.remoteName}) == ${String(testCase.expected)}`, () => {
      expect(
        isUpdateNewer(
          testCase.remoteCode,
          testCase.remoteName,
          testCase.currentCode,
          testCase.currentName,
        ),
      ).toBe(testCase.expected);
    });
  }

  for (const testCase of appUpdateFixture.assetSelectionCases) {
    it(testCase.name, () => {
      const tvAsset = selectAssetForPlatform(testCase.assets, 'tv');
      expect(tvAsset?.downloadUrl).toBe(testCase.expectedTvDownloadUrl);

      const tvSha = tvAsset
        ? selectSha256Asset(testCase.assets, tvAsset.name)
        : null;
      expect(tvSha?.downloadUrl).toBe(testCase.expectedTvSha256Url);

      const mobileAsset = selectAssetForPlatform(testCase.assets, 'mobile');
      expect(mobileAsset?.downloadUrl).toBe(testCase.expectedMobileDownloadUrl);
    });
  }

  for (const testCase of appUpdateFixture.manifestParseCases) {
    it(testCase.name, () => {
      if ('expectedNull' in testCase && testCase.expectedNull) {
        expect(parseUpdateManifestJson(testCase.manifest, 'tv')).toBeNull();
        expect(parseUpdateManifestJson(testCase.manifest, 'tizen')).toBeNull();
      } else if ('expectedPlatforms' in testCase && testCase.expectedPlatforms) {
        const platforms = ['tv', 'mobile', 'tizen', 'webos', 'vidaa'] as const;
        for (const platform of platforms) {
          const parsed = parseUpdateManifestJson(
            JSON.stringify(testCase.manifest),
            platform,
          );
          const expected = testCase.expectedPlatforms[platform];
          expect(parsed?.downloadUrl).toBe(expected.url);
          expect(parsed?.mandatory).toBe(expected.mandatory);
        }
      }
    });
  }

  it(appUpdateFixture.githubReleaseListCase.name, () => {
    const tvRelease = parseGitHubReleaseListJson(
      appUpdateFixture.githubReleaseListCase.releases,
      'tv',
    );
    expect(tvRelease).not.toBeNull();
    expect(tvRelease!.info.versionName).toBe(
      appUpdateFixture.githubReleaseListCase.expected.versionName,
    );
    expect(tvRelease!.info.releaseNotes).toBe(
      appUpdateFixture.githubReleaseListCase.expected.releaseNotes,
    );
    expect(tvRelease!.info.downloadUrl).toBe(
      appUpdateFixture.githubReleaseListCase.expected.tvUrl,
    );
    expect(tvRelease!.sha256Url).toBe(
      appUpdateFixture.githubReleaseListCase.expected.tvSha256Url,
    );

    const mobileRelease = parseGitHubReleaseListJson(
      appUpdateFixture.githubReleaseListCase.releases,
      'mobile',
    );
    expect(mobileRelease!.info.downloadUrl).toBe(
      appUpdateFixture.githubReleaseListCase.expected.mobileUrl,
    );
    expect(mobileRelease!.sha256Url).toBe(
      appUpdateFixture.githubReleaseListCase.expected.mobileSha256Url,
    );
  });

  it('selects .wgt for Tizen, .ipk for webOS and bundle for VIDAA', () => {
    const assets: ReleaseAsset[] = [
      { name: 'jellyx-tizen-v0.2.1.wgt', downloadUrl: 'https://gh/jellyx.wgt' },
      { name: 'jellyx-tizen-v0.2.1.wgt.sha256', downloadUrl: 'https://gh/wgt.sha256' },
      { name: 'jellyx-webos-v0.2.1.ipk', downloadUrl: 'https://gh/jellyx.ipk' },
      { name: 'jellyx-vidaa-v0.2.1.zip', downloadUrl: 'https://gh/vidaa.zip' },
    ];

    expect(selectAssetForPlatform(assets, 'tizen')?.downloadUrl).toBe(
      'https://gh/jellyx.wgt',
    );
    expect(selectAssetForPlatform(assets, 'webos')?.downloadUrl).toBe(
      'https://gh/jellyx.ipk',
    );
    expect(selectAssetForPlatform(assets, 'vidaa')?.downloadUrl).toBe(
      'https://gh/vidaa.zip',
    );

    const singleRelease = parseGitHubReleaseJson(
      {
        tag_name: 'v0.2.1',
        body: 'TV release',
        draft: false,
        prerelease: false,
        assets: assets.map((a) => ({
          name: a.name,
          browser_download_url: a.downloadUrl,
        })),
      },
      'tizen',
    );
    expect(singleRelease?.info.downloadUrl).toBe('https://gh/jellyx.wgt');
    expect(singleRelease?.sha256Url).toBe('https://gh/wgt.sha256');
  });

  it('extractSha256FromText matches line for asset name and normalizes to lowercase', () => {
    const digestA = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const digestB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const text = `${digestA}  jellyx-tizen.wgt\n${digestB}  jellyx-webos.ipk`;

    expect(extractSha256FromText(text, 'jellyx-webos.ipk')).toBe(digestB);
    expect(extractSha256FromText(text)).toBe(digestA.toLowerCase());
    expect(extractSha256FromText('invalid checksum')).toBeNull();
  });
});
