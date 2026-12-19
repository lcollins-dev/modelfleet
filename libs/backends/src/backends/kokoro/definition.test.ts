import { describe, expect, it } from 'vitest';

import { BackendId } from '../../backend-id';
import { ENVIRONMENT_FIELD, validateConfiguration } from '../../configuration';
import { GIB, readinessPasses } from '../../definition';
import { backendFor, renderContainer } from '../../runtime';
import { buildBackendInput } from '../../test/backend-input.factory';
import { buildEstimatedModel } from '../../test/container.factory';
import { kokoroDefinition } from './definition';

const GPU = 'GPU-11111111-2222-3333-4444-555555555555';

const input = buildBackendInput(BackendId.KOKORO);

describe('kokoroDefinition', () => {
  it('keeps automatic unloading off, so the ledger figure holds while idle', () => {
    expect(renderContainer(kokoroDefinition, input).environment.MODEL_AUTO_UNLOAD_TIMEOUT_SECONDS).toBe('0');
  });

  it('reads the weights from the mount rather than fetching them', () => {
    const environment = renderContainer(kokoroDefinition, input).environment;

    expect(environment.DOWNLOAD_MODEL).toBe('false');
    expect(environment.MODEL_DIR).toBe(kokoroDefinition.modelMount);
    expect(kokoroDefinition.weightsName).toBe('v1_0');
  });

  it('writes each set field into its variable', () => {
    const environment = renderContainer(kokoroDefinition, {
      ...input,
      configuration: {
        defaultVoice: 'bm_george',
        defaultLanguage: 'b',
        volumeMultiplier: 1.5,
        textNormalization: true,
        logLevel: 'WARNING',
      },
    }).environment;

    expect(environment).toMatchObject({
      DEFAULT_VOICE: 'bm_george',
      DEFAULT_VOICE_CODE: 'b',
      DEFAULT_VOLUME_MULTIPLIER: '1.5',
      ADVANCED_TEXT_NORMALIZATION: 'true',
      API_LOG_LEVEL: 'WARNING',
    });
  });

  it('writes text normalisation turned off as false, since the server defaults it on', () => {
    const environment = renderContainer(kokoroDefinition, {
      ...input,
      configuration: { textNormalization: false },
    }).environment;

    expect(environment.ADVANCED_TEXT_NORMALIZATION).toBe('false');
  });

  it('writes no variable for a field left unset with no default', () => {
    const environment = renderContainer(kokoroDefinition, input).environment;

    expect(Object.keys(environment).sort()).toEqual([
      'API_LOG_LEVEL',
      'DOWNLOAD_MODEL',
      'MODEL_AUTO_UNLOAD_TIMEOUT_SECONDS',
      'MODEL_DIR',
      'PORT',
    ]);
  });

  it.each(['API_KEYS', 'HOST', 'VOICES_DIR', 'MODEL_DIR', 'DEFAULT_VOICE'])(
    'refuses %s in the environment field, since it would break an instance or is set another way',
    name => {
      const issues = validateConfiguration(kokoroDefinition.declaration, {
        [ENVIRONMENT_FIELD]: { [name]: 'x' },
      }).issues;

      expect(issues.map(issue => issue.message)).toEqual([
        `environment.${name} is reserved by Modelfleet for this backend`,
      ]);
    }
  );

  it.each(['ENABLE_SSML', 'WEB_CONCURRENCY', 'ALLOW_DEV_UNLOAD'])(
    'accepts %s, which the definition neither sets nor refuses',
    name => {
      expect(
        validateConfiguration(kokoroDefinition.declaration, { [ENVIRONMENT_FIELD]: { [name]: '2' } }).issues
      ).toEqual([]);
    }
  );

  it('logs at INFO unless the document chooses otherwise, since DEBUG logs the text of every request', () => {
    expect(renderContainer(kokoroDefinition, input).environment.API_LOG_LEVEL).toBe('INFO');
  });

  it('refuses a language code the pipeline does not know', () => {
    expect(validateConfiguration(kokoroDefinition.declaration, { defaultLanguage: 'x' }).issues).toHaveLength(1);
  });

  it('passes the probe on a healthy answer alone', () => {
    const probe = kokoroDefinition.readiness.probe;

    expect(readinessPasses(probe, { status: 200, body: { status: 'healthy' } })).toBe(true);
    expect(readinessPasses(probe, { status: 200, body: undefined })).toBe(false);
  });

  it('sizes the published checkpoint inside its 3-4 GB peak, so two fit in 8 GiB from the first start', () => {
    const estimate = backendFor(kokoroDefinition.id).sizeVram({
      model: buildEstimatedModel({ sizeBytes: 327_212_226 }),
      companions: [],
      configuration: {},
      deviceCount: 1,
      devices: [{ deviceKey: GPU, totalBytes: 8 * GIB }],
    }).estimate;

    expect(estimate.computed).toBe(true);

    const total = estimate.computed ? estimate.totalBytes : 0;

    expect(total / 1e9).toBeGreaterThan(3);
    expect(total / 1e9).toBeLessThan(4);
    expect(2 * total).toBeLessThan(8 * GIB);
  });
});
