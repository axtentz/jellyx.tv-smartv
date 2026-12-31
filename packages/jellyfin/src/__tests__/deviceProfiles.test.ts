import { describe, expect, it } from "vitest";
import {
  buildBrowserDeviceProfile,
  buildPlatformDeviceProfile,
  buildTizenDeviceProfile,
  buildVidaaDeviceProfile,
  buildWebOsDeviceProfile,
} from "../deviceProfiles";
import type { DeviceProfileDto } from "../types";

function assertNoBurnInSubtitles(profile: DeviceProfileDto): void {
  const formats = profile.SubtitleProfiles.map((s) => s.Format);
  expect(formats).toEqual(expect.arrayContaining(["srt", "vtt", "ass", "ssa"]));
  for (const sub of profile.SubtitleProfiles) {
    expect(sub.Method).toBe("External");
    expect(sub.Method).not.toBe("Encode");
  }
}

describe("deviceProfiles", () => {
  it("buildTizenDeviceProfile supports MKV/MP4/TS + H.264/HEVC/AV1, excludes TrueHD, gates DTS, and uses HLS/TS audio DirectStream", () => {
    const defaultProfile = buildTizenDeviceProfile();
    const videoDirectPlay = defaultProfile.DirectPlayProfiles.find((p) => p.Type === "Video");
    expect(videoDirectPlay).toBeDefined();
    expect(videoDirectPlay?.Container).toContain("mkv");
    expect(videoDirectPlay?.Container).toContain("mp4");
    expect(videoDirectPlay?.Container).toContain("ts");
    expect(videoDirectPlay?.VideoCodec).toContain("h264");
    expect(videoDirectPlay?.VideoCodec).toContain("hevc");
    expect(videoDirectPlay?.VideoCodec).toContain("av1");
    expect(videoDirectPlay?.AudioCodec).not.toContain("truehd");
    expect(videoDirectPlay?.AudioCodec).not.toContain("dts");

    const dtsProfile = buildTizenDeviceProfile({ supportsDts: true });
    const dtsVideo = dtsProfile.DirectPlayProfiles.find((p) => p.Type === "Video");
    expect(dtsVideo?.AudioCodec).toContain("dts");
    expect(dtsVideo?.AudioCodec).not.toContain("truehd");

    const hlsTs = defaultProfile.TranscodingProfiles[0];
    expect(hlsTs?.Protocol).toBe("hls");
    expect(hlsTs?.Container).toBe("ts");
    expect(hlsTs?.AllowVideoStreamCopy).toBe(true);

    assertNoBurnInSubtitles(defaultProfile);
  });

  it("buildWebOsDeviceProfile enforces MKV Dolby Vision -> MP4/HLS remux with AllowVideoStreamCopy and allows MKV SDR/HDR10", () => {
    const profile = buildWebOsDeviceProfile({
      supportsDolbyVision: true,
      supportsHdr10: true,
      supportsDts: false,
    });

    const mp4TsDirect = profile.DirectPlayProfiles.find(
      (p) => p.Type === "Video" && p.Container.includes("mp4")
    );
    const mkvDirect = profile.DirectPlayProfiles.find(
      (p) => p.Type === "Video" && p.Container.includes("mkv")
    );
    expect(mp4TsDirect).toBeDefined();
    expect(mp4TsDirect?.Container).toContain("ts");
    expect(mkvDirect).toBeDefined();
    expect(mkvDirect?.AudioCodec).not.toContain("truehd");
    expect(mkvDirect?.AudioCodec).not.toContain("dts");

    const mkvContainerRule = profile.ContainerProfiles.find((c) => c.Container === "mkv");
    expect(mkvContainerRule).toBeDefined();
    expect(mkvContainerRule?.Type).toBe("Video");
    expect(mkvContainerRule?.Conditions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          Condition: "NotEquals",
          Property: "VideoRangeType",
          Value: "DOVI",
        }),
        expect.objectContaining({
          Condition: "NotEquals",
          Property: "VideoRangeType",
          Value: "DOVIWithHDR10",
        }),
      ])
    );

    const primaryTranscode = profile.TranscodingProfiles[0];
    expect(primaryTranscode?.Protocol).toBe("hls");
    expect(primaryTranscode?.Container).toBe("mp4");
    expect(primaryTranscode?.AllowVideoStreamCopy).toBe(true);

    assertNoBurnInSubtitles(profile);
  });

  it("buildVidaaDeviceProfile and buildBrowserDeviceProfile build valid profiles without subtitle burn-in", () => {
    const vidaa = buildVidaaDeviceProfile({ supportsAv1: true });
    expect(vidaa.DirectPlayProfiles[0]?.VideoCodec).toContain("av1");
    expect(vidaa.TranscodingProfiles[0]?.AllowVideoStreamCopy).toBe(true);
    assertNoBurnInSubtitles(vidaa);

    const browser = buildBrowserDeviceProfile({ supports4kHevcHw: true, supportsAc3: false });
    expect(browser.DirectPlayProfiles[0]?.Container).toBe("mp4,m4v,webm");
    expect(browser.DirectPlayProfiles[0]?.Container).not.toContain("mkv");
    expect(browser.DirectPlayProfiles[0]?.VideoCodec).toBe("h264");
    expect(browser.DirectPlayProfiles[0]?.VideoCodec).not.toContain("hevc");
    expect(browser.DirectPlayProfiles[0]?.AudioCodec).not.toContain("ac3");
    expect(browser.TranscodingProfiles[0]?.Container).toBe("ts");
    expect(browser.TranscodingProfiles[0]?.VideoCodec).toBe("h264");
    expect(browser.TranscodingProfiles[0]?.AudioCodec).toBe("aac,mp3");
    expect(browser.TranscodingProfiles[1]?.Container).toBe("mp4");
    expect(browser.TranscodingProfiles[1]?.VideoCodec).toBe("h264");
    expect(browser.TranscodingProfiles[0]?.AllowVideoStreamCopy).toBe(true);
    assertNoBurnInSubtitles(browser);

    const browserAv1 = buildBrowserDeviceProfile({ supportsAv1: true });
    expect(browserAv1.DirectPlayProfiles[0]?.VideoCodec).toBe("h264,av1");
  });

  it("buildPlatformDeviceProfile dispatches to the matching platform builder", () => {
    expect(buildPlatformDeviceProfile("tizen", {}).Name).toContain("Tizen");
    expect(buildPlatformDeviceProfile("webos", {}).Name).toContain("webOS");
    expect(buildPlatformDeviceProfile("vidaa", {}).Name).toContain("VIDAA");
    expect(buildPlatformDeviceProfile("browser", {}).Name).toContain("Browser");
  });
});
