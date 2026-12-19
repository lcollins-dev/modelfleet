import { describe, expect, it } from 'vitest';

import { ResponseRequest } from './response';

describe('ResponseRequest', () => {
  it('carries tools, input items and a parameter it does not model through untouched', () => {
    const request = {
      model: 'chat-8b',
      input: [
        { role: 'user', content: [{ type: 'input_text', text: 'What is the weather in Paris?' }] },
        { type: 'function_call', call_id: 'call_1', name: 'get_weather', arguments: '{"city":"Paris"}' },
        { type: 'function_call_output', call_id: 'call_1', output: '18C' },
      ],
      tools: [{ type: 'function', name: 'get_weather', parameters: { type: 'object', properties: {} } }],
      max_output_tokens: 64,
      my_own_parameter: 'kept',
    };

    expect(ResponseRequest.parse(request)).toEqual(request);
  });

  it('accepts null for each optional field, as the OpenAI clients may send', () => {
    const request = {
      model: 'chat-8b',
      input: 'Hello',
      stream: null,
      previous_response_id: null,
      conversation: null,
      background: null,
      store: null,
    };

    expect(ResponseRequest.parse(request)).toEqual(request);
  });

  it('rejects a request naming no model, or no input', () => {
    expect(ResponseRequest.safeParse({ input: 'Hello' }).success).toBe(false);
    expect(ResponseRequest.safeParse({ model: 'chat-8b' }).success).toBe(false);
  });
});
