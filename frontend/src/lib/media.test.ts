import { describe, expect, test } from 'bun:test';
import { previewSrc, webSrc } from './media';

describe('media renditions', () => {
  test('preview falls back to web, then original', () => {
    expect(previewSrc({ url: 'o', web_url: 'w', preview_url: 'p' })).toBe('p');
    expect(previewSrc({ url: 'o', web_url: 'w' })).toBe('w');
    expect(previewSrc({ url: 'o' })).toBe('o');
    expect(previewSrc(null, 'f')).toBe('f');
  });

  test('web falls back to original', () => {
    expect(webSrc({ url: 'o', preview_url: 'p' })).toBe('o');
    expect(webSrc({ url: 'o', web_url: 'w' })).toBe('w');
  });
});
