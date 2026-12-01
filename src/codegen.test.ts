import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  folderSettingsFrom,
  generate,
  generateDefinitions,
  parseTextLine,
  relativeModule,
  sceneIdFor,
  toIdentifier,
  validate,
} from "./codegen";
import { deserialize, sampleProject } from "./project";
import type { DEdge, DNode, NodeKind, ProjectSettings } from "./types";

const tsc = resolve(__dirname, "../node_modules/.bin/tsc");

/**
 * A temporary target project: SceneMemory in Core, and the game folder (Main, Content, dialogues) one level
 * below, so "../../Core/SceneMemory" resolves from the dialogue folder. Returns the game folder.
 */
function makeProject(prefix: string): { root: string; game: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(root, "Core"), { recursive: true });
  writeFileSync(
    join(root, "Core", "SceneMemory.ts"),
    "export class SceneMemory {\n  [key: string]: any;\n  constructor(readonly id: string) {}\n  static Create(id: string): SceneMemory {\n    return new SceneMemory(id);\n  }\n}\n",
  );
  const game = join(root, "Game");
  mkdirSync(game);
  return { root, game };
}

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
function typecheck(code: string, main: string | null = MAIN_MODULE, depth = 0, definitions = generateDefinitions()): string {
  const { root, game: dir } = makeProject("dialog-tool-");
  try {
    if (main !== null) writeFileSync(join(dir, "Main.ts"), main);
    writeFileSync(join(dir, "Content.ts"), "export {};\n");
    const sub = ["dialogues", ...Array.from({ length: depth }, (_, i) => `sub${i}`)];
    mkdirSync(join(dir, ...sub), { recursive: true });
    writeFileSync(join(dir, "dialogues", "Definitions.ts"), definitions);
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
    rmSync(root, { recursive: true, force: true });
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
    expect(code.startsWith('import { SceneMemory } from "../../Core/SceneMemory";\nimport * as Main from "../Main";\nimport * as Content from "../Content";\n')).toBe(true);
    expect(code).toContain(
      `import type { Dialogue } from "./Definitions";\n\n// This dialogue's memory, kept in saves under the scene id (see SceneMemory).\nconst scene = SceneMemory.Create(${JSON.stringify(settings.sceneUuid)});\n`,
    );
    expect(code).not.toContain("ImageNodeContent");
    // Image: returned expression, not quoted.
    expect(code).toContain(`"${portrait}": {\n      type: "image",\n      content: () => {\n        return Main.MerchantSmiling;`);
    expect(code).toMatch(new RegExp(`return Main.MerchantSmiling;\\n\\s+\\},\\n\\s+next: "${greeting}"`));
    // Text: an array of lines (each an array of its pieces), one per row when there are several.
    expect(code).toContain('return [\n          ["Welcome, traveler!"],\n          ["Care to buy a map?"],\n        ];');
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
    expect(code).toContain(`"${retry}": {\n      type: "goto",\n      next: () => {\n        return MerchantOffer;\n      },\n    },`);
    expect(code).toContain(`"${greeting}": {`);
    expect(code).toMatch(new RegExp(`return \\[\\["Come back when you have 10 gold."\\]\\];\\n\\s+\\},\\n\\s+next: "${retry}"`));
  });

  it("allows gotos to labels defined elsewhere", () => {
    const ns = nodes.map((n) => (n.id === retry ? { ...n, data: { ...n.data, content: "TownSquareStart" } } : n));
    const problems = validate(settings, ns, edges);
    expect(problems.filter((p) => p.level === "error")).toEqual([]);
    const code = generate(settings, ns, edges);
    expect(code).toMatch(/next: \(\) => \{\n\s+return TownSquareStart;\n\s+\},/);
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
    expect(generate(settings, nodes, edges, { folder: "sub0" })).toContain('import type { Dialogue } from "../Definitions";');
    expect(generate(settings, nodes, edges, { folder: "sub0/sub1" })).toContain('import * as Content from "../../../Content";');
    expect(generate(settings, nodes, edges, { folder: "sub0/sub1/sub2" })).toContain('import type { Dialogue } from "../../../Definitions";');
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

  it("uses the folder's image type in Definitions.ts", () => {
    const code = TARGET_PROJECT + "\n" + generate(settings, nodes, edges);
    // A type from Main: the images Main exports have to match it.
    const sprite = generateDefinitions({ imageType: "Main.Sprite" });
    expect(sprite).toContain("content: () => Main.Sprite;");
    expect(sprite).not.toContain("AssetImage");
    const spriteMain = "export type Sprite = { frames: number };\nexport declare const MerchantSmiling: Sprite;\n";
    expect(typecheck(code, spriteMain, 0, sprite)).toBe("");
    expect(typecheck(code, MAIN_MODULE, 0, sprite)).toContain("Sprite");
    // A type that doesn't use Main: Definitions.ts then doesn't import it (so noUnusedLocals is fine).
    const plain = generateDefinitions({ imageType: "string" });
    expect(plain).toContain("content: () => string;");
    expect(plain).not.toContain("import * as Main");
    expect(typecheck(code, "export declare const MerchantSmiling: string;\n", 0, plain)).toBe("");
    // Dialogue exports don't depend on the image type, not even for an empty image node.
    const emptyImage = nodes.map((n) => (n.id === portrait ? { ...n, data: { ...n.data, content: "" } } : n));
    expect(generate(settings, emptyImage, edges)).not.toContain("AssetImage");
  });

  it("reads folder settings, falling back to the defaults", () => {
    const defaults = { imageType: "Main.AssetImage", importMain: true };
    expect(folderSettingsFrom({ imageType: "  Main.Sprite " })).toEqual({ ...defaults, imageType: "Main.Sprite" });
    expect(folderSettingsFrom({ imageType: "" })).toEqual(defaults);
    expect(folderSettingsFrom({ imageType: 3 })).toEqual(defaults);
    expect(folderSettingsFrom(null)).toEqual(defaults);
    expect(folderSettingsFrom({ importMain: false })).toEqual({ ...defaults, importMain: false });
    expect(folderSettingsFrom({ importMain: "no" })).toEqual(defaults); // only an explicit false turns it off
  });

  it("can leave the Main import out of dialogue exports", () => {
    const off = { imageType: "Main.AssetImage", importMain: false };
    const code = generate(settings, nodes, edges, { folderSettings: off });
    expect(code).not.toContain("import * as Main");
    expect(code.startsWith('import { SceneMemory } from "../../Core/SceneMemory";\nimport * as Content from "../Content";\nimport type { Dialogue } from "./Definitions";\n')).toBe(true);
    // The sample has an image node (Main.MerchantSmiling): without Main in scope, that's a warning...
    const messages = (header: string) =>
      validate({ ...settings, header }, nodes, edges, undefined, off).map((p) => p.message);
    expect(messages("")).toEqual([expect.stringContaining("turn off the Main import")]);
    // ...unless the header brings it in, and then the export compiles.
    const header = 'import * as Main from "../Main";';
    expect(messages(header)).toEqual([]);
    expect(typecheck(TARGET_PROJECT + "\n" + generate({ ...settings, header }, nodes, edges, { folderSettings: off }))).toBe("");
    // With the import on (the default), nothing changes and there's no warning.
    expect(validate(settings, nodes, edges)).toEqual([]);
  });

  it("adds a ../ to the Main import for every sub-folder level", () => {
    const sm = (ups: number) => `import \\{ SceneMemory \\} from "(\\.\\.\\/){${ups}}Core\\/SceneMemory";\\n`;
    expect(generate(settings, nodes, edges)).toMatch(new RegExp(`^${sm(2)}import \\* as Main from "\\.\\.\\/Main";\\n`));
    expect(generate(settings, nodes, edges, { folder: "" })).toMatch(new RegExp(`^${sm(2)}import \\* as Main from "\\.\\.\\/Main";\\n`));
    expect(generate(settings, nodes, edges, { folder: "sub0" })).toMatch(new RegExp(`^${sm(3)}import \\* as Main from "(\\.\\.\\/){2}Main";\\n`));
    expect(generate(settings, nodes, edges, { folder: "sub0/sub1/sub2" })).toMatch(new RegExp(`^${sm(5)}import \\* as Main from "(\\.\\.\\/){4}Main";\\n`));
    const nested = TARGET_PROJECT + "\n" + generate(settings, nodes, edges, { folder: "sub0/sub1" });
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
    expect(code).toContain('return [["He said \\"hi\\" and left `${x}`"]];');
    expect(code).toContain("return Main.MerchantSmiling;");
    expect(code).not.toContain("Main.Main.");
    expect(code).not.toContain("ImageContent");
    expect(typecheck(TARGET_PROJECT + "\n" + code)).toBe("");
  });

  it("creates the scene memory under the dialogue's UUID, or the scene id set in the settings", () => {
    const uuid = settings.sceneUuid;
    expect(uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(sceneIdFor({ sceneUuid: uuid })).toBe(uuid);
    expect(sceneIdFor({ sceneUuid: uuid, sceneId: "  " })).toBe(uuid);
    expect(generate(settings, nodes, edges)).toContain(`const scene = SceneMemory.Create("${uuid}");`);
    // Renaming the dialogue keeps it.
    expect(generate({ ...settings, name: "Renamed" }, nodes, edges)).toContain(`const scene = SceneMemory.Create("${uuid}");`);
    const custom = generate({ ...settings, sceneId: " TalkKing " }, nodes, edges);
    expect(custom).toContain('const scene = SceneMemory.Create("TalkKing");');
    expect(typecheck(TARGET_PROJECT + "\n" + custom)).toBe("");
    // Another dialogue in the folder with the same scene id would share its saved memory.
    const index = new Map([["npcs/Other.dialog.json", { constName: "other", labels: [], sceneId: uuid }]]);
    expect(validate(settings, nodes, edges, index).map((p) => p.message)).toEqual([
      expect.stringContaining(`Scene id "${uuid}" is also used by npcs/Other.dialog.json`),
    ]);
    expect(validate({ ...settings, sceneId: "Elsewhere" }, nodes, edges, index)).toEqual([]);
  });

  it("keeps a dialogue's UUID through saving and loading, and gives older files one", () => {
    const a = sampleProject();
    const b = sampleProject();
    expect(a.settings.sceneUuid).not.toBe(b.settings.sceneUuid); // chosen per dialogue
    expect(deserialize(JSON.parse(JSON.stringify(a))).settings.sceneUuid).toBe(a.settings.sceneUuid);
    const { sceneUuid: _, ...oldSettings } = a.settings;
    expect(deserialize({ ...a, settings: oldSettings }).settings.sceneUuid).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("toIdentifier", () => {
  it("camel-cases names", () => {
    expect(toIdentifier("Merchant intro")).toBe("merchantIntro");
    expect(toIdentifier("2nd quest")).toBe("_2ndQuest");
    expect(toIdentifier("  ")).toBe("dialogue");
  });
});

describe("gotos into other dialogues", () => {
  const node = (id: string, kind: NodeKind, content: string, file?: string): DNode => ({
    id,
    type: "dialogue",
    position: { x: 0, y: 0 },
    data: { kind, content, items: kind === "text" ? [{ id: `${id}-l`, content: "Hi" }] : [], ...(file ? { file } : {}) },
  });
  const edge = (source: string, target: string): DEdge => ({ id: `${source}-${target}`, source, sourceHandle: "next", target });
  const settingsFor = (name: string, startNodeId: string): ProjectSettings => ({ name, header: "", startNodeId, sceneUuid: `uuid-${name}` });

  // A (root) and B (in npcs/) jump into each other: an import cycle.
  const ids = {
    aLabel: "a1000000-0000-4000-8000-000000000000",
    aText: "a2000000-0000-4000-8000-000000000000",
    aGoto: "a3000000-0000-4000-8000-000000000000",
    bLabel: "b1000000-0000-4000-8000-000000000000",
    bText: "b2000000-0000-4000-8000-000000000000",
    bGoto: "b3000000-0000-4000-8000-000000000000",
  };
  const a = {
    settings: settingsFor("Dialogue A", ids.aLabel),
    nodes: [node(ids.aLabel, "label", "AStart"), node(ids.aText, "text", ""), node(ids.aGoto, "goto", "BStart", "npcs/B.dialog.json")],
    edges: [edge(ids.aLabel, ids.aText), edge(ids.aText, ids.aGoto)],
  };
  const b = {
    settings: settingsFor("Dialogue B", ids.bLabel),
    nodes: [node(ids.bLabel, "label", "BStart"), node(ids.bText, "text", ""), node(ids.bGoto, "goto", "AStart", "Dialogue_A.dialog.json")],
    edges: [edge(ids.bLabel, ids.bText), edge(ids.bText, ids.bGoto)],
  };
  const codeA = generate(a.settings, a.nodes, a.edges, { folder: "" });
  const codeB = generate(b.settings, b.nodes, b.edges, { folder: "npcs" });
  // C starts B from its first node: a goto with a dialogue but no label.
  const c = {
    settings: settingsFor("Dialogue C", ids.aLabel),
    nodes: [node(ids.aLabel, "label", "CStart"), node(ids.aGoto, "goto", "", "npcs/B.dialog.json")],
    edges: [edge(ids.aLabel, ids.aGoto)],
  };
  // What the folder knows about B: it's exported as `dialogueB` (from its name, "Dialogue B").
  const folderIndex = new Map([["npcs/B.dialog.json", { constName: "dialogueB", labels: ["BStart"] }]]);
  const codeC = generate(c.settings, c.nodes, c.edges, { folder: "", others: folderIndex });

  it("can jump to another dialogue without a label", () => {
    expect(codeC).toContain('import * as B from "./npcs/B";');
    expect(codeC).toMatch(/next: \(\) => \{\n\s+return B\.dialogueB;\n\s+\},/);
    expect(validate(c.settings, c.nodes, c.edges, folderIndex)).toEqual([]);
    // Its exported name comes from the folder: without B there, it can't be named.
    expect(validate(c.settings, c.nodes, c.edges, new Map()).map((p) => p.message)).toEqual([
      expect.stringContaining("its exported name is unknown"),
    ]);
    expect(generate(c.settings, c.nodes, c.edges, { folder: "" })).toContain("// TODO: npcs/B.dialog.json not found");
    // Without a dialogue, a goto still needs a label.
    const local = [node(ids.aLabel, "label", "CStart"), node(ids.aGoto, "goto", "")];
    expect(validate(c.settings, local, c.edges).map((p) => p.message)).toEqual([
      expect.stringContaining("target label is empty"),
    ]);
  });

  it("computes import paths relative to the importing file's folder", () => {
    expect(relativeModule("", "B.dialog.json")).toBe("./B");
    expect(relativeModule("", "npcs/B.dialog.json")).toBe("./npcs/B");
    expect(relativeModule("npcs", "A.dialog.json")).toBe("../A");
    expect(relativeModule("npcs", "npcs/B.dialog.json")).toBe("./B");
    expect(relativeModule("npcs/town", "npcs/forest/C.dialog.json")).toBe("../forest/C");
    expect(relativeModule("a/b", "c/D.dialog.json")).toBe("../../c/D");
  });

  it("imports the other dialogue and reads its label lazily", () => {
    expect(codeA).toContain('import * as B from "./npcs/B";');
    expect(codeA).toMatch(/next: \(\) => \{\n\s+return B\.BStart;\n\s+\},/);
    expect(codeB).toContain('import * as Dialogue_A from "../Dialogue_A";');
    expect(codeB).toContain("return Dialogue_A.AStart;");
    // Gotos within the dialogue are unchanged.
    expect(generate(settings0(), [node(ids.aLabel, "label", "X"), node(ids.aGoto, "goto", "X")], [])).toMatch(
      /next: \(\) => \{\n\s+return X;\n\s+\},/,
    );
  });

  it("gives the import a name nothing else in the file uses", () => {
    const ns = [
      node(ids.aLabel, "label", "B"),
      node(ids.aGoto, "goto", "BStart", "npcs/B.dialog.json"),
      node(ids.bGoto, "goto", "BStart", "town/B.dialog.json"),
    ];
    const code = generate(settingsFor("Main", ids.aLabel), ns, []);
    expect(code).toContain('import * as B_2 from "./npcs/B";');
    expect(code).toContain('import * as B_3 from "./town/B";');
  });

  it("checks gotos against the other dialogues' labels", () => {
    const others = folderIndex;
    const messages = (file: string, label: string) =>
      validate(a.settings, [a.nodes[0], a.nodes[1], node(ids.aGoto, "goto", label, file)], a.edges, others).map((p) => p.message);
    expect(messages("npcs/B.dialog.json", "BStart")).toEqual([]);
    expect(messages("npcs/B.dialog.json", "Nope")).toEqual([expect.stringContaining('has no label "Nope"')]);
    expect(messages("gone/C.dialog.json", "BStart")).toEqual([expect.stringContaining("isn't in the folder")]);
    // A label here with the same name as the one in the other file is fine: they don't collide.
    const sameName = [
      node(ids.aLabel, "label", "AStart"),
      node(ids.aGoto, "goto", "Shared", "npcs/B.dialog.json"),
      node(ids.bLabel, "label", "Shared"),
    ];
    const index = new Map([["npcs/B.dialog.json", { constName: "dialogueB", labels: ["Shared"] }]]);
    expect(validate(a.settings, sameName, [edge(ids.aLabel, ids.aGoto)], index)).toEqual([]);
  });

  it("type-checks and runs when two dialogues import each other", async () => {
    const { root, game: dir } = makeProject("dialog-tool-cycle-");
    try {
      writeFileSync(join(dir, "Main.ts"), MAIN_MODULE);
      writeFileSync(join(dir, "Content.ts"), "export {};\n");
      mkdirSync(join(dir, "dialogues", "npcs"), { recursive: true });
      writeFileSync(join(dir, "dialogues", "Definitions.ts"), generateDefinitions());
      writeFileSync(join(dir, "dialogues", "Dialogue_A.ts"), codeA);
      writeFileSync(join(dir, "dialogues", "npcs", "B.ts"), codeB);
      writeFileSync(join(dir, "dialogues", "C.ts"), codeC);
      try {
        execFileSync(tsc, ["--noEmit", "--strict", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "bundler", "dialogues/Dialogue_A.ts", "dialogues/npcs/B.ts", "dialogues/C.ts"], { cwd: dir, encoding: "utf8" });
      } catch (err) {
        expect((err as { stdout?: string }).stdout).toBe("");
      }
      // Load the cycle for real: whichever module loads first must not read the other's label too early.
      const modA = await import(/* @vite-ignore */ pathToFileURL(join(dir, "dialogues", "Dialogue_A.ts")).href);
      const modB = await import(/* @vite-ignore */ pathToFileURL(join(dir, "dialogues", "npcs", "B.ts")).href);
      const modC = await import(/* @vite-ignore */ pathToFileURL(join(dir, "dialogues", "C.ts")).href);
      expect(modA.dialogueA.nodes[ids.aGoto].next()).toBe(ids.bLabel);
      expect(modB.dialogueB.nodes[ids.bGoto].next()).toBe(ids.aLabel);
      // A goto with no label returns the whole other dialogue: its exported const.
      expect(modC.dialogueC.nodes[ids.aGoto].next()).toBe(modB.dialogueB);
      expect(modA.dialogueA.nodes[ids.aGoto].type).toBe("goto");
      // The dialogue is exported once, as a named const.
      expect(Object.keys(modB).sort()).toEqual(["BStart", "dialogueB"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function settings0(): ProjectSettings {
    return settingsFor("Solo", ids.aLabel);
  }
});

describe("text line brackets", () => {
  it("splits a line into text, articles from Main and names from Content", () => {
    expect(parseTextLine("You notice [the King] and decide to talk to him.")).toEqual({
      parts: [
        { kind: "text", text: "You notice" },
        { kind: "ref", module: "Main", name: "The" },
        { kind: "ref", module: "Content", name: "King" },
        { kind: "text", text: "and decide to talk to him." },
      ],
      problems: [],
    });
  });

  it("recognizes An and The in any capitalization, and names without an article", () => {
    const refs = (line: string) => parseTextLine(line).parts.filter((p) => p.kind === "ref");
    expect(refs("[AN Apple] [tHe Sword] [Merchant]")).toEqual([
      { kind: "ref", module: "Main", name: "An" },
      { kind: "ref", module: "Content", name: "Apple" },
      { kind: "ref", module: "Main", name: "The" },
      { kind: "ref", module: "Content", name: "Sword" },
      { kind: "ref", module: "Content", name: "Merchant" },
    ]);
    expect(parseTextLine("[Theodore]").parts).toEqual([{ kind: "ref", module: "Content", name: "Theodore" }]);
  });

  it("recognizes A and Regarding before a name", () => {
    const refs = (line: string) => parseTextLine(line).parts.filter((p) => p.kind !== "text");
    expect(refs("[a Guard] [Regarding King]")).toEqual([
      { kind: "ref", module: "Main", name: "A" },
      { kind: "ref", module: "Content", name: "Guard" },
      { kind: "ref", module: "Main", name: "Regarding" },
      { kind: "ref", module: "Content", name: "King" },
    ]);
    expect(parseTextLine("[a Guard] [regarding King]").problems).toEqual([]);
    expect(parseTextLine("[the]").problems).toContainEqual(expect.stringContaining("no name after it"));
  });

  it("turns pronouns and common verbs into Main exports, and other lowercase words into Main.Verb", () => {
    const main = (name: string) => ({ kind: "ref", module: "Main", name });
    const { parts, problems } = parseTextLine(
      "[They] [them] [their] [theirs] [themselves] [They're] [they’re] [are] [Have] [do] [were] [take]",
    );
    expect(parts).toEqual([
      main("They"),
      main("Them"),
      main("Their"),
      main("Theirs"),
      main("Themselves"),
      main("TheyRe"),
      main("TheyRe"),
      main("Are"),
      main("Have"),
      main("Do"),
      main("Were"),
      { kind: "verb", verb: "take" },
    ]);
    expect(problems).toEqual([]);
  });

  it("exports pronouns and verbs from Main", () => {
    const s: ProjectSettings = { name: "T", header: "", startNodeId: "t", sceneUuid: "uuid-T" };
    const n: DNode = {
      id: "t",
      type: "dialogue",
      position: { x: 0, y: 0 },
      data: { kind: "text", content: "", items: [{ id: "l", content: "[The King] looks at you. [They] [take] a step." }] },
    };
    expect(generate(s, [n], [])).toContain(
      'return [[Main.The, Content.King, "looks at you.", Main.They, Main.Verb("take"), "a step."]];',
    );
  });

  it("warns about brackets that aren't an article and a name", () => {
    const problems = (line: string) => parseTextLine(line).problems;
    expect(problems("[the Old King]")).toContainEqual(expect.stringContaining("more than two words"));
    expect(problems("[Old King]")).toContainEqual(expect.stringContaining("isn't A, An, The or Regarding"));
    expect(problems("[]")).toContainEqual(expect.stringContaining("empty brackets"));
    expect(problems("[the King")).toContainEqual(expect.stringContaining("unmatched bracket"));
    expect(problems("[the King] and [an Apple]")).toEqual([]);
  });

  it("exports each text line as an array of its pieces and validates brackets", () => {
    const s: ProjectSettings = { name: "T", header: "", startNodeId: "t", sceneUuid: "uuid-T" };
    const n: DNode = {
      id: "t",
      type: "dialogue",
      position: { x: 0, y: 0 },
      data: { kind: "text", content: "", items: [{ id: "l", content: "You notice [the King] and [the Old King]." }] },
    };
    expect(generate(s, [n], [])).toContain(
      'return [["You notice", Main.The, Content.King, "and", Main.The, Content.Old King, "."]];',
    );
    expect(validate(s, [n], []).map((p) => p.message)).toContainEqual(expect.stringContaining("more than two words"));
  });

  it("sends the part after the article to the code exactly as written", () => {
    expect(parseTextLine("[The King.getNickname()] asks you a question: do you bleed?")).toEqual({
      parts: [
        { kind: "ref", module: "Main", name: "The" },
        { kind: "ref", module: "Content", name: "King.getNickname()" },
        { kind: "text", text: "asks you a question: do you bleed?" },
      ],
      problems: [],
    });
    expect(parseTextLine("[King.title]").parts).toEqual([{ kind: "ref", module: "Content", name: "King.title" }]);
    // scene.<...> is the file's own SceneMemory, not part of Content.
    expect(parseTextLine("[scene.host]").parts).toEqual([{ kind: "ref", module: null, name: "scene.host" }]);
    expect(parseTextLine("[The scene.host.name] waves.")).toEqual({
      parts: [{ kind: "ref", module: "Main", name: "The" }, { kind: "ref", module: null, name: "scene.host.name" }, { kind: "text", text: "waves." }],
      problems: [],
    });
    expect(parseTextLine("[sceneHost]").parts).toEqual([{ kind: "ref", module: "Content", name: "sceneHost" }]);
    const { parts, problems } = parseTextLine("[the King.greet(a,  b)]");
    expect(parts[1]).toEqual({ kind: "ref", module: "Content", name: "King.greet(a,  b)" });
    expect(problems).toContainEqual(expect.stringContaining("more than two words"));
    expect(parseTextLine("[the 3rd]").problems).toContainEqual(expect.stringContaining("valid name"));
  });
});
