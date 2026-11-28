import { describe, expect, it } from "vitest";
import { tokenize, type TokenType } from "./highlight";

/** The tokens of `code`, without whitespace, as [type, text] pairs. */
const kinds = (code: string): [TokenType, string][] =>
  tokenize(code)
    .filter((t) => t.text.trim())
    .map((t) => [t.type, t.text.trim()]);

describe("tokenize", () => {
  it("keeps every character, in order", () => {
    const code = 'player.gold -= 10; // pay\nif (ctx?.flag) say(`hi ${name}`, "a\\"b");\n/* end */';
    expect(tokenize(code).map((t) => t.text).join("")).toBe(code);
  });

  it("colours a script", () => {
    expect(kinds("const total = player.gold + 10;")).toEqual([
      ["keyword", "const"],
      ["plain", "total"],
      ["operator", "="],
      ["plain", "player"],
      ["operator", "."],
      ["property", "gold"],
      ["operator", "+"],
      ["number", "10"],
      ["operator", ";"],
    ]);
  });

  it("tells calls, methods, types and literals apart", () => {
    expect(kinds("Main.Sprite")).toEqual([["type", "Main"], ["operator", "."], ["property", "Sprite"]]);
    expect(kinds("quest.start(true)")).toEqual([
      ["plain", "quest"],
      ["operator", "."],
      ["function", "start"],
      ["operator", "("],
      ["literal", "true"],
      ["operator", ")"],
    ]);
    expect(kinds("let n: number = null")).toEqual([
      ["keyword", "let"],
      ["plain", "n"],
      ["operator", ":"],
      ["type", "number"],
      ["operator", "="],
      ["literal", "null"],
    ]);
  });

  it("handles strings, comments and numbers", () => {
    expect(kinds(`'it\\'s' "x" \`a \${b}\``)).toEqual([
      ["string", "'it\\'s'"],
      ["string", '"x"'],
      ["string", "`a ${b}`"],
    ]);
    expect(kinds("a // note\nb /* c */ 0x1F 1.5e3 10n")).toEqual([
      ["plain", "a"],
      ["comment", "// note"],
      ["plain", "b"],
      ["comment", "/* c */"],
      ["number", "0x1F"],
      ["number", "1.5e3"],
      ["number", "10n"],
    ]);
    // Unclosed strings and comments run to the end of the line / text instead of failing.
    expect(kinds('"open\nnext')).toEqual([["string", '"open'], ["plain", "next"]]);
    expect(kinds("/* open")).toEqual([["comment", "/* open"]]);
  });
});
