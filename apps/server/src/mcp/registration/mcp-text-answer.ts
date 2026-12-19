/** A tool answering with text declares this field in its output schema. */
export const TEXT_FIELD = 'output';

export class McpTextAnswer<Header extends object> {
  constructor(
    readonly header: Header,
    readonly text: string
  ) {}

  structured(): Header & Record<typeof TEXT_FIELD, string> {
    return { ...this.header, [TEXT_FIELD]: this.text };
  }
}
