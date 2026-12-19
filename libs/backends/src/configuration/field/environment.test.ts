import { describe, expect, it } from 'vitest';

import { buildDeclaration } from '../../test/declaration.factory';
import { declarationIssues } from '../declaration/declaration-issues';
import { validateConfiguration } from '../document/validation';
import { BackendField, BackendFieldType, ENVIRONMENT_FIELD, environmentField } from './field';
import { FIELD_KINDS } from './kind';

const PORT_FIELD: BackendField = {
  name: 'port',
  variable: 'PORT',
  label: 'Port',
  description: 'The port.',
  group: 'advanced',
  type: BackendFieldType.INTEGER,
};

const declaration = buildDeclaration({
  fields: [environmentField({ group: 'advanced', environment: { MODEL_DIR: '/models' } }), PORT_FIELD],
});

const messagesFor = (environment: unknown): string[] =>
  validateConfiguration(declaration, { [ENVIRONMENT_FIELD]: environment }).issues.map(issue => issue.message);

describe('environmentField', () => {
  it('reserves the names the definition sets, and none where it sets none', () => {
    expect(environmentField({ group: 'advanced', environment: { MODEL_DIR: '/models' } }).reserved).toEqual([
      'MODEL_DIR',
    ]);
    expect(environmentField({ group: 'advanced' })).not.toHaveProperty('reserved');
  });

  it('reserves the names it refuses beside those the definition sets', () => {
    expect(
      environmentField({ group: 'advanced', environment: { MODEL_DIR: '/models' }, refused: ['API_KEYS'] }).reserved
    ).toEqual(['MODEL_DIR', 'API_KEYS']);
  });
});

describe('environment validation', () => {
  it('accepts variables mapped to text', () => {
    expect(messagesFor({ HF_TOKEN: 'secret', OMP_NUM_THREADS: '8', EMPTY: '' })).toEqual([]);
  });

  it('accepts a variable set to null, which unsets one the preset sets', () => {
    expect(messagesFor({ HF_TOKEN: null })).toEqual([]);
  });

  it('refuses a name that is not a variable name', () => {
    expect(messagesFor({ '1BAD': 'x' })).toEqual([
      'environment.1BAD must use letters, digits and _ and not start with a digit',
    ]);
  });

  it.each(['CUDA_VISIBLE_DEVICES', 'NVIDIA_VISIBLE_DEVICES'])('refuses %s, which follows the placement', name => {
    expect(messagesFor({ [name]: 'all' })).toEqual([
      `environment.${name} is reserved because placement selects the visible GPUs`,
    ]);
  });

  it('refuses a name the definition or another field sets', () => {
    expect(messagesFor({ MODEL_DIR: '/elsewhere', PORT: '1' })).toEqual([
      'environment.MODEL_DIR is reserved by Modelfleet for this backend',
      'environment.PORT is reserved by Modelfleet for this backend',
    ]);
  });

  it('refuses a value that is not text', () => {
    expect(messagesFor({ THREADS: 8 })).toEqual(['environment.THREADS must be text. Quote a number or true/false']);
  });

  it('refuses a NUL in a value, which would cut it short', () => {
    expect(messagesFor({ NAME: 'a\0b' })).toEqual(['environment.NAME must not contain a NUL character']);
  });

  it('refuses a line break in a value, which the form would split into separate variables on the next save', () => {
    expect(messagesFor({ A: 'one\ntwo', B: 'one\r\ntwo' })).toEqual([
      'environment.A must be on one line',
      'environment.B must be on one line',
    ]);
  });

  it('refuses a list in place of a map', () => {
    expect(messagesFor(['A=1'])).toEqual(['environment must map variable names to values']);
  });
});

describe('a field writing a variable', () => {
  it('refuses one that also passes a flag, a reserved name and a name two fields write', () => {
    const issues = declarationIssues(
      buildDeclaration({
        fields: [
          { ...PORT_FIELD, flag: '--port' },
          { ...PORT_FIELD, name: 'other', variable: 'CUDA_VISIBLE_DEVICES' },
          { ...PORT_FIELD, name: 'again' },
        ],
      })
    );

    expect(issues.map(issue => issue.message)).toEqual([
      'cannot set a variable because the field has no single value or already passes a flag',
      'is reserved, since the renderer sets the devices an instance sees',
      'PORT is written by two fields',
    ]);
  });

  it('refuses a boolean that also passes an off flag, so a field is passed on itself one way only', () => {
    const field: BackendField = {
      name: 'warmup',
      variable: 'WARMUP',
      offFlag: '--no-warmup',
      label: 'Warm up',
      description: 'Runs one pass before serving.',
      group: 'advanced',
      type: BackendFieldType.BOOLEAN,
    };
    const issues = declarationIssues(buildDeclaration({ fields: [field] }));

    expect(issues).toEqual([
      {
        path: ['fields', 0, 'variable'],
        message: 'cannot set a variable because the field has no single value or already passes a flag',
      },
    ]);
  });

  it('refuses a second environment field', () => {
    const field = environmentField({ group: 'advanced' });
    const issues = declarationIssues(buildDeclaration({ fields: [field, { ...field, name: 'more' }] }));

    expect(issues.map(issue => issue.message)).toEqual(['is a second environment field']);
  });
});

describe('environment overlay', () => {
  const field = environmentField({ group: 'advanced' });
  const overlay = (inherited: unknown, own: unknown): unknown => FIELD_KINDS.of(field).overlay(inherited, own);

  it("adds and replaces the deployment's variables over the preset's one at a time", () => {
    expect(overlay({ A: '1', B: '2' }, { B: 'two', C: '3' })).toEqual({ A: '1', B: 'two', C: '3' });
  });

  it('unsets a variable the deployment sets to null, and drops a null the preset does not need', () => {
    expect(overlay({ A: '1', B: '2' }, { A: null, C: null })).toEqual({ B: '2' });
    expect(overlay(undefined, { A: null, B: '' })).toEqual({ B: '' });
  });

  it('replaces the whole map where the deployment sets it to null', () => {
    expect(overlay({ A: '1' }, null)).toBeNull();
  });

  it('leaves any other kind replacing the preset value whole', () => {
    expect(FIELD_KINDS.of(PORT_FIELD).overlay(1, 2)).toBe(2);
  });
});
