import { describe, expect, it } from 'vitest';

import { llamaCppDefinition } from '../../backends/llama-cpp/definition';
import { vllmOmniDefinition } from '../../backends/vllm-omni/definition';
import { DEFAULT_START_TIMEOUT_SECONDS } from '../../configuration';
import { ReadinessProbe, ProbeMethod, readinessPasses, startTimeoutSeconds } from './readiness';

const statusOnly: ReadinessProbe = {
  method: ProbeMethod.GET,
  path: '/health',
  passStatuses: [200],
};

const withBody: ReadinessProbe = {
  ...statusOnly,
  body: { path: 'state.phase', equals: 'ready' },
};

describe('readinessPasses', () => {
  it('passes on a status the probe accepts', () => {
    expect(readinessPasses(statusOnly, { status: 200, body: undefined })).toBe(true);
  });

  it('fails on any other status', () => {
    expect(readinessPasses(statusOnly, { status: 503, body: { status: 'loading' } })).toBe(false);
  });

  it('reads the expected value down a dotted path', () => {
    expect(readinessPasses(withBody, { status: 200, body: { state: { phase: 'ready' } } })).toBe(true);
  });

  it('fails where the body carries another value', () => {
    expect(readinessPasses(withBody, { status: 200, body: { state: { phase: 'loading' } } })).toBe(false);
  });

  it('fails where the path is missing rather than reading through it', () => {
    expect(readinessPasses(withBody, { status: 200, body: { state: null } })).toBe(false);
  });

  it('fails on a body that is not an object', () => {
    expect(readinessPasses(withBody, { status: 200, body: 'ready' })).toBe(false);
  });

  it('ignores the body where the probe expects none', () => {
    expect(readinessPasses(statusOnly, { status: 200, body: { state: { phase: 'loading' } } })).toBe(true);
  });
});

describe('startTimeoutSeconds', () => {
  it("takes the document's value, else the declared default", () => {
    expect(startTimeoutSeconds(vllmOmniDefinition.declaration, { startTimeoutSeconds: 1200 })).toBe(1200);
    expect(startTimeoutSeconds(vllmOmniDefinition.declaration, {})).toBe(900);
    expect(startTimeoutSeconds(llamaCppDefinition.declaration, {})).toBe(DEFAULT_START_TIMEOUT_SECONDS);
  });

  it('takes the shared default where the document clears it, whatever the backend declares', () => {
    expect(startTimeoutSeconds(vllmOmniDefinition.declaration, { startTimeoutSeconds: null })).toBe(
      DEFAULT_START_TIMEOUT_SECONDS
    );
  });
});
