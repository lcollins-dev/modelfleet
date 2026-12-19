import { describe, expect, it } from 'vitest';

import { validateConfiguration } from '../../configuration';
import { BackendOperation, readinessPasses } from '../../definition';
import { ProjectorModality } from '../../model';
import { llamaCppDefinition } from './definition';

describe('llamaCppDefinition', () => {
  it('serves chat completions, responses, embeddings, rerank, transcription and speech', () => {
    expect(Object.keys(llamaCppDefinition.operations)).toEqual([
      BackendOperation.CHAT_COMPLETIONS,
      BackendOperation.RESPONSES,
      BackendOperation.EMBEDDINGS,
      BackendOperation.RERANK,
      BackendOperation.TRANSCRIPTION,
      BackendOperation.SPEECH,
    ]);
  });

  it("reads its voices from llama-server's properties, and speaks only beside a projector that does", () => {
    expect(llamaCppDefinition.operations[BackendOperation.SPEECH]).toMatchObject({
      projector: ProjectorModality.SPEECH,
      voices: { path: '/props', list: 'voices' },
    });
  });

  it('passes the probe once the backend is serving the model, and not while it loads', () => {
    const probe = llamaCppDefinition.readiness.probe;
    const loading = { code: 503, message: 'Loading model', type: 'unavailable_error' };

    expect(readinessPasses(probe, { status: 200, body: { status: 'ok' } })).toBe(true);
    expect(readinessPasses(probe, { status: 503, body: { error: loading } })).toBe(false);
    expect(readinessPasses(probe, { status: 200, body: 'OK' })).toBe(false);
  });

  it('has its devices listed in pin order, since it reads a tensor split in device order', () => {
    expect(llamaCppDefinition.container.pinOrderedDevices).toBe(true);
  });
});

describe('llamaCppDefinition extra flags and environment', () => {
  const declaration = llamaCppDefinition.declaration;
  const messages = (document: Record<string, unknown>): string[] =>
    validateConfiguration(declaration, document).issues.map(issue => issue.message);

  it.each(['--api_key secret', '-m other.gguf', '--alias=other', '-hf org/repo', '--webui'])(
    'refuses %s, which would break how Modelfleet runs llama-server',
    entry => {
      expect(messages({ extraFlags: [entry] })).toHaveLength(1);
    }
  );

  it('refuses a flag a declared field passes, which the estimate already used', () => {
    expect(messages({ extraFlags: ['--ctx-size 32768'] })).toEqual([
      'extraFlags[0] sets --ctx-size, which the Context size setting passes',
    ]);
  });

  it('leaves flags that only change memory use the estimate cannot see to the operator', () => {
    expect(
      messages({
        extraFlags: ['--gpu-layers 10', '--fit off', '--device CUDA1', '-mg 1', '--presence-penalty 1.5'],
      })
    ).toEqual([]);
  });

  it('refuses a sampling default the Sampling settings pass', () => {
    expect(messages({ extraFlags: ['--temp 0.7'] })).toEqual([
      'extraFlags[0] sets --temp, which the Temperature setting passes',
    ]);
  });

  it.each(['--draft-max 16', '--draft 16', '--draft-min 2', '--draft-n-min 2', '--spec-ngram-size-n 12'])(
    'refuses %s, which llama.cpp v1.2.0 removed and refuses to start on',
    entry => {
      expect(messages({ extraFlags: [entry] })).toHaveLength(1);
    }
  );

  it('refuses --offline as its own, since argv always passes it', () => {
    expect(messages({ extraFlags: ['--offline'] })).toEqual([
      'extraFlags[0] sets --offline, which Modelfleet passes itself',
    ]);
  });

  it('refuses the variables llama-server reads in place of a flag', () => {
    expect(messages({ environment: { LLAMA_ARG_N_GPU_LAYERS: '10', LLAMA_API_KEY: 'secret' } })).toHaveLength(2);
  });
});
