import { describe, expect, it } from 'vitest';

import { McpFormat } from './mcp-format';

const ESC = '\u001b';

describe('McpFormat', () => {
  const format = new McpFormat();

  it('totals values, or answers null where any is unknown', () => {
    expect(format.total([1, 2, 3])).toBe(6);
    expect(format.total([1, null])).toBeNull();
    expect(format.total([])).toBe(0);
  });

  it.each([
    [`${ESC}[1;32mINFO${ESC}[0m ready`, 'INFO ready'],
    [`${ESC}]0;title\u0007after`, 'after'],
    [`${ESC}]8;;https://example.com${ESC}\\link${ESC}]8;;${ESC}\\`, 'link'],
    [`bell\u0007 and\rreturn\u0000`, 'bell andreturn'],
    ['tab\tand\nnewline', 'tab\tand\nnewline'],
    [`cut off ${ESC}[1;3`, 'cut off '],
    [`lone ${ESC}`, 'lone '],
  ])('reads %j as plain %j', (text, plain) => {
    expect(format.plain(text)).toBe(plain);
  });
});
