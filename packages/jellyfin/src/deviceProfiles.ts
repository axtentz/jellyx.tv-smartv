import type {
  CodecProfileDto,
  ContainerProfileDto,
  DeviceCapabilities,
  DeviceProfileDto,
  DirectPlayProfileDto,
  PlatformId,
  ProfileConditionDto,
  SubtitleProfileDto,
  TranscodingProfileDto,
} from "./types";

const DEFAULT_MAX_STREAMING_BITRATE = 120_000_000;
const DOVI_RANGE_TYPES = [
  "DOVI",
  "DOVIWithHDR10",
  "DOVIWithHLG",
  "DOVIWithSDR",
  "DOVIWithHDR10Plus",
];

function buildExternalSubtitleProfiles(): SubtitleProfileDto[] {
  return [
    { Format: "srt", Method: "External" },
    { Format: "vtt", Method: "External" },
    { Format: "ass", Method: "External" },
    { Format: "ssa", Method: "External" },
  ];
}

function buildAudioDirectPlayProfile(): DirectPlayProfileDto {
  return {
    Container: "mp3,aac,flac,ogg,wav,opus,m4a",
    Type: "Audio",
  };
}

function buildVideoCodecList(caps: DeviceCapabilities, includeAv1ByDefault: boolean): string {
  const codecs = ["h264", "hevc"];
  const allowAv1 = caps.supportsAv1 ?? includeAv1ByDefault;
  if (allowAv1) {
    codecs.push("av1");
  }
  return codecs.join(",");
}

function buildAudioCodecList(
  caps: DeviceCapabilities,
  options: { includeAc3?: boolean; includeEac3?: boolean } = {}
): string {
  // TrueHD is intentionally excluded on Smart TV & Browser targets so Jellyfin
  // performs audio-only DirectStream instead of silent/broken audio output.
  const codecs = ["aac", "mp3", "flac", "opus", "vorbis"];
  if (options.includeAc3 ?? true) {
    codecs.push("ac3");
  }
  if (options.includeEac3 ?? true) {
    codecs.push("eac3");
  }
  if (caps.supportsDts === true) {
    codecs.push("dts", "dca");
  }
  return codecs.join(",");
}

function buildDoviExclusionConditions(): ProfileConditionDto[] {
  return DOVI_RANGE_TYPES.map((rangeType) => ({
    Condition: "NotEquals",
    Property: "VideoRangeType",
    Value: rangeType,
    IsRequired: false,
  }));
}

function buildHlsTranscodingProfile(
  container: "ts" | "mp4",
  videoCodec: string,
  audioCodec: string
): TranscodingProfileDto {
  return {
    Container: container,
    Type: "Video",
    VideoCodec: videoCodec,
    AudioCodec: audioCodec,
    Protocol: "hls",
    EstimateContentLength: false,
    EnableMpegtsM2TsMode: false,
    TranscodeSeekInfo: "Auto",
    CopyTimestamps: true,
    Context: "Streaming",
    EnableSubtitlesInManifest: false,
    MinSegments: 1,
    SegmentLength: 3,
    BreakOnNonKeyFrames: true,
    AllowVideoStreamCopy: true,
    AllowAudioStreamCopy: true,
    Conditions: [],
  };
}

/**
 * Builds a Jellyfin DeviceProfile for Samsung Tizen (AVPlay).
 * - DirectPlay MKV/MP4/TS with H.264, HEVC, and AV1.
 * - Never allows TrueHD; DTS disabled unless explicitly supported in caps.
 * - HLS/TS transcoding profile with AllowVideoStreamCopy=true for audio-only DirectStream.
 * - External subtitles only (srt/vtt/ass/ssa), never burn-in Encode.
 */
export function buildTizenDeviceProfile(caps: DeviceCapabilities = {}): DeviceProfileDto {
  const maxBitrate = caps.maxStreamingBitrate ?? DEFAULT_MAX_STREAMING_BITRATE;
  const videoCodecs = buildVideoCodecList(caps, true);
  const audioCodecs = buildAudioCodecList(caps, {
    includeAc3: caps.supportsAc3 ?? true,
    includeEac3: caps.supportsEac3 ?? true,
  });

  const codecProfiles: CodecProfileDto[] = [];
  if (!caps.supportsDolbyVision) {
    codecProfiles.push({
      Type: "Video",
      Codec: "hevc",
      Conditions: [
        {
          Condition: "NotEquals",
          Property: "VideoRangeType",
          Value: "DOVI",
          IsRequired: false,
        },
      ],
    });
  }

  return {
    Name: "Jellyx SmartTV (Tizen)",
    MaxStreamingBitrate: maxBitrate,
    MaxStaticBitrate: maxBitrate,
    MusicStreamingTranscodingBitrate: 320_000,
    DirectPlayProfiles: [
      {
        Container: "mkv,mp4,m4v,ts,m2ts,mpegts",
        Type: "Video",
        VideoCodec: videoCodecs,
        AudioCodec: audioCodecs,
      },
      buildAudioDirectPlayProfile(),
    ],
    TranscodingProfiles: [
      buildHlsTranscodingProfile("ts", "h264,hevc", "aac,ac3,eac3,mp3"),
    ],
    ContainerProfiles: [],
    CodecProfiles: codecProfiles,
    SubtitleProfiles: buildExternalSubtitleProfiles(),
  };
}

/**
 * Builds a Jellyfin DeviceProfile for LG webOS (5-23).
 * - DirectPlay MP4/TS (including Dolby Vision when supported) and MKV SDR/HDR10.
 * - Dolby Vision inside MKV is blocked from DirectPlay via ContainerProfiles so
 *   Jellyfin remuxes to MP4/HLS with AllowVideoStreamCopy=true (prevents green/purple
 *   tint or fallback to HDR10 on webOS native player).
 * - TrueHD and unsupported DTS trigger audio-only DirectStream.
 * - External subtitles only (srt/vtt/ass/ssa), never burn-in Encode.
 */
export function buildWebOsDeviceProfile(caps: DeviceCapabilities = {}): DeviceProfileDto {
  const maxBitrate = caps.maxStreamingBitrate ?? DEFAULT_MAX_STREAMING_BITRATE;
  const videoCodecs = buildVideoCodecList(caps, false);
  const audioCodecs = buildAudioCodecList(caps, {
    includeAc3: caps.supportsAc3 ?? true,
    includeEac3: caps.supportsEac3 ?? true,
  });

  const containerProfiles: ContainerProfileDto[] = [
    {
      Type: "Video",
      Container: "mkv",
      Conditions: buildDoviExclusionConditions(),
    },
  ];

  const codecProfiles: CodecProfileDto[] = [];
  if (!caps.supportsDolbyVision) {
    codecProfiles.push({
      Type: "Video",
      Codec: "hevc",
      Conditions: [
        {
          Condition: "NotEquals",
          Property: "VideoRangeType",
          Value: "DOVI",
          IsRequired: false,
        },
      ],
    });
  }

  return {
    Name: "Jellyx SmartTV (webOS)",
    MaxStreamingBitrate: maxBitrate,
    MaxStaticBitrate: maxBitrate,
    MusicStreamingTranscodingBitrate: 320_000,
    DirectPlayProfiles: [
      {
        Container: "mp4,m4v,ts,m2ts,mpegts,mov",
        Type: "Video",
        VideoCodec: videoCodecs,
        AudioCodec: audioCodecs,
      },
      {
        Container: "mkv,webm",
        Type: "Video",
        VideoCodec: videoCodecs,
        AudioCodec: audioCodecs,
      },
      buildAudioDirectPlayProfile(),
    ],
    TranscodingProfiles: [
      buildHlsTranscodingProfile("mp4", "hevc,h264", "aac,ac3,eac3,mp3"),
      buildHlsTranscodingProfile("ts", "h264,hevc", "aac,ac3,eac3,mp3"),
    ],
    ContainerProfiles: containerProfiles,
    CodecProfiles: codecProfiles,
    SubtitleProfiles: buildExternalSubtitleProfiles(),
  };
}

/**
 * Builds a Jellyfin DeviceProfile for Hisense VIDAA.
 * - DirectPlay MP4/MKV/TS/WebM with H.264/HEVC (+AV1 if supported).
 * - External subtitles only (srt/vtt/ass/ssa), never burn-in Encode.
 */
export function buildVidaaDeviceProfile(caps: DeviceCapabilities = {}): DeviceProfileDto {
  const maxBitrate = caps.maxStreamingBitrate ?? DEFAULT_MAX_STREAMING_BITRATE;
  const videoCodecs = buildVideoCodecList(caps, false);
  const audioCodecs = buildAudioCodecList(caps, {
    includeAc3: caps.supportsAc3 ?? true,
    includeEac3: caps.supportsEac3 ?? true,
  });

  return {
    Name: "Jellyx SmartTV (VIDAA)",
    MaxStreamingBitrate: maxBitrate,
    MaxStaticBitrate: maxBitrate,
    MusicStreamingTranscodingBitrate: 320_000,
    DirectPlayProfiles: [
      {
        Container: "mp4,m4v,mkv,ts,m2ts,mpegts,webm",
        Type: "Video",
        VideoCodec: videoCodecs,
        AudioCodec: audioCodecs,
      },
      buildAudioDirectPlayProfile(),
    ],
    TranscodingProfiles: [
      buildHlsTranscodingProfile("mp4", "h264,hevc", "aac,ac3,eac3,mp3"),
      buildHlsTranscodingProfile("ts", "h264,hevc", "aac,ac3,eac3,mp3"),
    ],
    ContainerProfiles: [],
    CodecProfiles: [],
    SubtitleProfiles: buildExternalSubtitleProfiles(),
  };
}

/**
 * Builds a Jellyfin DeviceProfile for Browser / Chromium development shells.
 * - DirectPlay MP4/WebM/MKV with safe codecs and HLS audio-only DirectStream fallback.
 * - External subtitles only (srt/vtt/ass/ssa), never burn-in Encode.
 */
export function buildBrowserDeviceProfile(caps: DeviceCapabilities = {}): DeviceProfileDto {
  const maxBitrate = caps.maxStreamingBitrate ?? DEFAULT_MAX_STREAMING_BITRATE;
  const videoCodecsList = ["h264"];
  if (caps.supports4kHevcHw || caps.supportsHdr10) {
    videoCodecsList.push("hevc");
  }
  if (caps.supportsAv1) {
    videoCodecsList.push("av1");
  }
  const videoCodecs = videoCodecsList.join(",");
  const audioCodecs = buildAudioCodecList(caps, {
    includeAc3: caps.supportsAc3 === true,
    includeEac3: caps.supportsEac3 === true,
  });

  return {
    Name: "Jellyx SmartTV (Browser)",
    MaxStreamingBitrate: maxBitrate,
    MaxStaticBitrate: maxBitrate,
    MusicStreamingTranscodingBitrate: 320_000,
    DirectPlayProfiles: [
      {
        Container: "mp4,m4v,webm,mkv",
        Type: "Video",
        VideoCodec: videoCodecs,
        AudioCodec: audioCodecs,
      },
      buildAudioDirectPlayProfile(),
    ],
    TranscodingProfiles: [
      buildHlsTranscodingProfile("ts", "h264,hevc", "aac,mp3"),
      buildHlsTranscodingProfile("mp4", "h264,hevc", "aac,mp3"),
    ],
    ContainerProfiles: [],
    CodecProfiles: [],
    SubtitleProfiles: buildExternalSubtitleProfiles(),
  };
}

/**
 * Factory selecting the platform-specific Jellyfin DeviceProfile.
 */
export function buildPlatformDeviceProfile(
  platformId: PlatformId,
  caps: DeviceCapabilities = {}
): DeviceProfileDto {
  switch (platformId) {
    case "tizen":
      return buildTizenDeviceProfile(caps);
    case "webos":
      return buildWebOsDeviceProfile(caps);
    case "vidaa":
      return buildVidaaDeviceProfile(caps);
    case "browser":
      return buildBrowserDeviceProfile(caps);
  }
}
