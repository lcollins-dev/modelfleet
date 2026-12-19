import { describe, expect, it } from 'vitest';

import { BackendId } from '../../backend-id';
import { validateConfiguration } from '../../configuration';
import { BackendOperation, GIB, readinessPasses } from '../../definition';
import { backendFor, renderContainer } from '../../runtime';
import { buildBackendInput } from '../../test/backend-input.factory';
import { buildEstimatedModel } from '../../test/container.factory';
import { whisperCppDefinition } from './definition';

const GPU = 'GPU-11111111-2222-3333-4444-555555555555';

const input = buildBackendInput(BackendId.WHISPER_CPP);

describe('whisperCppDefinition', () => {
  it('refuses more beams or candidates than the eight decoders whisper.cpp runs, and an empty language or prompt', () => {
    const issues = (configuration: Record<string, unknown>): string[] =>
      validateConfiguration(whisperCppDefinition.declaration, configuration).issues.map(
        issue => `${issue.field}: ${issue.reason}`
      );

    expect(issues({ beamSize: 9, bestOf: 9, language: '', prompt: '', maxLen: 0, threads: 0 })).toEqual([
      'language: belowMinimum',
      'beamSize: aboveMaximum',
      'bestOf: aboveMaximum',
      'prompt: belowMinimum',
      'maxLen: belowMinimum',
      'threads: belowMinimum',
    ]);
    expect(issues({ beamSize: 8, bestOf: 8 })).toEqual([]);
  });

  it("refuses another model, a prefix on every route, and a field's short alias", () => {
    const result = validateConfiguration(whisperCppDefinition.declaration, {
      extraFlags: [
        '-m /models/ggml-tiny.bin',
        '--request-path /api',
        '-bs 4',
        '-nfa',
        '-vm /models/silero.bin',
        '-vt 0.6',
        '--no-fallback',
      ],
    });

    expect(result.issues.map(issue => issue.message)).toEqual([
      'extraFlags[0] sets -m, which Modelfleet passes itself',
      'extraFlags[1] sets --request-path, which breaks how Modelfleet runs this backend',
      'extraFlags[2] sets -bs, which the Beam size setting passes',
      'extraFlags[3] sets -nfa, which the Flash attention setting passes',
      'extraFlags[4] sets -vm, which Modelfleet passes itself',
      'extraFlags[5] sets -vt, which the Speech threshold setting passes',
    ]);
  });

  it('always passes the bundled voice activity model, and --vad only with detection on', () => {
    const command = (configuration: Record<string, unknown>): readonly string[] =>
      renderContainer(whisperCppDefinition, { ...input, configuration }).command;

    const on = command({ vad: true, vadThreshold: 0.6, vadMinSilenceDurationMs: 300 });

    expect(on).toEqual(
      expect.arrayContaining(['--vad', '--vad-threshold', '0.6', '--vad-min-silence-duration-ms', '300'])
    );

    for (const off of [command({ vad: false, vadThreshold: 0.6 }), command({})]) {
      expect(off).not.toContain('--vad');
    }

    for (const rendered of [on, command({ vad: false }), command({})]) {
      expect(rendered[rendered.indexOf('--vad-model') + 1]).toBe('/app/models/for-tests-silero-v6.2.0-ggml.bin');
    }
  });

  it('runs the server itself, so the arguments never pass through a shell', () => {
    const specification = renderContainer(whisperCppDefinition, input);

    expect(specification.entrypoint).toEqual(['whisper-server']);
    expect(specification.command.slice(0, 2)).toEqual(['--model', '/models/ggml-large-v3.bin']);
  });

  it('serves transcription at the path passthrough relays to, converting any upload', () => {
    const command = renderContainer(whisperCppDefinition, input).command;

    expect(command).toContain('--convert');
    expect(command[command.indexOf('--inference-path') + 1]).toBe(
      whisperCppDefinition.operations[BackendOperation.TRANSCRIPTION]?.path
    );
  });

  it('passes the probe once the model is loaded, and not while it loads', () => {
    const probe = whisperCppDefinition.readiness.probe;

    expect(readinessPasses(probe, { status: 200, body: { status: 'ok' } })).toBe(true);
    expect(readinessPasses(probe, { status: 503, body: { status: 'loading model' } })).toBe(false);
  });

  it('sizes Whisper large to the published fp16 figure, so two fit in 12 GiB from the first start', () => {
    const estimate = backendFor(whisperCppDefinition.id).sizeVram({
      model: buildEstimatedModel({ sizeBytes: 3_095_033_483 }),
      companions: [],
      configuration: {},
      deviceCount: 1,
      devices: [{ deviceKey: GPU, totalBytes: 12 * GIB }],
    }).estimate;

    expect(estimate.computed).toBe(true);

    const total = estimate.computed ? estimate.totalBytes : 0;

    expect(total / 1e9).toBeCloseTo(4.5, 1);
    expect(2 * total).toBeLessThan(12 * GIB);
  });
});
