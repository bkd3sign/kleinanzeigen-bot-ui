import { describe, it, expect } from 'vitest';
import { isSafeImagePattern } from '../pattern';

describe('isSafeImagePattern', () => {
  it.each([
    '.{.,}/.{.,}/x.jpg',
    '{..,x}/a.jpg',
    '.{{a,b},.}/a.jpg',
    '{a,b/../c}/x.jpg',
    '{}/x.jpg',
    '{a,}/x.jpg',
    '!(x)/a.jpg',
    '@(a|b)/x.jpg',
    '+(a)/x.jpg',
    '*(a)/x.jpg',
    '?(a)/x.jpg',
    '@(..)/x.jpg', // wcmatch 10.1 with BRACE|EXTGLOB resolves this to ../x.jpg
    '?(.)./x.jpg', // same: matches ../x.jpg
    '/etc/x.jpg',
    'C:/x.jpg',
    'a\\b.jpg',
    'a\0b.jpg',
    '',
    '../x.jpg',
    'img/../../x.jpg',
  ])('rejects %j', (pattern) => {
    expect(isSafeImagePattern(pattern)).toBe(false);
  });

  // Character classes never match the `..` entry (measured with wcmatch 10.1), so they stay allowed.
  it.each(['*.jpg', 'img/*.{jpg,png}', '**/*.jpg', 'foto-1.jpg', 'a/b/c_d.png', '.hidden/x.jpg', '[.][.]/x.jpg', '.[.]/x.jpg'])(
    'allows %j',
    (pattern) => {
      expect(isSafeImagePattern(pattern)).toBe(true);
    },
  );
});
