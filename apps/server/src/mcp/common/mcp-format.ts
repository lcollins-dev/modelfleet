import { Injectable } from '@nestjs/common';

import { IMcpPage } from './types/mcp-page';

const BYTES_PER_GIB = 1024 ** 3;
const TEXT_MAX_LENGTH = 500;
const CUT_MARK = '...';

const ESC = 0x1b;
const BEL = 0x07;
const DEL = 0x7f;
const TAB = 0x09;
const NEWLINE = 0x0a;
const SPACE = 0x20;
const C1_START = 0x80;
const C1_END = 0x9f;

/** The byte after `ESC` that opens a control sequence, which runs to a byte from `@` to `~`. */
const CSI_OPENER = '[';

/** The bytes after `ESC` that open a string, which runs to `BEL` or to `ESC \`. */
const STRING_OPENERS = new Set([']', 'P', 'X', '^', '_']);

const CSI_FINAL_START = 0x40;
const CSI_FINAL_END = 0x7e;

@Injectable()
export class McpFormat {
  gib(bytes: number | null | undefined): number | null {
    if (bytes === null || bytes === undefined) {
      return null;
    }

    return Math.round((bytes / BYTES_PER_GIB) * 10) / 10;
  }

  date(date: Date | null | undefined): string | null {
    return date === null || date === undefined ? null : date.toISOString();
  }

  text(text: string | null | undefined, maxLength = TEXT_MAX_LENGTH): string | null {
    if (text === null || text === undefined) {
      return null;
    }

    return text.length > maxLength ? `${text.slice(0, maxLength)}${CUT_MARK}` : text;
  }

  page<Row>(rows: Row[], total: number, page: number, pageSize: number): IMcpPage<Row> {
    return { page, pages: Math.ceil(total / pageSize), total, rows };
  }

  /** Null where any part is unknown, so a partial sum is never read as the whole. */
  total(values: (number | null)[]): number | null {
    let total = 0;

    for (const value of values) {
      if (value === null) {
        return null;
      }

      total += value;
    }

    return total;
  }

  /** Terminal colours and cursor moves taken out, and every control character but tab and newline. */
  plain(text: string): string {
    const kept: string[] = [];
    let index = 0;

    while (index < text.length) {
      const code = text.charCodeAt(index);

      if (code === ESC) {
        index = this.afterEscape(text, index);
      } else if (this.isControl(code)) {
        index++;
      } else {
        kept.push(text[index]);
        index++;
      }
    }

    return kept.join('');
  }

  private afterEscape(text: string, start: number): number {
    const opener = text[start + 1];

    if (opener === CSI_OPENER) {
      let index = start + 2;

      while (index < text.length) {
        const code = text.charCodeAt(index);

        index++;

        if (code >= CSI_FINAL_START && code <= CSI_FINAL_END) {
          break;
        }
      }

      return index;
    }

    if (STRING_OPENERS.has(opener)) {
      let index = start + 2;

      while (index < text.length) {
        const code = text.charCodeAt(index);

        if (code === BEL) {
          return index + 1;
        }

        if (code === ESC && text[index + 1] === '\\') {
          return index + 2;
        }

        index++;
      }

      return index;
    }

    return Math.min(start + 2, text.length);
  }

  private isControl(code: number): boolean {
    return (code < SPACE && code !== TAB && code !== NEWLINE) || code === DEL || (code >= C1_START && code <= C1_END);
  }
}
