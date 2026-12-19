import { describe, expect, it } from 'vitest';

import { BackendField, BackendFieldType } from './field';
import { FLAG_TARGET } from './target';

const UNFLAGGED_FIELD: BackendField = {
  name: 'warmup',
  label: 'Warm up',
  description: 'Runs one pass before serving.',
  group: 'advanced',
  type: BackendFieldType.BOOLEAN,
};

const WARMUP_FIELD: BackendField = { ...UNFLAGGED_FIELD, flag: '--warmup' };

describe('FLAG_TARGET.writesNothing', () => {
  it('holds for a false boolean with no off flag and no variable, which reaches the engine as nothing', () => {
    expect(FLAG_TARGET.writesNothing(WARMUP_FIELD, false)).toBe(true);
  });

  it('does not hold for a false boolean with an off flag, which passes that flag', () => {
    expect(FLAG_TARGET.writesNothing({ ...WARMUP_FIELD, offFlag: '--no-warmup' }, false)).toBe(false);
  });

  it('does not hold for a false boolean writing a variable, which sets it to false', () => {
    expect(FLAG_TARGET.writesNothing({ ...UNFLAGGED_FIELD, variable: 'WARMUP' }, false)).toBe(false);
  });

  it('does not hold for a true boolean', () => {
    expect(FLAG_TARGET.writesNothing(WARMUP_FIELD, true)).toBe(false);
  });
});
