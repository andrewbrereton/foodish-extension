/**
 * Incremental reader for a large JSON object with one big array-valued key, such as the
 * snapshot (`{"contractVersion":1,"version":7,…,"records":[{…},{…},…]}`), issue #41.
 *
 * Text arrives in chunks. Each element of the array under `arrayKey` is handed to `onItem` as
 * soon as it is complete, and every other top-level value is collected in `fields`. Only the
 * value currently being read is buffered, so memory stays at about one record however long
 * the array is.
 *
 * It only finds where each value starts and ends (tracking strings, escapes and bracket
 * depth); JSON.parse then validates each value. It is a splitter, not an interpreter: the
 * data it reads is never executed. Malformed input throws JsonStreamError.
 */

export class JsonStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JsonStreamError';
  }
}

type State =
  | 'start' // before the opening {
  | 'firstKey' // after {: a key or }
  | 'key' // after ,: a key
  | 'colon'
  | 'value' // start of a top-level value
  | 'afterValue' // , or }
  | 'firstItem' // after [: an element or ]
  | 'item' // after , in the array: an element
  | 'afterItem' // , or ]
  | 'end'; // after the closing }

/** What the current scan is reading. */
type Target = 'key' | 'value' | 'item';

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const COLON = 0x3a;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;

function isWhitespace(c: number): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

export class JsonObjectStream {
  /** Every top-level value except the streamed array, parsed. No prototype, so a
   * `__proto__` key is just a key. */
  readonly fields: Record<string, unknown> = Object.create(null);
  /** True once the streamed array has been read completely. */
  sawArray = false;

  private state: State = 'start';
  private key = '';
  // The value being scanned: its text so far, and where the scanner is inside it.
  private target: Target | null = null;
  private parts: string[] = [];
  private depth = 0;
  private inString = false;
  private escape = false;
  private primitive = false;

  constructor(
    private readonly arrayKey: string,
    private readonly onItem: (item: unknown) => void,
  ) {}

  /** Feed the next chunk of text. */
  push(chunk: string): void {
    const n = chunk.length;
    let i = 0;
    while (i < n) {
      if (this.target) {
        i = this.scan(chunk, i);
        continue;
      }
      const c = chunk.charCodeAt(i);
      if (isWhitespace(c)) {
        i++;
        continue;
      }
      switch (this.state) {
        case 'start':
          this.expect(c, OPEN_BRACE);
          this.state = 'firstKey';
          i++;
          break;
        case 'firstKey':
        case 'key':
          if (c === CLOSE_BRACE && this.state === 'firstKey') {
            this.state = 'end';
            i++;
          } else {
            this.expect(c, QUOTE);
            this.begin('key', c);
          }
          break;
        case 'colon':
          this.expect(c, COLON);
          this.state = 'value';
          i++;
          break;
        case 'value':
          if (this.key === this.arrayKey) {
            if (this.sawArray) throw new JsonStreamError(`duplicate key "${this.arrayKey}"`);
            this.expect(c, OPEN_BRACKET);
            this.state = 'firstItem';
            i++;
          } else {
            this.begin('value', c);
          }
          break;
        case 'afterValue':
          if (c === COMMA) this.state = 'key';
          else {
            this.expect(c, CLOSE_BRACE);
            this.state = 'end';
          }
          i++;
          break;
        case 'firstItem':
        case 'item':
          if (c === CLOSE_BRACKET && this.state === 'firstItem') {
            this.sawArray = true;
            this.state = 'afterValue';
            i++;
          } else {
            this.begin('item', c);
          }
          break;
        case 'afterItem':
          if (c === COMMA) this.state = 'item';
          else {
            this.expect(c, CLOSE_BRACKET);
            this.sawArray = true;
            this.state = 'afterValue';
          }
          i++;
          break;
        case 'end':
          throw new JsonStreamError('unexpected text after the end of the object');
      }
    }
  }

  /** Call after the last chunk. Throws if the object is incomplete. */
  end(): void {
    if (this.state !== 'end' || this.target) throw new JsonStreamError('unexpected end of input');
  }

  private expect(c: number, want: number): void {
    if (c !== want) {
      throw new JsonStreamError(
        `expected "${String.fromCharCode(want)}" but found "${String.fromCharCode(c)}"`,
      );
    }
  }

  /** Start scanning a value whose first character is `c` (not consumed here). */
  private begin(target: Target, c: number): void {
    this.target = target;
    this.parts = [];
    this.depth = 0;
    this.inString = false;
    this.escape = false;
    this.primitive = c !== QUOTE && c !== OPEN_BRACE && c !== OPEN_BRACKET;
  }

  /** Scan from `start` until the current value ends or the chunk runs out; returns the index. */
  private scan(chunk: string, start: number): number {
    const n = chunk.length;
    for (let i = start; i < n; i++) {
      const c = chunk.charCodeAt(i);
      if (this.inString) {
        if (this.escape) this.escape = false;
        else if (c === BACKSLASH) this.escape = true;
        else if (c === QUOTE) {
          this.inString = false;
          if (this.depth === 0) return this.complete(chunk, start, i + 1);
        }
      } else if (this.primitive) {
        if (isWhitespace(c) || c === COMMA || c === CLOSE_BRACE || c === CLOSE_BRACKET) {
          return this.complete(chunk, start, i);
        }
      } else if (c === QUOTE) {
        this.inString = true;
      } else if (c === OPEN_BRACE || c === OPEN_BRACKET) {
        this.depth++;
      } else if (c === CLOSE_BRACE || c === CLOSE_BRACKET) {
        this.depth--;
        if (this.depth === 0) return this.complete(chunk, start, i + 1);
      }
    }
    this.parts.push(chunk.slice(start));
    return n;
  }

  private complete(chunk: string, start: number, stop: number): number {
    this.parts.push(chunk.slice(start, stop));
    const text = this.parts.join('');
    const target = this.target;
    this.parts = [];
    this.target = null;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new JsonStreamError(`invalid JSON value near ${JSON.stringify(text.slice(0, 40))}`);
    }
    if (target === 'key') {
      this.key = value as string;
      this.state = 'colon';
    } else if (target === 'value') {
      this.fields[this.key] = value;
      this.state = 'afterValue';
    } else {
      this.onItem(value);
      this.state = 'afterItem';
    }
    return stop;
  }
}
