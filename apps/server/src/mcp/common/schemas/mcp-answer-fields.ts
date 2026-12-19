import { z } from 'zod';

/**
 * No defaults or transforms in an answer schema, so a read typed against its input still fills every field, and the
 * JSON Schema listed to clients matches what is sent.
 */
export class McpAnswerFields {
  page<Row extends z.ZodType>(row: Row) {
    return z.object({ page: z.number(), pages: z.number(), total: z.number(), rows: z.array(row) });
  }

  date() {
    return z.string().nullable();
  }

  gib() {
    return z.number().nullable();
  }
}
