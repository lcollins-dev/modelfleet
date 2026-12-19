import { describe, expect, it } from 'vitest';

import { buildDeclaration } from '../../test/declaration.factory';
import { BackendDeclaration } from '../declaration/declaration';
import { validateConfiguration } from '../document/validation';
import {
  BackendField,
  BackendFieldType,
  ENVIRONMENT_FIELD,
  EXTRA_FLAGS_FIELD,
  FlagSpelling,
  environmentField,
  extraFlagsField,
} from './field';
import { DeclaredNames } from './names';

const FLASH_FIELD: BackendField = {
  name: 'flashAttn',
  flag: '--flash-attn',
  offFlag: '--no-flash-attn',
  label: 'Flash attention',
  description: 'Use flash attention.',
  group: 'advanced',
  type: BackendFieldType.BOOLEAN,
};

const flagsDeclaration = (spelling?: FlagSpelling): BackendDeclaration =>
  buildDeclaration({
    fields: [
      FLASH_FIELD,
      extraFlagsField({
        group: 'advanced',
        reserved: ['--host', '--model', '-m'],
        refused: ['--api-key', '--hf-repo', '-hf'],
        spelling,
      }),
    ],
  });

const flagMessages = (entries: unknown, declaration = flagsDeclaration()): string[] =>
  validateConfiguration(declaration, { [EXTRA_FLAGS_FIELD]: entries }).issues.map(issue => issue.message);

describe('DeclaredNames flags', () => {
  it('accepts a flag nothing owns or refuses', () => {
    expect(flagMessages(['--temp 0.7', '--gpu-layers 10', '--fit off'])).toEqual([]);
  });

  it('refuses a flag the definition passes itself, in either form and by its alias', () => {
    expect(flagMessages(['--host 127.0.0.1', '--model=other.gguf', '-m other.gguf'])).toEqual([
      'extraFlags[0] sets --host, which Modelfleet passes itself',
      'extraFlags[1] sets --model, which Modelfleet passes itself',
      'extraFlags[2] sets -m, which Modelfleet passes itself',
    ]);
  });

  it("refuses a declared field's flag and its off flag, which the estimate already used", () => {
    expect(flagMessages(['--flash-attn', '--no-flash-attn'])).toEqual([
      'extraFlags[0] sets --flash-attn, which the Flash attention setting passes',
      'extraFlags[1] sets --no-flash-attn, which the Flash attention setting passes',
    ]);
  });

  it("refuses a declared field's alias, which llama.cpp reads as the field's flag", () => {
    const aliased = buildDeclaration({
      fields: [
        { ...FLASH_FIELD, aliases: ['-fa'] },
        extraFlagsField({ group: 'advanced', spelling: FlagSpelling.UNDERSCORE_AS_HYPHEN }),
      ],
    });

    expect(flagMessages(['-fa on'], aliased)).toEqual([
      'extraFlags[0] sets -fa, which the Flash attention setting passes',
    ]);
  });

  it('refuses a flag the backend refuses, by any alias, under the entry it is in', () => {
    const issues = validateConfiguration(flagsDeclaration(), { [EXTRA_FLAGS_FIELD]: ['--temp 1', '-hf org/repo'] });

    expect(issues.issues).toEqual([
      expect.objectContaining({
        field: EXTRA_FLAGS_FIELD,
        message: 'extraFlags[1] sets -hf, which breaks how Modelfleet runs this backend',
      }),
    ]);
  });

  it('matches an underscore spelling only for a backend that reads `_` as `-` in a long flag', () => {
    expect(flagMessages(['--api_key secret'])).toEqual([]);
    expect(flagMessages(['--api_key secret'], flagsDeclaration(FlagSpelling.UNDERSCORE_AS_HYPHEN))).toEqual([
      'extraFlags[0] sets --api_key, which breaks how Modelfleet runs this backend',
    ]);
    expect(flagMessages(['--no_flash_attn'], flagsDeclaration(FlagSpelling.UNDERSCORE_AS_HYPHEN))).toEqual([
      'extraFlags[0] sets --no_flash_attn, which the Flash attention setting passes',
    ]);
  });

  it('reads an abbreviation as the longer flag it begins, for a backend parsed by argparse', () => {
    const argparse = flagsDeclaration(FlagSpelling.ARGPARSE);

    expect(flagMessages(['--api-ke secret', '--no_flash', '--ho 127.0.0.1'], argparse)).toEqual([
      'extraFlags[0] sets --api-ke (read as --api-key), which breaks how Modelfleet runs this backend',
      'extraFlags[1] sets --no_flash (read as --no-flash-attn), which the Flash attention setting passes',
      'extraFlags[2] sets --ho (read as --host), which Modelfleet passes itself',
    ]);
    expect(flagMessages(['--api-ke secret'], flagsDeclaration(FlagSpelling.UNDERSCORE_AS_HYPHEN))).toEqual([]);
  });

  it('reads an exact engine flag as itself, though it begins a longer claimed flag', () => {
    const argparse = buildDeclaration({
      fields: [
        extraFlagsField({
          group: 'advanced',
          reserved: ['--tokenizer-mode'],
          exact: ['--tokenizer'],
          spelling: FlagSpelling.ARGPARSE,
        }),
      ],
    });

    expect(flagMessages(['--tokenizer /models/x', '--tokenizer=/models/x', '--tokenizer-m auto'], argparse)).toEqual([
      'extraFlags[2] sets --tokenizer-m (read as --tokenizer-mode), which Modelfleet passes itself',
    ]);
  });

  it('reads a one-letter flag joined to its value, and a short abbreviation, for a backend parsed by argparse', () => {
    const argparse = buildDeclaration({
      fields: [extraFlagsField({ group: 'advanced', reserved: ['-m', '-tp'], spelling: FlagSpelling.ARGPARSE })],
    });

    expect(flagMessages(['-mother.gguf', '-t 4'], argparse)).toEqual([
      'extraFlags[0] sets -mother.gguf (read as -m), which Modelfleet passes itself',
      'extraFlags[1] sets -t (read as -tp), which Modelfleet passes itself',
    ]);
  });

  it('reads a dotted flag as the flag before its first dot, for a backend parsed by argparse', () => {
    const argparse = flagsDeclaration(FlagSpelling.ARGPARSE);

    expect(
      flagMessages(
        ['--api-key.value secret', '--flash_attn.mode=on', '--host.name 127.0.0.1', '--api-ke.x y'],
        argparse
      )
    ).toEqual([
      'extraFlags[0] sets --api-key.value (read as --api-key), which breaks how Modelfleet runs this backend',
      'extraFlags[1] sets --flash_attn.mode (read as --flash-attn), which the Flash attention setting passes',
      'extraFlags[2] sets --host.name (read as --host), which Modelfleet passes itself',
      'extraFlags[3] sets --api-ke.x (read as --api-key), which breaks how Modelfleet runs this backend',
    ]);
    expect(flagMessages(['--speculative-config.method mtp', '--temp=0.5'], argparse)).toEqual([]);
    expect(flagMessages(['--api-key.value secret'], flagsDeclaration(FlagSpelling.UNDERSCORE_AS_HYPHEN))).toEqual([]);
  });

  it('takes a bare -- and a flag nothing owns as they are, for a backend parsed by argparse', () => {
    expect(flagMessages(['--', '--temp 0.7'], flagsDeclaration(FlagSpelling.ARGPARSE))).toEqual([]);
  });

  it('admits for the render exactly the entries validation accepts', () => {
    const names = new DeclaredNames(flagsDeclaration());

    expect(names.admitsFlags('--temp 0.7')).toBe(true);
    expect(names.admitsFlags('--api-key secret')).toBe(false);
  });
});

describe('DeclaredNames environment prefixes', () => {
  const declaration = buildDeclaration({
    fields: [environmentField({ group: 'advanced', refused: ['LLAMA_API_KEY'], refusedPrefixes: ['LLAMA_ARG_'] })],
  });

  it('refuses every name under a reserved prefix, so the environment cannot pass a refused flag', () => {
    const issues = validateConfiguration(declaration, {
      [ENVIRONMENT_FIELD]: { LLAMA_ARG_N_GPU_LAYERS: '10', LLAMA_API_KEY: 'secret', LLAMA_CACHE: '/cache' },
    }).issues;

    expect(issues.map(issue => issue.message)).toEqual([
      'environment.LLAMA_ARG_N_GPU_LAYERS is reserved by Modelfleet for this backend',
      'environment.LLAMA_API_KEY is reserved by Modelfleet for this backend',
    ]);
  });

  it('drops a variable under a reserved prefix from the render', () => {
    expect(new DeclaredNames(declaration).admits('LLAMA_ARG_HOST', '127.0.0.1')).toBe(false);
  });
});
