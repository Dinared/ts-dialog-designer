/**
 * A small TypeScript tokenizer for syntax highlighting. It only has to colour short snippets (scripts,
 * conditions, examples), so it works token by token without parsing: template literals are coloured as one
 * string, and `/` is always an operator (no regex literals).
 */

export type TokenType =
  | "comment"
  | "string"
  | "number"
  | "keyword"
  | "literal"
  | "type"
  | "function"
  | "property"
  | "operator"
  | "scene"
  | "main"
  | "content"
  | "plain";

export interface Token {
  type: TokenType;
  text: string;
}

const KEYWORDS = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends finally for " +
    "function if import in instanceof new return super switch throw try typeof var void while with as " +
    "implements interface let package private protected public static yield async await of from type " +
    "keyof readonly declare namespace abstract satisfies is infer"
  ).split(" "),
);
const LITERALS = new Set(["true", "false", "null", "undefined", "this", "NaN", "Infinity"]);
/** Built-in type names that are lowercase. */
const TYPE_WORDS = new Set(["string", "number", "boolean", "any", "unknown", "never", "object", "symbol", "bigint"]);

const IDENT = /[A-Za-z_$][\w$]*/y;
const NUMBER = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d+)?)n?/y;
const OPERATOR = /[+\-*/%=!<>&|^~?:.,;()[\]{}]/;
/** An opening parenthesis right after a name (whitespace allowed): a call. Sticky, so it doesn't copy the text. */
const CALL = /\s*\(/y;
/** A dot right after a name (whitespace allowed): the name is an object being accessed. */
const MEMBER = /\s*\.(?!\.)/y;
/**
 * Names every dialogue export has in scope, coloured on their own when accessed (`scene.visits`, `Main.The`,
 * `Content.King`); the dot after them stays an operator.
 */
const MODULE_NAMES: Record<string, TokenType> = { scene: "scene", Main: "main", Content: "content" };

/** Index of the closing quote of a string starting at `start` (or the end of the line / text if unclosed). */
function stringEnd(code: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < code.length) {
    const c = code[i];
    if (c === "\\") i += 2;
    else if (c === quote) return i + 1;
    else if (c === "\n" && quote !== "`") return i;
    else i++;
  }
  return code.length;
}

export function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  const push = (type: TokenType, text: string) => {
    const last = tokens[tokens.length - 1];
    // Merge runs of the same type, so the output stays small.
    if (last && last.type === type && (type === "plain" || type === "operator")) last.text += text;
    else tokens.push({ type, text });
  };
  /** The last token that isn't whitespace, to tell `obj.prop` from a plain name. */
  const lastSignificant = () => {
    for (let k = tokens.length - 1; k >= 0; k--) {
      const t = tokens[k];
      if (t.type === "plain" && !t.text.trim()) continue;
      return t;
    }
    return undefined;
  };

  let i = 0;
  while (i < code.length) {
    const c = code[i];
    const next = code[i + 1];

    if (c === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? code.length : end;
      push("comment", code.slice(i, stop));
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end === -1 ? code.length : end + 2;
      push("comment", code.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      const stop = stringEnd(code, i, c);
      push("string", code.slice(i, stop));
      i = stop;
    } else if (/\d/.test(c) || (c === "." && next !== undefined && /\d/.test(next))) {
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(code);
      const text = m && m[0] ? m[0] : c;
      push("number", text);
      i += text.length;
    } else if (/[A-Za-z_$]/.test(c)) {
      IDENT.lastIndex = i;
      const word = IDENT.exec(code)![0];
      const prev = lastSignificant();
      const afterDot = prev?.type === "operator" && prev.text.endsWith(".") && !prev.text.endsWith("..");
      CALL.lastIndex = i + word.length;
      const isCall = CALL.test(code);
      MEMBER.lastIndex = i + word.length;
      const isMember = MEMBER.test(code);
      let type: TokenType;
      if (afterDot) type = isCall ? "function" : "property";
      else if (isMember && MODULE_NAMES[word]) type = MODULE_NAMES[word];
      else if (KEYWORDS.has(word)) type = "keyword";
      else if (LITERALS.has(word)) type = "literal";
      else if (TYPE_WORDS.has(word)) type = "type";
      else if (isCall) type = "function";
      else if (/^[A-Z]/.test(word)) type = "type";
      else type = "plain";
      push(type, word);
      i += word.length;
    } else if (OPERATOR.test(c)) {
      push("operator", c);
      i++;
    } else {
      push("plain", c);
      i++;
    }
  }
  return tokens;
}
