import { describe, expect, it } from 'vitest';

import { llamaCppDefinition } from '../../backends/llama-cpp/definition';
import { BackendFieldType, BackendDeclaration } from '../../configuration';
import { ModelType } from '../../model';
import { buildDeclaration } from '../../test/declaration.factory';
import { elementProblems, fillPlaceholders } from './template';

const withTokenizer: BackendDeclaration = {
  ...llamaCppDefinition.declaration,
  fields: [
    ...llamaCppDefinition.declaration.fields,
    {
      name: 'tokenizer',
      label: 'Tokenizer',
      description: 'The tokenizer the model reads.',
      group: 'multimodal',
      type: BackendFieldType.MODEL_REFERENCE,
      modelType: ModelType.MODEL,
    },
  ],
};

const values = new Map([
  ['served_model', 'a b {{port}}'],
  ['port', '8080'],
]);

const valueOf = (name: string): string | undefined => values.get(name);

describe('fillPlaceholders', () => {
  it('fills every placeholder in an element', () => {
    expect(fillPlaceholders('{{served_model}}:{{port}}', valueOf)).toBe('a b {{port}}:8080');
  });

  it('inserts a value holding a replacement pattern as written', () => {
    expect(fillPlaceholders('{{served_model}}', name => (name === 'served_model' ? "$& $1 $' end" : undefined))).toBe(
      "$& $1 $' end"
    );
  });

  it('never scans a filled value again', () => {
    expect(fillPlaceholders('{{served_model}}', valueOf)).toBe('a b {{port}}');
  });

  it('answers nothing where any placeholder has no value', () => {
    expect(fillPlaceholders('{{port}}-{{gpu_ids}}', valueOf)).toBeUndefined();
  });

  it('passes an element with no placeholder as written', () => {
    expect(fillPlaceholders('--host', valueOf)).toBe('--host');
  });
});

describe('elementProblems', () => {
  it('accepts every listed placeholder, a declared param and a model reference companion', () => {
    const element =
      '{{model_path}}{{served_model}}{{port}}{{gpu_count}}{{gpu_ids}}{{param.image}}{{companion.tokenizer}}';

    expect(elementProblems(element, withTokenizer)).toEqual([]);
  });

  it('refuses a name the placeholders do not list', () => {
    expect(elementProblems('{{model}}', llamaCppDefinition.declaration)).toEqual(['{{model}} is not a placeholder']);
  });

  it('refuses a param naming no declared field', () => {
    expect(elementProblems('{{param.ctx}}', llamaCppDefinition.declaration)).toEqual([
      '{{param.ctx}} names no declared field',
    ]);
  });

  it('refuses a param naming a field that already passes its own flag, which would pass the value twice', () => {
    expect(elementProblems('{{param.contextSize}}', llamaCppDefinition.declaration)).toEqual([
      '{{param.contextSize}} names a field that already passes its own flag',
    ]);
  });

  it('refuses a companion whose field already passes its own flag', () => {
    expect(elementProblems('{{companion.mmproj}}', llamaCppDefinition.declaration)).toEqual([
      '{{companion.mmproj}} names a field that already passes its own flag',
    ]);
  });

  it('refuses a param naming a field that sets its own variable, which would pass the value twice', () => {
    const declaration = buildDeclaration({
      fields: [
        {
          name: 'port',
          variable: 'PORT',
          label: 'Port',
          description: 'The port.',
          group: 'advanced',
          type: BackendFieldType.INTEGER,
        },
      ],
    });

    expect(elementProblems('{{param.port}}', declaration)).toEqual([
      '{{param.port}} names a field that already sets its own variable',
    ]);
  });

  it('refuses a param naming a boolean that passes only an off flag of its own', () => {
    const declaration = buildDeclaration({
      fields: [
        {
          name: 'warmup',
          offFlag: '--no-warmup',
          label: 'Warm up',
          description: 'Runs one pass before serving.',
          group: 'advanced',
          type: BackendFieldType.BOOLEAN,
        },
      ],
    });

    expect(elementProblems('{{param.warmup}}', declaration)).toEqual([
      '{{param.warmup}} names a field that already passes its own flag',
    ]);
  });

  it('refuses a param naming an environment field, which holds no single value to write', () => {
    expect(elementProblems('{{param.environment}}', llamaCppDefinition.declaration)).toEqual([
      '{{param.environment}} names a field with no single value to write',
    ]);
  });

  it('refuses a companion naming a field that is not a model reference', () => {
    expect(elementProblems('{{companion.contextSize}}', llamaCppDefinition.declaration)).toEqual([
      '{{companion.contextSize}} names no model reference field',
    ]);
  });

  it('accepts a GPU count per integer field bounded at 1, and refuses one per any other field', () => {
    expect(elementProblems('{{gpus_per.parallel}}', llamaCppDefinition.declaration)).toEqual([]);
    expect(elementProblems('{{gpus_per.contextSize}}', llamaCppDefinition.declaration)).toEqual([
      '{{gpus_per.contextSize}} names no integer field bounded at 1 or above',
    ]);
    expect(elementProblems('{{gpus_per.flashAttn}}', llamaCppDefinition.declaration)).toEqual([
      '{{gpus_per.flashAttn}} names no integer field bounded at 1 or above',
    ]);
    expect(elementProblems('{{gpus_per.missing}}', llamaCppDefinition.declaration)).toEqual([
      '{{gpus_per.missing}} names no integer field bounded at 1 or above',
    ]);
  });

  it('refuses a `{{` that opens no placeholder, so a literal one is not expressible', () => {
    expect(elementProblems('{{port', llamaCppDefinition.declaration)).toEqual(['{{ opens no placeholder']);
  });
});
