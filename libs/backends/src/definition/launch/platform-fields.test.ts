import { describe, expect, it } from 'vitest';

import { llamaCppDefinition } from '../../backends/llama-cpp/definition';
import {
  BackendDeclaration,
  BackendFieldType,
  CONFIGURATION_SCHEMA_VERSION,
  DEFAULT_START_TIMEOUT_SECONDS,
  backendField,
  validateConfiguration,
} from '../../configuration';
import { ModelTask } from '../../model';
import { BackendDefinition } from '../definition';
import { PlatformFields } from './platform-fields';

const ENGINE: BackendDeclaration = {
  schemaVersion: CONFIGURATION_SCHEMA_VERSION,
  formats: [],
  groups: [{ group: 'engine', label: 'Engine' }],
  fields: [
    {
      name: 'threads',
      flag: '--threads',
      label: 'Threads',
      description: 'Threads.',
      group: 'engine',
      type: BackendFieldType.INTEGER,
    },
  ],
};

const completed = (overrides: Partial<BackendDefinition>): BackendDeclaration =>
  new PlatformFields({ ...llamaCppDefinition, declaration: ENGINE, platform: undefined, ...overrides }).completed()
    .declaration;

describe('PlatformFields', () => {
  it('leads with the container fields and ends with extra flags, in groups of their own', () => {
    const declaration = completed({});

    expect(declaration.fields.map(field => field.name)).toEqual([
      'image',
      'environment',
      'startTimeoutSeconds',
      'threads',
      'extraFlags',
    ]);
    expect(declaration.groups.map(entry => entry.group)).toEqual(['container', 'engine', 'advanced']);
  });

  it('defaults the image to the one every variant names, and reserves what the definition sets', () => {
    const declaration = completed({ images: { cuda: 'engine:1', cpu: 'engine:1' }, environment: { HOME: '/x' } });

    expect(backendField(declaration, 'image')?.default).toBe('engine:1');
    expect(backendField(declaration, 'environment')).toMatchObject({ reserved: ['HOME'] });
  });

  it('takes the start timeout default and the notes from the platform settings', () => {
    const declaration = completed({ platform: { startTimeoutSeconds: 900, imageNote: 'Pin it.' } });

    expect(backendField(declaration, 'startTimeoutSeconds')?.default).toBe(900);
    expect(backendField(declaration, 'image')?.description).toBe('Container image and tag for each instance. Pin it.');
  });

  it('declares the shared start timeout default where the platform settings name none', () => {
    expect(backendField(completed({}), 'startTimeoutSeconds')?.default).toBe(DEFAULT_START_TIMEOUT_SECONDS);
  });

  it('refuses a start timeout of no seconds or of more than a day', () => {
    const declaration = completed({});
    const fields = (startTimeoutSeconds: number): string[] =>
      validateConfiguration(declaration, { startTimeoutSeconds }).issues.map(issue => issue.reason);

    expect(fields(0)).toEqual(['belowMinimum']);
    expect(fields(86_401)).toEqual(['aboveMaximum']);
    expect(fields(86_400)).toEqual([]);
  });

  it('declares no extra flags for an engine started with no arguments', () => {
    const declaration = completed({ argv: [] });

    expect(backendField(declaration, 'extraFlags')).toBeUndefined();
    expect(declaration.groups.map(entry => entry.group)).toEqual(['container', 'engine']);
  });

  it('reserves every flag the argv, launch mode and task groups pass, and no placeholder', () => {
    const declaration = completed({
      argv: [['{{model_path}}'], ['--port', '{{port}}']],
      taskArgv: { [ModelTask.EMBEDDING]: [['--runner', 'pooling']] },
    });

    expect(backendField(declaration, 'extraFlags')).toMatchObject({ reserved: ['--port', '--runner'] });
  });

  it('reserves every spelling of a refused flag the argv passes, and refuses the rest', () => {
    const declaration = completed({
      argv: [['--model', '{{model_path}}']],
      platform: { refusedFlags: [{ flag: '--model', aliases: ['-m'] }, { flag: '--api-key' }] },
    });

    expect(backendField(declaration, 'extraFlags')).toMatchObject({
      reserved: ['--model', '-m'],
      refused: ['--api-key'],
    });
  });
});
