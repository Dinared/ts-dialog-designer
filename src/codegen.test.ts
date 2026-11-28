import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generate, toIdentifier, validate } from "./codegen";
import { deserialize, sampleProject } from "./project";

const tsc = resolve(__dirname, "../node_modules/.bin/tsc");

// What the target project's Main module provides (imported by every exported file as "../Main").
const MAIN_MODULE = [
  "export type AssetImage = { src: string };",
  "export declare const ImageContent: { MerchantSmiling: AssetImage };",
].join("\n");

/**
 * Type-checks a generated file with the real compiler; returns tsc output ("" on success).
 * The file is placed one folder below a Main.ts holding `main` (omit it to check without Main).
 */
function typecheck(code: string, main: string | null = MAIN_MODULE): string {
  const dir = mkdtempSync(join(tmpdir(), "dialog-tool-"));
  try {
    if (main !== null) writeFileSync(join(dir, "Main.ts"), main);
    mkdirSync(join(dir, "dialogues"));
    writeFileSync(join(dir, "dialogues", "dialogue.ts"), code);
    execFileSync(tsc, ["--noEmit", "--strict", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "bundler", "dialogues/dialogue.ts"], {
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
    expect(code).toContain("content: () => Main.AssetImage;");
    expect(code).not.toContain("ImageNodeContent");
    // Image: returned expression, not quoted.
    expect(code).toContain(`"${portrait}": {\n      type: "image",\n      content: () => {\n        return Main.ImageContent.MerchantSmiling;`);
    expect(code).toMatch(new RegExp(`return Main.ImageContent.MerchantSmiling;\\n\\s+\\},\\n\\s+next: "${greeting}"`));
    // Text: returned string literal.
    expect(code).toContain('return "Welcome, traveler! Care to buy a map?";');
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
    expect(code).toMatch(new RegExp(`return "Come back when you have 10 gold.";\\n\\s+\\},\\n\\s+next: "${retry}"`));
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

  it("passes function parameters and escapes text", () => {
    const s = { ...settings, params: "ctx: Ctx" };
    const ns = nodes.map((n) => {
      if (n.id === portrait) return { ...n, data: { ...n.data, content: "Main.ImageContent.MerchantSmiling;" } };
      if (n.id === pay) return { ...n, data: { ...n.data, content: "ctx.gold -= 10;" } };
      if (n.id === greeting) return { ...n, data: { ...n.data, content: 'He said "hi"\nand left `${x}`' } };
      if (n.data.kind === "branch") {
        return { ...n, data: { ...n.data, items: [{ id: "b_rich", content: "ctx.gold >= 10 &&\nctx.gold < 99;" }] } };
      }
      return n;
    });
    const code = generate(s, ns, edges);
    expect(code).toContain("content: (ctx: Ctx) => {");
    expect(code).toContain('return "He said \\"hi\\"\\nand left `${x}`";');
    expect(code).toContain("return Main.ImageContent.MerchantSmiling;");
    expect(code).not.toContain("Main.ImageContent.Main.");
    expect(typecheck(code.replace("\n\n", "\n\ninterface Ctx { gold: number }\n"))).toBe("");
  });
});

describe("toIdentifier", () => {
  it("camel-cases names", () => {
    expect(toIdentifier("Merchant intro")).toBe("merchantIntro");
    expect(toIdentifier("2nd quest")).toBe("_2ndQuest");
    expect(toIdentifier("  ")).toBe("dialogue");
  });
});
