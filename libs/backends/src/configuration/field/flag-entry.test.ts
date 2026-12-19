import { describe, expect, it } from 'vitest';

import { FlagEntry } from './flag-entry';

describe('FlagEntry', () => {
  it('names the flag in both the spaced and the joined form', () => {
    expect(new FlagEntry('--host 0.0.0.0').flagNames()).toEqual(['--host']);
    expect(new FlagEntry('--host=0.0.0.0').flagNames()).toEqual(['--host']);
  });

  it('names a short alias, and every flag one entry holds', () => {
    expect(new FlagEntry('-m other.gguf --temp 0.7').flagNames()).toEqual(['-m', '--temp']);
  });

  it('reads a negative number or a lone dash as a value, not a flag', () => {
    expect(new FlagEntry('--n-predict -1 -').flagNames()).toEqual(['--n-predict']);
  });

  it('reads a quoted value as a value even where it starts with a dash', () => {
    expect(new FlagEntry('--system-prompt "-m" --stop \'-x y\'').flagNames()).toEqual(['--system-prompt', '--stop']);
  });

  it('reads a flag with a quoted value joined on as the flag', () => {
    expect(new FlagEntry('--alias="a b"').flagNames()).toEqual(['--alias']);
    expect(new FlagEntry('--alias="a b"').arguments()).toEqual(['--alias=a b']);
  });
});
