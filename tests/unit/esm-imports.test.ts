import { describe, test, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('ES module sources', () => {
  // require() does not exist in the built package, although Jest provides it.
  test('no file calls require()', () => {
    const offenders = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .filter((file) => /(?<![.\w])require\(/.test(readFileSync(join('src', file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
