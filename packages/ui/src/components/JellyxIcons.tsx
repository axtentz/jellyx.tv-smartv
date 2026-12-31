import type { Component } from 'solid-js';

export interface IconProps {
  readonly size?: number;
  readonly class?: string;
}

export interface IconHeartProps extends IconProps {
  readonly filled?: boolean;
}

export interface IconVolumeProps extends IconProps {
  readonly muted?: boolean;
}

export interface IconStarProps extends IconProps {
  readonly filled?: boolean;
}

const DEFAULT_ICON_SIZE = 18;

const SvgBase: Component<{
  readonly size?: number;
  readonly class?: string;
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly children: any;
}> = (props) => {
  const s = () => props.size ?? DEFAULT_ICON_SIZE;
  return (
    <svg
      width={s()}
      height={s()}
      viewBox="0 0 24 24"
      fill={props.fill ?? 'none'}
      stroke={props.stroke ?? 'currentColor'}
      stroke-width={props.strokeWidth ?? 2}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={props.class}
      style={{ display: 'inline-block', 'flex-shrink': 0, 'vertical-align': 'middle' }}
    >
      {props.children}
    </svg>
  );
};

/** Ported from jellyx/core/src/main/res/drawable/ic_play.xml */
export const IconPlay: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M5,3l14,9l-14,9l0,-18z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_pause.xml */
export const IconPause: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M6,4h4v16h-4z" />
    <path d="M14,4h4v16h-4z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_skip_back.xml */
export const IconSkipBack: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M19,20l-10,-8l10,-8l0,16z" />
    <path d="M5,19L5,5" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_skip_forward.xml */
export const IconSkipForward: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M5,4l10,8l-10,8l0,-16z" />
    <path d="M19,5L19,19" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_info.xml */
export const IconInfo: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12,16v-4" />
    <path d="M12,8h0.01" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_speaker.xml */
export const IconSpeaker: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
    <circle cx="12" cy="14" r="4" />
    <path d="M12,6L12.01,6" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_closed_caption.xml */
export const IconClosedCaption: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class} fill="currentColor" stroke="none">
    <path d="M19,4L5,4c-1.11,0 -2,0.9 -2,2v12c0,1.1 0.89,2 2,2h14c1.1,0 2,-0.9 2,-2L21,6c0,-1.1 -0.9,-2 -2,-2zM19,18L5,18L5,6h14v12zM7,15h3c0.55,0 1,-0.45 1,-1v-1L9.5,13v0.5h-2v-3h2v0.5L11,11v-1c0,-0.55 -0.45,-1 -1,-1L7,9c-0.55,0 -1,0.45 -1,1v4c0,0.55 0.45,1 1,1zM14,15h3c0.55,0 1,-0.45 1,-1v-1h-1.5v0.5h-2v-3h2v0.5L18,11v-1c0,-0.55 -0.45,-1 -1,-1h-3c-0.55,0 -1,0.45 -1,1v4c0,0.55 0.45,1 1,1z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_gauge.xml */
export const IconGauge: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M12 15l3.5-3.5" />
    <path d="M20.3 18c.4-1 .7-2.2.7-3.4C21 9.8 17 6 12 6s-9 3.8-9 8.6c0 1.2.3 2.4.7 3.4" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_heart.xml & ic_heart_filled.xml */
export const IconHeart: Component<IconHeartProps> = (props) => (
  <SvgBase
    size={props.size}
    class={props.class}
    fill={props.filled ? '#EF4444' : 'none'}
    stroke={props.filled ? '#EF4444' : 'currentColor'}
  >
    <path d="M20.42,4.58a5.4,5.4 0,0 0,-7.65 0l-0.77,0.78 -0.77,-0.78a5.4,5.4 0,0 0,-7.65 0C1.46,6.7 1.33,10.28 4,13l8,8 8,-8c2.67,-2.72 2.54,-6.3 0.42,-8.42z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_library.xml */
export const IconLibrary: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M16,6l4,14" />
    <path d="M12,6v14" />
    <path d="M8,8v12" />
    <path d="M4,4v16" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_tv.xml */
export const IconTv: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <rect x="2" y="7" width="20" height="15" rx="2" ry="2" />
    <path d="M17,2l-5,5l-5,-5" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_rotate_ccw.xml */
export const IconRotateCcw: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M3,2v6h6" />
    <path d="M3,13a9,9 0,1 0,3 -7.7L3,8" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_watch_party.xml */
export const IconWatchParty: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class} fill="currentColor" stroke="none">
    <path d="M16,11c1.66,0 2.99,-1.34 2.99,-3S17.66,5 16,5c-1.66,0 -3,1.34 -3,3s1.34,3 3,3zM8,11c1.66,0 2.99,-1.34 2.99,-3S9.66,5 8,5C6.34,5 5,6.34 5,8s1.34,3 3,3zM8,13c-2.33,0 -7,1.17 -7,3.5V19h14v-2.5c0,-2.33 -4.67,-3.5 -7,-3.5zM16,13c-0.29,0 -0.62,0.02 -0.97,0.05 1.16,0.84 1.97,1.97 1.97,3.45V19h6v-2.5c0,-2.33 -4.67,-3.5 -7,-3.5z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_arrow_left.xml */
export const IconArrowLeft: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M19,12L5,12" />
    <path d="M12,19l-7,-7l7,-7" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_search.xml */
export const IconSearch: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <circle cx="11" cy="11" r="8" />
    <path d="M21,21L16.65,16.65" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_home.xml */
export const IconHome: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M3,9l9,-7 9,7v11a2,2 0,0 1,-2 2H5a2,2 0,0 1,-2 -2z" />
    <path d="M9,22l0,-10l6,0l0,10" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_genres.xml */
export const IconGenres: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class} fill="currentColor" stroke="none">
    <path d="M12,2l-5.5,9h11L12,2zM17.5,17.5m-4.5,0a4.5,4.5 0,1 1,9 0a4.5,4.5 0,1 1,-9 0M3,13.5h8v8H3V13.5z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_settings.xml */
export const IconSettings: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M12.22,2h-0.44a2,2 0,0 0,-2 2v0.18a2,2 0,0 1,-1 1.73l-0.43,0.25a2,2 0,0 1,-2 0l-0.15,-0.08a2,2 0,0 0,-2.73 0.73l-0.22,0.38a2,2 0,0 0,0.73 2.73l0.15,0.1a2,2 0,0 1,1 1.72v0.51a2,2 0,0 1,-1 1.74l-0.15,0.09a2,2 0,0 0,-0.73 2.73l0.22,0.38a2,2 0,0 0,2.73 0.73l0.15,-0.08a2,2 0,0 1,2 0l0.43,0.25a2,2 0,0 1,1 1.73V20a2,2 0,0 0,2 2h0.44a2,2 0,0 0,2 -2v-0.18a2,2 0,0 1,1 -1.73l0.43,-0.25a2,2 0,0 1,2 0l0.15,0.08a2,2 0,0 0,2.73 -0.73l0.22,-0.39a2,2 0,0 0,-0.73 -2.73l-0.15,-0.08a2,2 0,0 1,-1 -1.74v-0.5a2,2 0,0 1,1 -1.74l0.15,-0.09a2,2 0,0 0,0.73 -2.73l-0.22,-0.38a2,2 0,0 0,-2.73 -0.73l-0.15,0.08a2,2 0,0 1,-2 0l-0.43,-0.25a2,2 0,0 1,-1 -1.73V4a2,2 0,0 0,-2 -2z" />
    <circle cx="12" cy="12" r="3" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_user.xml */
export const IconUser: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M20,21v-2a4,4 0,0 0,-4 -4H8a4,4 0,0 0,-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_film.xml */
export const IconFilm: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18" />
    <path d="M7,2L7,22" />
    <path d="M17,2L17,22" />
    <path d="M2,12L22,12" />
    <path d="M2,7L7,7" />
    <path d="M2,17L7,17" />
    <path d="M17,17L22,17" />
    <path d="M17,7L22,7" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_check.xml */
export const IconCheck: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M20,6l-11,11l-5,-5" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_volume.xml & ic_volume_0.xml */
export const IconVolume: Component<IconVolumeProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M11,5l-5,4l-4,0l0,6l4,0l5,4l0,-14z" />
    {props.muted ? (
      <path d="M15,9 L21,15 M21,9 L15,15" />
    ) : (
      <path d="M19.07,4.93a10,10 0,0 1,0 14.14M15.54,8.46a5,5 0,0 1,0 7.07" />
    )}
  </SvgBase>
);

/** Lucide maximize icon (standard 24x24 stroke) */
export const IconMaximize: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M8 3H5a2 2 0 0 0-2 2v3" />
    <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
    <path d="M3 16v3a2 2 0 0 0 2 2h3" />
    <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
  </SvgBase>
);

/** Lucide minimize icon (standard 24x24 stroke) */
export const IconMinimize: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M8 3v3a2 2 0 0 1-2 2H3" />
    <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
    <path d="M3 16h3a2 2 0 0 1 2 2v3" />
    <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_x.xml */
export const IconX: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M18,6 L6,18" />
    <path d="M6,6 L18,18" />
  </SvgBase>
);

/** Lucide bookmark icon (standard 24x24 stroke) */
export const IconBookmark: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_alert_circle.xml */
export const IconAlertCircle: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12,8L12,12" />
    <path d="M12,16L12.01,16" />
  </SvgBase>
);

/** Lucide moon icon (standard 24x24 stroke) */
export const IconMoon: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_sun.xml */
export const IconSun: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12,2v2" />
    <path d="M12,20v2" />
    <path d="M5,5l1.5,1.5" />
    <path d="M17.5,17.5L19,19" />
    <path d="M2,12h2" />
    <path d="M20,12h2" />
    <path d="M5,19l1.5,-1.5" />
    <path d="M17.5,6.5L19,5" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_star.xml */
export const IconStar: Component<IconStarProps> = (props) => (
  <SvgBase
    size={props.size}
    class={props.class}
    fill={props.filled ? 'currentColor' : 'none'}
  >
    <path d="M12,2l3.09,6.26l6.91,1.01l-5,4.87l1.18,6.88l-6.18,-3.25l-6.18,3.25l1.18,-6.88l-5,-4.87l6.91,-1.01l3.09,-6.26z" />
  </SvgBase>
);

/** Lucide folder icon (standard 24x24 stroke) */
export const IconFolder: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </SvgBase>
);

/** Ported from jellyx/core/src/main/res/drawable/ic_mic.xml */
export const IconMic: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class} fill="currentColor" stroke="none">
    <path d="M12,14c1.66,0 3,-1.34 3,-3V5c0,-1.66 -1.34,-3 -3,-3S9,3.34 9,5v6c0,1.66 1.34,3 3,3zM17.3,11c0,3 -2.54,5.1 -5.3,5.1S6.7,14 6.7,11H5c0,3.41 2.72,6.23 6,6.72V21h2v-3.28c3.28,-0.49 6,-3.31 6,-6.72h-1.7z" />
  </SvgBase>
);

/** Ported 1:1 from jellyx/core/src/main/res/drawable/ic_picture_in_picture.xml */
export const IconPictureInPicture: Component<IconProps> = (props) => (
  <SvgBase size={props.size} class={props.class}>
    <path d="m14,13.5h6c1.108,0 2,0.892 2,2v3c0,1.108 -0.892,2 -2,2h-6c-1.108,0 -2,-0.892 -2,-2v-3c0,-1.108 0.892,-2 2,-2zM3,13.5v2c0,1.05 0.95,2 2,2h3m13,-8v-3c0,-1.16 -0.84,-2 -2,-2h-7m-10,-1 l6,6m0,-5v5h-5" />
  </SvgBase>
);
