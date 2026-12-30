import { describe, it, expect, vi } from 'vitest';
import { eigenesJson } from '../lib/eigenesJson';
import { gleich } from '../lib/vergleich';
import { serviceLog } from '../lib/serviceLogger';

describe('eigenesJson (ARC-3-357)', () => {
  it('meldet unlesbare Daten je Stelle einmal und gibt null', () => {
    const warn = vi.spyOn(serviceLog, 'warn').mockImplementation(() => {});
    expect(eigenesJson('[1]', 'a')).toEqual([1]);
    expect(eigenesJson(null, 'a')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(eigenesJson('{kaputt', 'a')).toBeNull();
    expect(eigenesJson('{kaputt', 'a')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('gleich (ARC-3-378)', () => {
  it('vergleicht auch bei gleicher Zeichenzahl und anderer Bytelänge', () => {
    expect(gleich('geheim', 'geheim')).toBe(true);
    expect(gleich('ää', 'aa')).toBe(false);
    expect(gleich('a', 'ab')).toBe(false);
  });
});
