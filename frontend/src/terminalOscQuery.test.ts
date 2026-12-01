import { describe, expect, it } from 'vitest';
import { AlternateScreenTracker, oscColorResponse } from './terminalScreen';
import { defaultPreferences } from './preferences';

const bytes = (value: string) => new TextEncoder().encode(value);

describe('OSC color queries', () => {
  it('collects foreground/background queries with their terminators', () => {
    const tracker = new AlternateScreenTracker();
    tracker.split(bytes('\x1b]11;?\x07\x1b]10;?\x1b\\'));
    expect(tracker.takeQueries()).toEqual([
      { code: 11, st: false },
      { code: 10, st: true },
    ]);
    expect(tracker.takeQueries()).toEqual([]);
  });

  it('reassembles a query split across packets', () => {
    const tracker = new AlternateScreenTracker();
    expect(tracker.split(bytes('\x1b]11;'))).toEqual([]);
    tracker.split(bytes('?\x07'));
    expect(tracker.takeQueries()).toEqual([{ code: 11, st: false }]);
  });

  it('collects queries inside the alternate screen without touching bytes', () => {
    const tracker = new AlternateScreenTracker();
    const segments = tracker.split(bytes('\x1b[?1049h\x1b]11;?\x07body'));
    expect(segments.every((segment) => segment.direct)).toBe(true);
    expect(tracker.takeQueries()).toEqual([{ code: 11, st: false }]);
  });

  it('ignores color set commands and unrelated OSC packets', () => {
    const tracker = new AlternateScreenTracker();
    tracker.split(bytes('\x1b]11;rgb:0000/0000/0000\x07\x1b]0;title\x07\x1b]10;?extra\x07'));
    expect(tracker.takeQueries()).toEqual([]);
  });

  it('answers with the current appearance in xterm rgb format', () => {
    const colors = { foreground: '#e9e9ec', background: '#1c1c1c' };
    expect(oscColorResponse({ code: 11, st: false }, colors)).toBe('\x1b]11;rgb:1c1c/1c1c/1c1c\x07');
    expect(oscColorResponse({ code: 10, st: true }, colors)).toBe('\x1b]10;rgb:e9e9/e9e9/ecec\x1b\\');
    expect(oscColorResponse({ code: 12, st: false }, colors)).toBe('\x1b]12;rgb:e9e9/e9e9/ecec\x07');
    expect(oscColorResponse({ code: 11, st: false }, { foreground: '#000', background: '#abc' })).toBe('\x1b]11;rgb:aaaa/bbbb/cccc\x07');
  });

  it('enables vim enhanced colors by default', () => {
    expect(defaultPreferences.vimEnhancedColors).toBe(true);
  });
});
