import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generate, generateDefinitions, toIdentifier, validate } from "./codegen";
import { deserialize, sampleProject } from "./project";

const tsc = resolve(__dirname, "../node_modules/.bin/tsc");

// What the target project's Main module provides (imported by every exported file as "../Main").
const MAIN_MODULE = [
  "export type AssetImage = { src: string };",
  "export declare const MerchantSmiling: AssetImage;",
].join("\n");

/**
 * Type-checks a generated file with the real compiler; returns tsc output ("" on success).
 * The file is placed in a "dialogues" folder next to a Main.ts holding `main` (null: check without Main),
 * `depth` sub-folders further down. "dialogues" also gets the generated Definitions.ts, as the editor writes it.
 */
function typecheck(code: string, main: string | null = MAIN_MODULE, depth = 0): string {
  const dir = mkdtempSync(join(tmpdir(), "dialog-tool-"));
  try {
    if (main !== null) writeFileSync(join(dir, "Main.ts"), main);
    const sub = ["dialogues", ...Array.from({ length: depth }, (_, i) => `sub${i}`)];
    mkdirSync(join(dir, ...sub), { recursive: true });
    writeFileSync(join(dir, "dialogues", "Definitions.ts"), generateDefinitions());
    writeFileSync(join(dir, ...sub, "dialogue.ts"), code);
    execFileSync(tsc, ["--noEmit", "--strict", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "bundler", [...sub, "dialogue.ts"].join("/")], {
      cwd: dir,
      encoding: "utf8",
    });
    return "";
  } catch (err) {
    const e = err as { stdout?: string; message: string };
    return e.stdout || e.message;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// What the target project provides; the exported file itself doesn't declare these.
const TARGET_PROJECT = [
  "declare const player: { gold: number; metMerchant: boolean };",
].join("\n");

describe("generate", () => {
  const file = sampleProject();
  const { settings, nodes, edges } = deserialize(file);
  const id = (i: number) => file.nodes[i].id;
  const [portrait, greeting, offer, canAfford, pay, thanks, tooPoor, bye, offerLabel, retry] = file.nodes.map((n) => n.id);

  it("sample project has no errors", () => {
    expect(validate(settings, nodes, edges).filter((p) => p.level === "error")).toEqual([]);
  });

  it("drops the old function parameters setting from project files", () => {
    const old = sampleProject();
    const loaded = deserialize({ ...old, settings: { ...old.settings, params: "ctx: Ctx" } });
    expect(loaded.settings).not.toHaveProperty("params");
    expect(generate(loaded.settings, loaded.nodes, loaded.edges)).not.toContain("ctx");
  });

  it("turns old single-string text nodes into lines", () => {
    const old = sampleProject();
    const nodes = old.nodes.map((n) =>
      n.data.kind === "text" ? { ...n, data: { kind: "text" as const, content: "First line\nSecond line", items: [] } } : n,
    );
    const loaded = deserialize({ ...old, nodes });
    const text = loaded.nodes.find((n) => n.data.kind === "text")!;
    expect(text.data.items.map((i) => i.content)).toEqual(["First line", "Second line"]);
    expect(text.data.content).toBe("");
    // Lines are single-line, even if a file says otherwise.
    const multi = deserialize({
      ...old,
      nodes: old.nodes.map((n) =>
        n.data.kind === "text" ? { ...n, data: { ...n.data, items: [{ id: "x", content: "a\nb" }] } } : n,
      ),
    });
    expect(multi.nodes.find((n) => n.data.kind === "text")!.data.items[0].content).toBe("a b");
  });

  it("makes old multi-line branch conditions single-line", () => {
    const old = sampleProject();
    const nodes = old.nodes.map((n) =>
      n.data.kind === "branch" ? { ...n, data: { ...n.data, items: [{ id: "b_rich", content: "player.gold >= 10 &&\nplayer.gold < 99" }] } } : n,
    );
    const loaded = deserialize({ ...old, nodes });
    expect(loaded.nodes.find((n) => n.data.kind === "branch")!.data.items[0].content).toBe("player.gold >= 10 && player.gold < 99");
  });

  it("warns about text nodes with no lines or an empty line", () => {
    const messages = (lines: string[]) => {
      const ns = nodes.map((n) =>
        n.id === thanks ? { ...n, data: { ...n.data, items: lines.map((content, i) => ({ id: `l${i}`, content })) } } : n,
      );
      return validate(settings, ns, edges).map((p) => p.message);
    };
    expect(messages([])).toContainEqual(expect.stringContaining("has no lines"));
    expect(messages(["Hi", " "])).toContainEqual(expect.stringContaining("has an empty line"));
    expect(messages(["Hi"])).toEqual([]);
  });

  it("keeps UUID node ids and migrates hand-written ones", () => {
    expect(nodes.map((n) => n.id)).toEqual(file.nodes.map((n) => n.id));
    const old = deserialize({
      ...file,
      settings: { ...file.settings, startNodeId: "intro" },
      nodes: [{ ...file.nodes[1], id: "intro", data: { ...file.nodes[1].data, key: "intro" } }, file.nodes[2]],
      edges: [{ id: "e", source: "intro", sourceHandle: "next", target: id(2) }],
    });
    const newId = old.nodes[0].id;
    expect(newId).toMatch(/^[0-9a-f-]{36}$/);
    expect(old.settings.startNodeId).toBe(newId);
    expect(old.edges[0].source).toBe(newId);
    expect(old.nodes[0].data).not.toHaveProperty("key");
  });

  it("emits each node type in the expected shape", () => {
    const code = generate(settings, nodes, edges);
    expect(code).toContain(`firstNode: "${portrait}"`);
    expect(code.startsWith('import * as Main from "../Main";\n')).toBe(true);
    expect(code).not.toContain("ImageNodeContent");
    // Image: returned expression, not quoted.
    expect(code).toContain(`"${portrait}": {\n      type: "image",\n      content: () => {\n        return Main.MerchantSmiling;`);
    expect(code).toMatch(new RegExp(`return Main.MerchantSmiling;\\n\\s+\\},\\n\\s+next: "${greeting}"`));
    // Text: an array of lines, one per row when there are several.
    expect(code).toContain('return [\n          "Welcome, traveler!",\n          "Care to buy a map?",\n        ];');
    // Script: statements inside the function body.
    expect(code).toMatch(/content: \(\) => \{\n\s+player\.gold -= 10;\n\s+player\.metMerchant = true;\n\s+\}/);
    // Branching: condition returned, links to targets, fallback.
    expect(code).toMatch(new RegExp(`return player.gold >= 10;\\n\\s+\\},\\n\\s+next: "${pay}"`));
    expect(code).toContain(`fallback: "${tooPoor}"`);
    // Choices: text returned, each to its own node.
    expect(code).toMatch(new RegExp(`return "Yes, I'll take it.";\\n\\s+\\},\\n\\s+next: "${canAfford}"`));
    expect(code).toMatch(new RegExp(`return "No thanks.";\\n\\s+\\},\\n\\s+next: "${bye}"`));
    // Unconnected output ends the dialogue.
    expect(code).toMatch(new RegExp(`"${thanks}": \\{[^}]+\\},\\n\\s+next: null`));
  });

  it("exports labels as consts and gotos as references to them", () => {
    const code = generate(settings, nodes, edges);
    expect(code).toContain(`export const MerchantOffer = "${offerLabel}";`);
    // Declared before the dialogue object, which reads it at module load.
    expect(code.indexOf("export const MerchantOffer")).toBeLessThan(code.indexOf("export const merchantIntro"));
    expect(code).toContain(`"${offerLabel}": {\n      type: "label",\n      name: "MerchantOffer",\n      next: "${offer}",`);
    expect(code).toContain(`"${retry}": {\n      type: "goto",\n      next: MerchantOffer,\n    },`);
    expect(code).toContain(`"${greeting}": {`);
    expect(code).toMatch(new RegExp(`return \\["Come back when you have 10 gold."\\];\\n\\s+\\},\\n\\s+next: "${retry}"`));
  });

  it("allows gotos to labels defined elsewhere", () => {
    const ns = nodes.map((n) => (n.id === retry ? { ...n, data: { ...n.data, content: "TownSquareStart" } } : n));
    const problems = validate(settings, ns, edges);
    expect(problems.filter((p) => p.level === "error")).toEqual([]);
    const code = generate(settings, ns, edges);
    expect(code).toContain("next: TownSquareStart,");
    expect(typecheck(TARGET_PROJECT + "\ndeclare const TownSquareStart: string;\n" + code)).toBe("");
  });

  it("rejects bad label and goto names", () => {
    const withContent = (nodeId: string, content: string) =>
      nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, content } } : n));
    const errors = (ns: typeof nodes) =>
      validate(settings, ns, edges).filter((p) => p.level === "error").map((p) => p.message);

    expect(errors(withContent(offerLabel, "2fast"))).toEqual([expect.stringContaining("must start with a letter")]);
    expect(errors(withContent(offerLabel, "class"))).toEqual([expect.stringContaining("reserved word")]);
    expect(errors(withContent(offerLabel, "merchantIntro"))).toEqual([expect.stringContaining("clashes")]);
    expect(errors(withContent(offerLabel, "Dialogue"))).toEqual([expect.stringContaining("clashes")]);
    expect(errors(withContent(offerLabel, "Main"))).toEqual([expect.stringContaining("clashes")]);
    // The other Dialogue types live in Definitions.ts and aren't imported, so their names are free.
    expect(errors(withContent(offerLabel, "DialogueNode"))).toEqual([]);
    expect(errors(withContent(retry, ""))).toEqual([expect.stringContaining("target label is empty")]);
    const dup = withContent(retry, "MerchantOffer").concat({
      ...nodes.find((n) => n.id === offerLabel)!,
      id: "a0000000-0000-4000-8000-000000000000",
    });
    expect(errors(dup)).toEqual(['Label "MerchantOffer" is defined more than once.']);
  });

  it("treats labels as entry points and gotos as links when checking reachability", () => {
    // Cut greeting -> label: the label is still an entry point, so nothing becomes unreachable.
    const es = edges.filter((e) => !(e.source === greeting && e.target === offerLabel));
    const warnings = validate(settings, nodes, es).filter((p) => p.message.includes("not reachable"));
    expect(warnings).toEqual([]);
  });

  it("typecheck helper reports real errors", () => {
    expect(typecheck('const x: number = "a";')).toContain("TS2322");
  });

  it("output type-checks once the target project's names exist", () => {
    const code = generate(settings, nodes, edges);
    expect(typecheck(TARGET_PROJECT + "\n" + code, null)).toContain("Cannot find module '../Main'");
    expect(typecheck(TARGET_PROJECT + "\n" + code)).toBe("");
  });

  it("imports the Dialogue type from Definitions.ts in the root folder", () => {
    const code = generate(settings, nodes, edges);
    expect(code).toContain('import type { Dialogue } from "./Definitions";');
    expect(code).not.toContain("interface Dialogue");
    expect(generate(settings, nodes, edges, 1)).toContain('import type { Dialogue } from "../Definitions";');
    expect(generate(settings, nodes, edges, 3)).toContain('import type { Dialogue } from "../../../Definitions";');
  });

  it("generates a Definitions.ts that type-checks on its own", () => {
    const defs = generateDefinitions();
    expect(defs).toMatch(/^import \* as Main from "\.\.\/Main";\n/);
    expect(defs).toContain("export interface Dialogue {");
    expect(defs).toContain("content: () => Main.AssetImage;");
    // The helper writes Definitions.ts; a file that uses it pulls it into the compile.
    const user = 'import type { Dialogue } from "./Definitions";\nexport const d: Dialogue | null = null;\n';
    expect(typecheck(user)).toBe("");
    expect(typecheck(user, null)).toContain("Cannot find module '../Main'");
  });

  it("adds a ../ to the Main import for every sub-folder level", () => {
    expect(generate(settings, nodes, edges)).toMatch(/^import \* as Main from "\.\.\/Main";\n/);
    expect(generate(settings, nodes, edges, 0)).toMatch(/^import \* as Main from "\.\.\/Main";\n/);
    expect(generate(settings, nodes, edges, 1)).toMatch(/^import \* as Main from "\.\.\/\.\.\/Main";\n/);
    expect(generate(settings, nodes, edges, 3)).toMatch(/^import \* as Main from "(\.\.\/){4}Main";\n/);
    const nested = TARGET_PROJECT + "\n" + generate(settings, nodes, edges, 2);
    expect(typecheck(nested, MAIN_MODULE, 2)).toBe("");
    expect(typecheck(nested, MAIN_MODULE, 1)).toContain("Cannot find module '../../../Main'");
  });

  it("generates parameterless functions and escapes text", () => {
    const ns = nodes.map((n) => {
      if (n.id === portrait) return { ...n, data: { ...n.data, content: "Main.MerchantSmiling;" } };
      if (n.id === pay) return { ...n, data: { ...n.data, content: "player.gold -= 10;" } };
      if (n.id === greeting) return { ...n, data: { ...n.data, items: [{ id: "l1", content: 'He said "hi" and left `${x}`' }] } };
      if (n.data.kind === "branch") {
        return { ...n, data: { ...n.data, items: [{ id: "b_rich", content: "player.gold >= 10 &&\nplayer.gold < 99;" }] } };
      }
      return n;
    });
    const code = generate(settings, ns, edges);
    expect(code).toContain("content: () => {");
    expect(code).toContain("condition: () => {");
    expect(code).toContain("text: () => {");
    // A condition is a single line, even if it came in with a line break.
    expect(code).toContain("return player.gold >= 10 && player.gold < 99;");
    expect(code).toContain('return ["He said \\"hi\\" and left `${x}`"];');
    expect(code).toContain("return Main.MerchantSmiling;");
    expect(code).not.toContain("Main.Main.");
    expect(code).not.toContain("ImageContent");
    expect(typecheck(TARGET_PROJECT + "\n" + code)).toBe("");
  });
});

describe("toIdentifier", () => {
  it("camel-cases names", () => {
    expect(toIdentifier("Merchant intro")).toBe("merchantIntro");
    expect(toIdentifier("2nd quest")).toBe("_2ndQuest");
    expect(toIdentifier("  ")).toBe("dialogue");
  });
});
