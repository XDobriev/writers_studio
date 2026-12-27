import { describe, expect, it } from 'vitest';
import { linkHref } from './linkHref';

describe('linkHref', () => {
  it.each([
    ['mail@example.org', 'mailto:mail@example.org'],
    ['mailto:mail@example.org', 'mailto:mail@example.org'],
    ['tel:+79990000000', 'tel:+79990000000'],
    ['example.org/письмо', 'https://example.org/письмо'],
    [' http://example.org ', 'http://example.org'],
    ['example.org/@anna', 'https://example.org/@anna'],
    ['user@example.org/page', 'https://user@example.org/page'],
    ['javascript:alert(1)', 'https://javascript:alert(1)'],
  ])('%s → %s', (typed, href) => {
    expect(linkHref(typed)).toBe(href);
  });
});
