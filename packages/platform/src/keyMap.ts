import type { RemoteKeyAction, TvPlatformId } from './types';

export type KeyCodeTable = Readonly<Record<number, RemoteKeyAction>>;
export type KeyNameTable = Readonly<Record<string, RemoteKeyAction>>;

const BASE_DPAD_CODES: Record<number, RemoteKeyAction> = {
  37: 'LEFT',
  38: 'UP',
  39: 'RIGHT',
  40: 'DOWN',
  13: 'SELECT',
};

const BASE_COLOR_CODES: Record<number, RemoteKeyAction> = {
  403: 'RED',
  404: 'GREEN',
  405: 'YELLOW',
  406: 'BLUE',
};

const BASE_KEY_NAMES: Record<string, RemoteKeyAction> = {
  ArrowLeft: 'LEFT',
  Left: 'LEFT',
  ArrowUp: 'UP',
  Up: 'UP',
  ArrowRight: 'RIGHT',
  Right: 'RIGHT',
  ArrowDown: 'DOWN',
  Down: 'DOWN',
  Enter: 'SELECT',
  NumpadEnter: 'SELECT',
  Select: 'SELECT',
  MediaPlay: 'PLAY',
  MediaPause: 'PAUSE',
  MediaPlayPause: 'PLAY_PAUSE',
  MediaStop: 'STOP',
  MediaRewind: 'REWIND',
  MediaFastForward: 'FAST_FORWARD',
  MediaTrackPrevious: 'REWIND',
  MediaTrackNext: 'FAST_FORWARD',
  ChannelUp: 'CHANNEL_UP',
  ChannelDown: 'CHANNEL_DOWN',
  Info: 'INFO',
  Exit: 'EXIT',
  ColorF0Red: 'RED',
  ColorF1Green: 'GREEN',
  ColorF2Yellow: 'YELLOW',
  ColorF3Blue: 'BLUE',
  XF86Back: 'BACK',
  GoBack: 'BACK',
  BrowserBack: 'BACK',
  Escape: 'BACK',
};

export const TIZEN_KEY_CODES: KeyCodeTable = {
  ...BASE_DPAD_CODES,
  ...BASE_COLOR_CODES,
  10009: 'BACK',
  27: 'BACK',
  10182: 'EXIT',
  415: 'PLAY',
  19: 'PAUSE',
  10252: 'PLAY_PAUSE',
  413: 'STOP',
  417: 'FAST_FORWARD',
  412: 'REWIND',
  427: 'CHANNEL_UP',
  428: 'CHANNEL_DOWN',
  457: 'INFO',
};

export const TIZEN_KEY_NAMES: KeyNameTable = {
  ...BASE_KEY_NAMES,
};

export const WEBOS_KEY_CODES: KeyCodeTable = {
  ...BASE_DPAD_CODES,
  ...BASE_COLOR_CODES,
  461: 'BACK',
  27: 'BACK',
  415: 'PLAY',
  19: 'PAUSE',
  10252: 'PLAY_PAUSE',
  413: 'STOP',
  417: 'FAST_FORWARD',
  412: 'REWIND',
  33: 'CHANNEL_UP',
  34: 'CHANNEL_DOWN',
  457: 'INFO',
  10182: 'EXIT',
};

export const WEBOS_KEY_NAMES: KeyNameTable = {
  ...BASE_KEY_NAMES,
  PageUp: 'CHANNEL_UP',
  PageDown: 'CHANNEL_DOWN',
};

export const STANDARD_WEB_KEY_CODES: KeyCodeTable = {
  ...BASE_DPAD_CODES,
  ...BASE_COLOR_CODES,
  27: 'BACK',
  8: 'BACK',
  166: 'BACK',
  461: 'BACK',
  10009: 'BACK',
  32: 'PLAY_PAUSE',
  179: 'PLAY_PAUSE',
  10252: 'PLAY_PAUSE',
  415: 'PLAY',
  19: 'PAUSE',
  413: 'STOP',
  178: 'STOP',
  412: 'REWIND',
  417: 'FAST_FORWARD',
  33: 'CHANNEL_UP',
  427: 'CHANNEL_UP',
  34: 'CHANNEL_DOWN',
  428: 'CHANNEL_DOWN',
  73: 'INFO',
  457: 'INFO',
  10182: 'EXIT',
};

export const STANDARD_WEB_KEY_NAMES: KeyNameTable = {
  ...BASE_KEY_NAMES,
  Backspace: 'BACK',
  Space: 'PLAY_PAUSE',
  Spacebar: 'PLAY_PAUSE',
  ' ': 'PLAY_PAUSE',
  PageUp: 'CHANNEL_UP',
  PageDown: 'CHANNEL_DOWN',
  KeyI: 'INFO',
  i: 'INFO',
  I: 'INFO',
};

export const TIZEN_REGISTERABLE_KEYS: readonly string[] = [
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaRewind',
  'MediaFastForward',
  'ChannelUp',
  'ChannelDown',
  'Info',
  'Exit',
  'ColorF0Red',
  'ColorF1Green',
  'ColorF2Yellow',
  'ColorF3Blue',
];

export interface PlatformKeyTables {
  codes: KeyCodeTable;
  names: KeyNameTable;
}

export function getKeyMapForPlatform(platform: TvPlatformId): PlatformKeyTables {
  switch (platform) {
    case 'tizen':
      return { codes: TIZEN_KEY_CODES, names: TIZEN_KEY_NAMES };
    case 'webos':
      return { codes: WEBOS_KEY_CODES, names: WEBOS_KEY_NAMES };
    case 'vidaa':
    case 'titan':
    case 'browser':
      return { codes: STANDARD_WEB_KEY_CODES, names: STANDARD_WEB_KEY_NAMES };
  }
}

/**
 * Maps a platform keyboard/remote event (keyCode and optional key/code string)
 * to a normalized RemoteKeyAction.
 */
export function mapKeyEventToAction(
  platform: TvPlatformId,
  keyCode: number,
  key?: string,
): RemoteKeyAction {
  const tables = getKeyMapForPlatform(platform);
  if (typeof keyCode === 'number' && keyCode > 0) {
    const byCode = tables.codes[keyCode];
    if (byCode) {
      return byCode;
    }
  }
  if (typeof key === 'string' && key.length > 0) {
    const byName = tables.names[key];
    if (byName) {
      return byName;
    }
  }
  return 'NONE';
}
