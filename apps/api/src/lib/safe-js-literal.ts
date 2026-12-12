/**
 * Strict, non-executing recursive-descent parser for JS/JSON data literals
 * (such as `PAPER_TEXTS = [...]` or `EMBEDDED_BANK = {...}` embedded in legacy HTML).
 *
 * Replaces `node:vm` completely: zero code execution, rejects function calls,
 * identifiers, template interpolation, and excessive nesting.
 */

const MAX_NESTING_DEPTH = 64;

class SafeLiteralParser {
  private readonly src: string;
  private pos = 0;
  private depth = 0;

  constructor(src: string) {
    this.src = src;
  }

  parse(): unknown {
    this.skipWhitespaceAndComments();
    const value = this.parseValue();
    this.skipWhitespaceAndComments();
    if (this.pos < this.src.length) {
      if (this.src[this.pos] === ';') {
        this.pos++;
        this.skipWhitespaceAndComments();
      }
      if (this.pos < this.src.length) {
        throw new SyntaxError(`Unexpected trailing character '${this.src[this.pos]}' at position ${this.pos}`);
      }
    }
    return value;
  }

  private skipWhitespaceAndComments(): void {
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos]!;
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\uFEFF') {
        this.pos++;
        continue;
      }
      if (ch === '/' && this.src[this.pos + 1] === '/') {
        this.pos += 2;
        while (this.pos < this.src.length && this.src[this.pos] !== '\n') {
          this.pos++;
        }
        continue;
      }
      if (ch === '/' && this.src[this.pos + 1] === '*') {
        this.pos += 2;
        const end = this.src.indexOf('*/', this.pos);
        if (end === -1) {
          throw new SyntaxError('Unterminated block comment in data literal');
        }
        this.pos = end + 2;
        continue;
      }
      break;
    }
  }

  private parseValue(): unknown {
    this.skipWhitespaceAndComments();
    if (this.pos >= this.src.length) {
      throw new SyntaxError('Unexpected end of input in data literal');
    }

    const ch = this.src[this.pos]!;
    if (ch === '{') return this.parseObject();
    if (ch === '[') return this.parseArray();
    if (ch === '"' || ch === "'" || ch === '`') return this.parseString(ch);
    if (ch === '-' || ch === '+' || ch === '.' || (ch >= '0' && ch <= '9')) {
      return this.parseNumber();
    }

    const ident = this.readIdentifier();
    if (ident === 'true') return true;
    if (ident === 'false') return false;
    if (ident === 'null') return null;
    if (ident === 'undefined') return undefined;

    throw new SyntaxError(
      ident
        ? `Disallowed identifier '${ident}' in data literal at position ${this.pos}`
        : `Unexpected character '${ch}' at position ${this.pos}`
    );
  }

  private parseObject(): Record<string, unknown> {
    if (this.depth >= MAX_NESTING_DEPTH) {
      throw new SyntaxError(`Maximum nesting depth (${MAX_NESTING_DEPTH}) exceeded`);
    }
    this.depth++;
    this.pos++; // consume '{'
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;

    try {
      while (true) {
        this.skipWhitespaceAndComments();
        if (this.pos >= this.src.length) {
          throw new SyntaxError('Unterminated object literal');
        }
        if (this.src[this.pos] === '}') {
          this.pos++;
          return out;
        }

        const key = this.parseObjectKey();
        this.skipWhitespaceAndComments();
        if (this.src[this.pos] !== ':') {
          throw new SyntaxError(`Expected ':' after key '${key}' at position ${this.pos}`);
        }
        this.pos++; // consume ':'

        const value = this.parseValue();
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          Object.defineProperty(out, key, {
            value,
            writable: true,
            enumerable: true,
            configurable: true
          });
        } else if (value !== undefined) {
          out[key] = value;
        }

        this.skipWhitespaceAndComments();
        const next = this.src[this.pos];
        if (next === ',') {
          this.pos++;
          continue;
        }
        if (next === '}') {
          this.pos++;
          return out;
        }
        throw new SyntaxError(`Expected ',' or '}' in object at position ${this.pos}`);
      }
    } finally {
      this.depth--;
    }
  }

  private parseObjectKey(): string {
    const ch = this.src[this.pos];
    if (ch === '"' || ch === "'") {
      return this.parseString(ch);
    }
    if (ch && ((ch >= '0' && ch <= '9') || ch === '.')) {
      return String(this.parseNumber());
    }
    const ident = this.readIdentifier();
    if (!ident) {
      throw new SyntaxError(`Expected object property name at position ${this.pos}`);
    }
    return ident;
  }

  private parseArray(): unknown[] {
    if (this.depth >= MAX_NESTING_DEPTH) {
      throw new SyntaxError(`Maximum nesting depth (${MAX_NESTING_DEPTH}) exceeded`);
    }
    this.depth++;
    this.pos++; // consume '['
    const out: unknown[] = [];

    try {
      while (true) {
        this.skipWhitespaceAndComments();
        if (this.pos >= this.src.length) {
          throw new SyntaxError('Unterminated array literal');
        }
        if (this.src[this.pos] === ']') {
          this.pos++;
          return out;
        }
        if (this.src[this.pos] === ',') {
          this.pos++;
          out.push(null);
          continue;
        }

        const value = this.parseValue();
        out.push(value === undefined ? null : value);

        this.skipWhitespaceAndComments();
        const next = this.src[this.pos];
        if (next === ',') {
          this.pos++;
          continue;
        }
        if (next === ']') {
          this.pos++;
          return out;
        }
        throw new SyntaxError(`Expected ',' or ']' in array at position ${this.pos}`);
      }
    } finally {
      this.depth--;
    }
  }

  private parseString(quote: string): string {
    this.pos++; // consume opening quote
    let result = '';
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos]!;
      if (quote === '`' && ch === '$' && this.src[this.pos + 1] === '{') {
        throw new SyntaxError('Template interpolation ${...} is disallowed in data literal');
      }
      if (ch === quote) {
        this.pos++;
        return result;
      }
      if (ch === '\\') {
        this.pos++;
        if (this.pos >= this.src.length) {
          throw new SyntaxError('Unterminated string escape');
        }
        const esc = this.src[this.pos]!;
        this.pos++;
        switch (esc) {
          case 'n':
            result += '\n';
            break;
          case 'r':
            result += '\r';
            break;
          case 't':
            result += '\t';
            break;
          case 'b':
            result += '\b';
            break;
          case 'f':
            result += '\f';
            break;
          case 'v':
            result += '\v';
            break;
          case '0':
            result += '\0';
            break;
          case '\\':
          case "'":
          case '"':
          case '`':
          case '/':
            result += esc;
            break;
          case '\n':
            break;
          case '\r':
            if (this.src[this.pos] === '\n') this.pos++;
            break;
          case 'x': {
            const hex = this.src.slice(this.pos, this.pos + 2);
            if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
              throw new SyntaxError(`Invalid \\x escape at position ${this.pos}`);
            }
            this.pos += 2;
            result += String.fromCharCode(Number.parseInt(hex, 16));
            break;
          }
          case 'u': {
            if (this.src[this.pos] === '{') {
              const closeBrace = this.src.indexOf('}', this.pos + 1);
              if (closeBrace === -1) {
                throw new SyntaxError('Unterminated \\u{...} escape');
              }
              const hex = this.src.slice(this.pos + 1, closeBrace);
              if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) {
                throw new SyntaxError(`Invalid \\u{${hex}} escape`);
              }
              const cp = Number.parseInt(hex, 16);
              if (cp > 0x10ffff) {
                throw new SyntaxError(`Unicode code point out of range: ${hex}`);
              }
              this.pos = closeBrace + 1;
              result += String.fromCodePoint(cp);
            } else {
              const hex = this.src.slice(this.pos, this.pos + 4);
              if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
                throw new SyntaxError(`Invalid \\u escape at position ${this.pos}`);
              }
              this.pos += 4;
              result += String.fromCharCode(Number.parseInt(hex, 16));
            }
            break;
          }
          default:
            result += esc;
            break;
        }
        continue;
      }
      result += ch;
      this.pos++;
    }
    throw new SyntaxError('Unterminated string literal');
  }

  private parseNumber(): number {
    const start = this.pos;
    if (this.src[this.pos] === '-' || this.src[this.pos] === '+') {
      this.pos++;
    }
    if (
      this.src[this.pos] === '0' &&
      (this.src[this.pos + 1] === 'x' || this.src[this.pos + 1] === 'X')
    ) {
      this.pos += 2;
      while (this.pos < this.src.length && /[0-9a-fA-F]/.test(this.src[this.pos]!)) {
        this.pos++;
      }
      const rawHex = this.src.slice(start, this.pos);
      const val = Number(rawHex);
      if (!Number.isFinite(val)) {
        throw new SyntaxError(`Invalid hex number literal '${rawHex}'`);
      }
      return val;
    }

    while (this.pos < this.src.length && /[0-9]/.test(this.src[this.pos]!)) {
      this.pos++;
    }
    if (this.src[this.pos] === '.') {
      this.pos++;
      while (this.pos < this.src.length && /[0-9]/.test(this.src[this.pos]!)) {
        this.pos++;
      }
    }
    if (this.src[this.pos] === 'e' || this.src[this.pos] === 'E') {
      this.pos++;
      if (this.src[this.pos] === '+' || this.src[this.pos] === '-') {
        this.pos++;
      }
      const expStart = this.pos;
      while (this.pos < this.src.length && /[0-9]/.test(this.src[this.pos]!)) {
        this.pos++;
      }
      if (this.pos === expStart) {
        throw new SyntaxError(`Invalid exponent in number at position ${start}`);
      }
    }

    const raw = this.src.slice(start, this.pos);
    const val = Number(raw);
    if (!raw || raw === '-' || raw === '+' || raw === '.' || !Number.isFinite(val)) {
      throw new SyntaxError(`Invalid number literal '${raw}' at position ${start}`);
    }
    return val;
  }

  private readIdentifier(): string {
    const start = this.pos;
    const first = this.src[this.pos];
    if (!first || !/[A-Za-z_$]/.test(first)) return '';
    this.pos++;
    while (this.pos < this.src.length && /[A-Za-z0-9_$]/.test(this.src[this.pos]!)) {
      this.pos++;
    }
    return this.src.slice(start, this.pos);
  }
}

export function parseJsDataLiteral(source: string): unknown {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new SyntaxError('Empty data literal');
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return new SafeLiteralParser(trimmed).parse();
  }
}
