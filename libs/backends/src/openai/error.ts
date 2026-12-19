import { z } from 'zod';

/** OpenAI's own types. A backend sending another is relayed with that type as written. */
export enum OpenAiErrorType {
  INVALID_REQUEST = 'invalid_request_error',
  AUTHENTICATION = 'authentication_error',
  PERMISSION = 'permission_error',
  NOT_FOUND = 'not_found_error',
  RATE_LIMIT = 'rate_limit_error',
  SERVER = 'server_error',
}

export const OpenAiErrorBody = z.looseObject({
  message: z.string(),
  type: z.string(),
  param: z.string().nullish(),
  code: z.union([z.string(), z.number(), z.null()]).optional(),
});
export type OpenAiErrorBody = z.infer<typeof OpenAiErrorBody>;

export const OpenAiError = z.looseObject({ error: OpenAiErrorBody });
export type OpenAiError = z.infer<typeof OpenAiError>;

export function openAiError(
  type: OpenAiErrorType,
  message: string,
  details: { param?: string; code?: string | number } = {}
): OpenAiError {
  return { error: { type, message, param: details.param ?? null, code: details.code ?? null } };
}

/** The type to name where a backend failed without an error body of its own, so the status is all there is. */
export function errorTypeForStatus(status: number): OpenAiErrorType {
  switch (status) {
    case 400:
      return OpenAiErrorType.INVALID_REQUEST;

    case 401:
      return OpenAiErrorType.AUTHENTICATION;

    case 403:
      return OpenAiErrorType.PERMISSION;

    case 404:
      return OpenAiErrorType.NOT_FOUND;

    case 429:
      return OpenAiErrorType.RATE_LIMIT;

    default:
      return OpenAiErrorType.SERVER;
  }
}
