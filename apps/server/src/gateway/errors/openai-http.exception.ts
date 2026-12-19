import { HttpException, HttpStatus } from '@nestjs/common';

import { OpenAiError } from '@libs/backends/openai';

/** Nest serialises an object response body verbatim, so the OpenAI shape survives the filter above it. */
export class OpenAiHttpException extends HttpException {
  constructor(status: HttpStatus, body: OpenAiError) {
    super(body, status);
  }
}
