import { describe, expect, it } from 'vitest';

import { BackendId, ENVIRONMENT_FIELD, EXTRA_FLAGS_FIELD } from '@libs/backends';

import { REDACTED } from './configuration-redactor';
import { RedactedEdits } from './redacted-edits';
import { issuePathsFrom } from '@/test/validation';

const STORED_SECRET = 'hf_stored_secret_value';

describe('RedactedEdits', () => {
  const edits = new RedactedEdits();

  it('sets a value and removes a key sent as null', () => {
    expect(
      edits.toDocumentEdits(BackendId.LLAMA_CPP, { threads: 8, image: null }, { image: 'llama:latest' }, {})
    ).toEqual({
      threads: 8,
      image: undefined,
    });
  });

  it('keeps the stored value of an environment variable sent as redacted, and sets the rest', () => {
    const stored = { [ENVIRONMENT_FIELD]: { HF_TOKEN: STORED_SECRET, LOG: 'info' } };

    expect(
      edits.toDocumentEdits(
        BackendId.LLAMA_CPP,
        { [ENVIRONMENT_FIELD]: { HF_TOKEN: REDACTED, LOG: 'debug', NEW: 'x' } },
        stored,
        {}
      )
    ).toEqual({ [ENVIRONMENT_FIELD]: { HF_TOKEN: STORED_SECRET, LOG: 'debug', NEW: 'x' } });
  });

  it('replaces the whole environment, so a stored variable left out is removed', () => {
    const stored = { [ENVIRONMENT_FIELD]: { HF_TOKEN: STORED_SECRET, LOG: 'info' } };

    expect(edits.toDocumentEdits(BackendId.LLAMA_CPP, { [ENVIRONMENT_FIELD]: { LOG: 'debug' } }, stored, {})).toEqual({
      [ENVIRONMENT_FIELD]: { LOG: 'debug' },
    });
  });

  it('leaves out a redacted variable the document does not hold, so the one it inherits still applies', () => {
    const inherited = { [ENVIRONMENT_FIELD]: { HF_TOKEN: STORED_SECRET } };

    expect(
      edits.toDocumentEdits(
        BackendId.LLAMA_CPP,
        { [ENVIRONMENT_FIELD]: { HF_TOKEN: REDACTED, LOG: 'debug' } },
        {},
        inherited
      )
    ).toEqual({ [ENVIRONMENT_FIELD]: { LOG: 'debug' } });
  });

  it('refuses a redacted variable that neither the document nor its preset holds, rather than drop it unseen', async () => {
    expect(
      await issuePathsFrom(() =>
        edits.toDocumentEdits(BackendId.LLAMA_CPP, { [ENVIRONMENT_FIELD]: { HF_TOKEN: REDACTED } }, {}, {})
      )
    ).toEqual([`${ENVIRONMENT_FIELD}.HF_TOKEN`]);
  });

  it('leaves a whole environment sent as redacted as it is', () => {
    expect(edits.toDocumentEdits(BackendId.LLAMA_CPP, { [ENVIRONMENT_FIELD]: REDACTED, threads: 8 }, {}, {})).toEqual({
      threads: 8,
    });
  });

  it('refuses redacted anywhere else, naming each place it was sent', async () => {
    expect(
      await issuePathsFrom(() =>
        edits.toDocumentEdits(
          BackendId.LLAMA_CPP,
          {
            apiKey: REDACTED,
            [EXTRA_FLAGS_FIELD]: [`--api-key ${REDACTED}`],
            nested: { token: REDACTED },
            [ENVIRONMENT_FIELD]: { LOG: `x${REDACTED}` },
          },
          {},
          {}
        )
      )
    ).toEqual(['apiKey', EXTRA_FLAGS_FIELD, 'nested.token', `${ENVIRONMENT_FIELD}.LOG`]);
  });

  it('refuses a redacted environment where no backend says which key is the environment', async () => {
    expect(
      await issuePathsFrom(() => edits.toDocumentEdits(null, { [ENVIRONMENT_FIELD]: { HF_TOKEN: REDACTED } }, {}, {}))
    ).toEqual([`${ENVIRONMENT_FIELD}.HF_TOKEN`]);
  });
});
