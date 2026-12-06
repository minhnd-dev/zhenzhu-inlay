import { describe, expect, it } from 'vitest';
import { toNfc } from './nfc-text.js';

describe('toNfc', () => {
  it('returns NFC text unchanged with identical offsets', () => {
    const text = 'Tôi thích đọc sách';
    const nfc = toNfc(text);
    expect(nfc.text).toBe(text);
    expect(nfc.toOriginalOffset(5)).toBe(5);
  });

  it('composes decomposed letters and maps word offsets back to the original', () => {
    const original = 'Tôi thích đọc sách'.normalize('NFD');
    const nfc = toNfc(original);
    expect(nfc.text).toBe('Tôi thích đọc sách');

    const start = nfc.text.indexOf('sách');
    const end = start + 'sách'.length;
    expect(original.slice(nfc.toOriginalOffset(start), nfc.toOriginalOffset(end))).toBe(
      'sách'.normalize('NFD'),
    );
    expect(nfc.toOriginalOffset(nfc.text.length)).toBe(original.length);
  });

  it('composes Hangul jamo into syllables', () => {
    const original = '한국어 공부'.normalize('NFD');
    const nfc = toNfc(original);
    expect(nfc.text).toBe('한국어 공부');
    const start = nfc.text.indexOf('공부');
    expect(original.slice(nfc.toOriginalOffset(start), nfc.toOriginalOffset(start + 2))).toBe(
      '공부'.normalize('NFD'),
    );
  });

  it('rejects an offset past the end of the text', () => {
    const nfc = toNfc('sách'.normalize('NFD'));
    expect(() => nfc.toOriginalOffset(nfc.text.length + 1)).toThrow(RangeError);
  });
});
