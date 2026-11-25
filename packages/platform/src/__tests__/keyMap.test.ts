import { describe, expect, it } from 'vitest';
import { mapKeyEventToAction } from '../keyMap';

describe('keyMap', () => {
  describe('tizen', () => {
    it('maps Samsung Tizen remote keyCodes accurately', () => {
      expect(mapKeyEventToAction('tizen', 10009)).toBe('BACK');
      expect(mapKeyEventToAction('tizen', 10182)).toBe('EXIT');
      expect(mapKeyEventToAction('tizen', 415)).toBe('PLAY');
      expect(mapKeyEventToAction('tizen', 19)).toBe('PAUSE');
      expect(mapKeyEventToAction('tizen', 10252)).toBe('PLAY_PAUSE');
      expect(mapKeyEventToAction('tizen', 413)).toBe('STOP');
      expect(mapKeyEventToAction('tizen', 417)).toBe('FAST_FORWARD');
      expect(mapKeyEventToAction('tizen', 412)).toBe('REWIND');
      expect(mapKeyEventToAction('tizen', 427)).toBe('CHANNEL_UP');
      expect(mapKeyEventToAction('tizen', 428)).toBe('CHANNEL_DOWN');
      expect(mapKeyEventToAction('tizen', 457)).toBe('INFO');
      expect(mapKeyEventToAction('tizen', 403)).toBe('RED');
      expect(mapKeyEventToAction('tizen', 404)).toBe('GREEN');
      expect(mapKeyEventToAction('tizen', 405)).toBe('YELLOW');
      expect(mapKeyEventToAction('tizen', 406)).toBe('BLUE');
      expect(mapKeyEventToAction('tizen', 38)).toBe('UP');
      expect(mapKeyEventToAction('tizen', 40)).toBe('DOWN');
      expect(mapKeyEventToAction('tizen', 37)).toBe('LEFT');
      expect(mapKeyEventToAction('tizen', 39)).toBe('RIGHT');
      expect(mapKeyEventToAction('tizen', 13)).toBe('SELECT');
    });

    it('falls back to key names and returns NONE for unknown keys', () => {
      expect(mapKeyEventToAction('tizen', 0, 'ArrowUp')).toBe('UP');
      expect(mapKeyEventToAction('tizen', 0, 'Enter')).toBe('SELECT');
      expect(mapKeyEventToAction('tizen', 99999, 'UnknownKey')).toBe('NONE');
    });
  });

  describe('webos', () => {
    it('maps LG webOS remote keyCodes accurately', () => {
      expect(mapKeyEventToAction('webos', 461)).toBe('BACK');
      expect(mapKeyEventToAction('webos', 415)).toBe('PLAY');
      expect(mapKeyEventToAction('webos', 19)).toBe('PAUSE');
      expect(mapKeyEventToAction('webos', 413)).toBe('STOP');
      expect(mapKeyEventToAction('webos', 417)).toBe('FAST_FORWARD');
      expect(mapKeyEventToAction('webos', 412)).toBe('REWIND');
      expect(mapKeyEventToAction('webos', 33)).toBe('CHANNEL_UP');
      expect(mapKeyEventToAction('webos', 34)).toBe('CHANNEL_DOWN');
      expect(mapKeyEventToAction('webos', 457)).toBe('INFO');
      expect(mapKeyEventToAction('webos', 403)).toBe('RED');
      expect(mapKeyEventToAction('webos', 404)).toBe('GREEN');
      expect(mapKeyEventToAction('webos', 405)).toBe('YELLOW');
      expect(mapKeyEventToAction('webos', 406)).toBe('BLUE');
      expect(mapKeyEventToAction('webos', 13)).toBe('SELECT');
    });
  });

  describe('vidaa / titan / browser', () => {
    it.each(['vidaa', 'titan', 'browser'] as const)(
      'maps standard web & TV remote keys for %s',
      (platform) => {
        expect(mapKeyEventToAction(platform, 27, 'Escape')).toBe('BACK');
        expect(mapKeyEventToAction(platform, 8, 'Backspace')).toBe('BACK');
        expect(mapKeyEventToAction(platform, 166, 'BrowserBack')).toBe('BACK');
        expect(mapKeyEventToAction(platform, 0, 'MediaPlayPause')).toBe('PLAY_PAUSE');
        expect(mapKeyEventToAction(platform, 32, ' ')).toBe('PLAY_PAUSE');
        expect(mapKeyEventToAction(platform, 0, 'Space')).toBe('PLAY_PAUSE');
        expect(mapKeyEventToAction(platform, 33, 'PageUp')).toBe('CHANNEL_UP');
        expect(mapKeyEventToAction(platform, 0, 'ChannelUp')).toBe('CHANNEL_UP');
        expect(mapKeyEventToAction(platform, 34, 'PageDown')).toBe('CHANNEL_DOWN');
        expect(mapKeyEventToAction(platform, 0, 'ChannelDown')).toBe('CHANNEL_DOWN');
        expect(mapKeyEventToAction(platform, 73, 'KeyI')).toBe('INFO');
        expect(mapKeyEventToAction(platform, 37, 'ArrowLeft')).toBe('LEFT');
        expect(mapKeyEventToAction(platform, 38, 'ArrowUp')).toBe('UP');
        expect(mapKeyEventToAction(platform, 39, 'ArrowRight')).toBe('RIGHT');
        expect(mapKeyEventToAction(platform, 40, 'ArrowDown')).toBe('DOWN');
        expect(mapKeyEventToAction(platform, 13, 'Enter')).toBe('SELECT');
        expect(mapKeyEventToAction(platform, 403)).toBe('RED');
        expect(mapKeyEventToAction(platform, 406)).toBe('BLUE');
        expect(mapKeyEventToAction(platform, 0, 'Unidentified')).toBe('NONE');
      },
    );
  });
});
