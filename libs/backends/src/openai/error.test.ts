import { describe, expect, it } from 'vitest';

import { OpenAiErrorType, openAiError, OpenAiError, errorTypeForStatus } from './error';

describe('openAiError', () => {
  it('builds an OpenAI-shaped error, not the management envelope', () => {
    expect(openAiError(OpenAiErrorType.SERVER, 'No instance is ready')).toEqual({
      error: { type: 'server_error', message: 'No instance is ready', param: null, code: null },
    });
  });

  it('names the parameter and code where it has them', () => {
    const error = openAiError(OpenAiErrorType.INVALID_REQUEST, 'Unknown model', {
      param: 'model',
      code: 'model_not_found',
    });

    expect(error.error).toMatchObject({ param: 'model', code: 'model_not_found' });
  });
});

describe('errorTypeForStatus', () => {
  it('names the type each status stands for', () => {
    expect(errorTypeForStatus(400)).toBe(OpenAiErrorType.INVALID_REQUEST);
    expect(errorTypeForStatus(401)).toBe(OpenAiErrorType.AUTHENTICATION);
    expect(errorTypeForStatus(403)).toBe(OpenAiErrorType.PERMISSION);
    expect(errorTypeForStatus(404)).toBe(OpenAiErrorType.NOT_FOUND);
    expect(errorTypeForStatus(429)).toBe(OpenAiErrorType.RATE_LIMIT);
  });

  it('falls back to a server error for a status it does not name', () => {
    expect(errorTypeForStatus(503)).toBe(OpenAiErrorType.SERVER);
    expect(errorTypeForStatus(418)).toBe(OpenAiErrorType.SERVER);
  });
});

describe('OpenAiError', () => {
  it('parses a backend error carrying a type it does not name', () => {
    const body = { error: { message: 'Slot unavailable', type: 'server_overloaded' } };

    expect(OpenAiError.parse(body)).toEqual(body);
  });

  it('rejects a body with no error', () => {
    expect(OpenAiError.safeParse({ statusCode: 500, message: 'Internal server error' }).success).toBe(false);
  });
});
