import {
  FALLBACK_HANDLE,
  KINDS,
  NEXT_HANDLE,
  isMulti,
  singleLine,
  type DEdge,
  type DNode,
  type Problem,
  type ProjectSettings,
} from "./types";

const IND = "  ";

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
/** A bracket's name is code after the article; it must at least start with an identifier ([The King.getNickname()]). */
const LEADING_IDENT_RE = /^[A-Za-z_$]/;
const RESERVED = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends false finally for " +
    "function if import in instanceof new null return super switch this throw true try typeof var void while with " +
    "as implements interface let package private protected public static yield any boolean number string symbol " +
    "type from of async await undefined NaN Infinity"
  ).split(" "),
);
/**
 * Every exported file imports this module; image nodes name its exports, and their type comes from it.
 * Main sits next to the dialogue folder, so a file `depth` sub-folders down needs one more "../" per level.
 */
export const mainImport = (depth = 0) => `import * as Main from "${"../".repeat(depth + 1)}Main";`;
/** Every exported dialogue also imports the project's Content module, which sits next to Main. */
export const contentImport = (depth = 0) => `import * as Content from "${"../".repeat(depth + 1)}Content";`;
/**
 * Every exported dialogue keeps its own memory, `scene`. SceneMemory lives in Core, two levels above the
 * dialogue folder ("../../Core/SceneMemory" from its root), plus one "../" per sub-folder level.
 */
export const sceneMemoryImport = (depth = 0) => `import { SceneMemory } from "${"../".repeat(depth + 2)}Core/SceneMemory";`;

/** The id the dialogue's memory is kept under in saves: the one set in its settings, or its UUID. */
export function sceneIdFor(settings: Pick<ProjectSettings, "sceneUuid" | "sceneId">): string {
  return settings.sceneId?.trim() || settings.sceneUuid;
}

/** The lines that create the dialogue's `scene`. */
export const sceneDeclaration = (sceneId: string) => [
  "// This dialogue's memory, kept in saves under the scene id (see SceneMemory).",
  `const scene = SceneMemory.Create(${JSON.stringify(sceneId)});`,
];
const IMAGE_PREFIX = "Main.";

/** Image content names an export of Main; a `Main.` prefix the user typed themselves is dropped. */
function imageExpression(content: string): string {
  const e = content.trim();
  return IMAGE_PREFIX + (e.startsWith(IMAGE_PREFIX) ? e.slice(IMAGE_PREFIX.length) : e);
}

/** One piece of a text line: literal text, a value the bracketed text refers to, or a verb (Main.Verb("take")). */
export type TextPart =
  | { kind: "text"; text: string }
  | { kind: "ref"; module: "Main" | "Content" | null; name: string }
  | { kind: "verb"; verb: string };

/**
 * The words a bracket may start with, before a name; they're exported by the destination's Main under these
 * names. "Regarding" writes nothing, but makes the name the prior named object.
 */
const ARTICLES: Record<string, string> = { a: "A", an: "An", the: "The", regarding: "Regarding" };

/** Single-word brackets that are exports of Main: pronouns about the prior named object, and common verbs. */
const MAIN_WORDS: Record<string, string> = {
  they: "They",
  them: "Them",
  their: "Their",
  theirs: "Theirs",
  themselves: "Themselves",
  "they're": "TheyRe",
  theyre: "TheyRe",
  are: "Are",
  have: "Have",
  do: "Do",
  were: "Were",
};

/**
 * Splits a text line on its bracketed parts. "You notice [the King] and decide" ->
 * "You notice ", Main.The, Content.King, " and decide". A bracket may be:
 * - A, An, The or Regarding (any case) and a name: Main.A / An / The / Regarding, then Content.<name>;
 * - a pronoun ([They], [them], [their], [theirs], [themselves], [They're]) or [are], [have], [do], [were]
 *   (any case): Main.They, Main.TheyRe, Main.Are...;
 * - another lowercase word, a verb: [take] -> Main.Verb("take");
 * - scene.<something> ([scene.visits], [The scene.host]): the file's own `scene`, sent as written (no Content.);
 * - a name: Content.<name>. The name (everything after the article) is code, sent exactly as written:
 *   [The King.getNickname()] -> Main.The, Content.King.getNickname().
 * `problems` explains brackets that don't fit those shapes (they're still exported, as best they can be).
 */
export function parseTextLine(line: string): { parts: TextPart[]; problems: string[] } {
  const parts: TextPart[] = [];
  const problems: string[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    if (/[[\]]/.test(text)) problems.push(`has an unmatched bracket in "${line}"`);
    const last = parts[parts.length - 1];
    if (last?.kind === "text") last.text += text;
    else parts.push({ kind: "text", text });
  };
  const re = /\[([^[\]]*)\]/g;
  let at = 0;
  for (let m: RegExpExecArray | null; (m = re.exec(line)); at = re.lastIndex) {
    pushText(line.slice(at, m.index));
    const words = m[1].trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      problems.push(`has empty brackets in "${line}"`);
      continue;
    }
    const bracket = `[${words.join(" ")}]`;
    if (words.length === 1) {
      const word = words[0].replace(/’/g, "'");
      const mainWord = MAIN_WORDS[word.toLowerCase()];
      if (mainWord) {
        parts.push({ kind: "ref", module: "Main", name: mainWord });
        continue;
      }
      if (/^[a-z][a-z'-]*$/.test(word) && !ARTICLES[word]) {
        parts.push({ kind: "verb", verb: word });
        continue;
      }
    }
    let rest = m[1].trim();
    const article = ARTICLES[words[0].toLowerCase()];
    if (article) {
      parts.push({ kind: "ref", module: "Main", name: article });
      words.shift();
      rest = rest.slice(rest.search(/\s|$/)).trim();
    }
    if (words.length + (article ? 1 : 0) > 2) {
      problems.push(`${bracket} has more than two words (only an article and a name)`);
    } else if (words.length > 1) {
      problems.push(`${bracket} has two words, but the first isn't A, An, The or Regarding`);
    } else if (article && words.length === 0) {
      problems.push(`${bracket} has ${article} but no name after it`);
    } else if (words.length === 1 && !LEADING_IDENT_RE.test(words[0])) {
      problems.push(`${bracket}: "${words[0]}" doesn't start with a valid name`);
    }
    // The part after the article is code, sent exactly as written: [The King.getNickname()] -> Content.King.getNickname().
    // [scene.x] refers to the file's own `scene` (its SceneMemory), not to Content.
    if (rest) parts.push({ kind: "ref", module: rest.startsWith("scene.") ? null : "Content", name: rest });
  }
  pushText(line.slice(at));
  // The destination spaces references itself, so text next to one drops the spaces on that side.
  const trimmed = parts.flatMap((p, i): TextPart[] => {
    if (p.kind !== "text") return [p];
    let text = p.text;
    if (parts[i - 1] && parts[i - 1].kind !== "text") text = text.trimStart();
    if (parts[i + 1] && parts[i + 1].kind !== "text") text = text.trimEnd();
    return text ? [{ kind: "text", text }] : [];
  });
  return { parts: trimmed, problems };
}

/** A text part as a TypeScript expression: a string literal, or a reference into Main / Content. */
function textPartExpression(p: TextPart): string {
  if (p.kind === "text") return JSON.stringify(p.text);
  if (p.kind === "verb") return `Main.Verb(${JSON.stringify(p.verb)})`;
  return p.module ? `${p.module}.${p.name}` : p.name;
}

/** Settings for a whole dialogue folder, kept in FOLDER_SETTINGS_FILE at its root. */
export interface FolderSettings {
  /** The type image nodes return, as written in Definitions.ts (where Main is imported). */
  imageType: string;
  /**
   * Whether every dialogue export starts with `import * as Main from "../Main";`. Off: the project provides
   * Main some other way (e.g. through the file header), or doesn't use image nodes.
   */
  importMain: boolean;
}

export const FOLDER_SETTINGS_FILE = "dialog-tool.json";
export const DEFAULT_IMAGE_TYPE = "Main.AssetImage";
export const defaultFolderSettings = (): FolderSettings => ({ imageType: DEFAULT_IMAGE_TYPE, importMain: true });

/** Folder settings from a parsed settings file; missing or invalid values fall back to the defaults. */
export function folderSettingsFrom(raw: unknown): FolderSettings {
  const r = (raw ?? {}) as Partial<FolderSettings>;
  const imageType = typeof r.imageType === "string" && r.imageType.trim() ? r.imageType.trim() : DEFAULT_IMAGE_TYPE;
  return { imageType, importMain: r.importMain !== false };
}

/** The shared type definitions, written to the root of the opened folder. */
export const DEFINITIONS_FILE = "Definitions.ts";

/**
 * Every exported file imports its `Dialogue` type from Definitions.ts in the root of the dialogue folder:
 * "./Definitions" from the root itself, plus one "../" for every sub-folder level below it.
 */
export const definitionsImport = (depth = 0) =>
  `import type { Dialogue } from "${depth ? "../".repeat(depth) : "./"}${DEFINITIONS_FILE.replace(/\.ts$/, "")}";`;

/** How many folders deep `folder` is below the opened folder ("" -> 0, "a/b" -> 2). */
const folderDepth = (folder: string) => folder.split("/").filter(Boolean).length;

/**
 * The module specifier that imports the export of the dialogue at `targetJson` (a `.dialog.json` path relative
 * to the opened folder) from a file in `fromFolder`. ("npcs", "town/Mayor.dialog.json") -> "../town/Mayor"
 */
export function relativeModule(fromFolder: string, targetJson: string): string {
  const from = fromFolder.split("/").filter(Boolean);
  const to = targetJson.replace(/\.dialog\.json$/, "").split("/").filter(Boolean);
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  const up = from.length - common;
  return (up ? "../".repeat(up) : "./") + to.slice(common).join("/");
}

/** "npcs/Merchant intro.dialog.json" -> "Merchant_intro": the namespace another dialogue's labels come in as. */
function namespaceFor(targetJson: string): string {
  const base = targetJson.slice(targetJson.lastIndexOf("/") + 1).replace(/\.dialog\.json$/, "");
  let id = base.replace(/[^A-Za-z0-9_$]+/g, "_") || "dialogue";
  if (/^[0-9]/.test(id)) id = "_" + id;
  return id;
}

/** The other dialogues this one's gotos jump into, each with the namespace it's imported as. */
function crossFileImports(settings: ProjectSettings, nodes: DNode[]): Map<string, string> {
  const taken = new Set([
    ...IMPORTED_NAMES,
    toIdentifier(settings.name),
    ...nodes.filter((n) => n.data.kind === "label").map((n) => n.data.content.trim()),
  ]);
  const files = [...new Set(nodes.filter((n) => n.data.kind === "goto" && n.data.file).map((n) => n.data.file!))].sort();
  const result = new Map<string, string>();
  for (const file of files) {
    const base = namespaceFor(file);
    let ns = RESERVED.has(base) ? base + "_" : base;
    for (let i = 2; taken.has(ns); i++) ns = `${base}_${i}`;
    taken.add(ns);
    result.set(file, ns);
  }
  return result;
}

/** What the folder says about one of its dialogues: the const it's exported as, and its label names. */
export interface DialogueInfo {
  constName: string;
  /** The id its memory is kept under in saves (sceneIdFor). */
  sceneId?: string;
  labels: string[];
}

/** The dialogues of a folder, by the path of their `.dialog.json`. */
export type DialogueIndex = Map<string, DialogueInfo>;

/** Names every exported file already has in scope through its imports. */
const IMPORTED_NAMES = ["Main", "Content", "Dialogue", "SceneMemory", "scene"];

/** Why `name` can't be used as a TypeScript identifier, or null if it can. */
export function identifierProblem(name: string): string | null {
  if (!name) return "is empty";
  if (!IDENT_RE.test(name)) return "must start with a letter, _ or $ and contain only letters, digits, _ and $";
  if (RESERVED.has(name)) return "is a reserved word";
  return null;
}

/** "Village elder intro" -> "villageElderIntro" */
export function toIdentifier(name: string): string {
  const parts = name.split(/[^A-Za-z0-9_$]+/).filter(Boolean);
  if (parts.length === 0) return "dialogue";
  let id = parts
    .map((p, i) => (i === 0 ? p[0].toLowerCase() + p.slice(1) : p[0].toUpperCase() + p.slice(1)))
    .join("");
  if (/^[0-9]/.test(id)) id = "_" + id;
  return id;
}

export function fileNameFor(name: string): string {
  const base = name.trim().replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return (base || "dialogue") + ".ts";
}

/** "Text node 1a2b3c4d" — used in problem messages. */
export function describeNode(n: DNode): string {
  return `${KINDS[n.data.kind].label} node ${n.id.slice(0, 8)}`;
}

/**
 * `others`: the other dialogues in the folder, when there is one. Gotos into other files are checked against it.
 * `folderSettings`: the open folder's settings (the defaults without one).
 */
export function validate(
  settings: ProjectSettings,
  nodes: DNode[],
  edges: DEdge[],
  others?: DialogueIndex,
  folderSettings: FolderSettings = defaultFolderSettings(),
): Problem[] {
  const problems: Problem[] = [];
  if (nodes.length === 0) {
    problems.push({ level: "error", message: "The dialogue has no nodes." });
    return problems;
  }

  const start = nodes.find((n) => n.id === settings.startNodeId);
  if (!start) problems.push({ level: "error", message: "No first node is set." });

  // Image nodes and text articles, pronouns and verbs refer to Main: without the Main import, the header has to bring it into scope.
  const usesMain = (n: DNode) =>
    n.data.kind === "image" ||
    (n.data.kind === "text" &&
      n.data.items.some((it) => parseTextLine(singleLine(it.content)).parts.some((p) => p.kind === "verb" || (p.kind === "ref" && p.module === "Main"))));
  const firstMainUser = nodes.find(usesMain);
  if (!folderSettings.importMain && firstMainUser && !/\bMain\b/.test(settings.header)) {
    problems.push({
      level: "warning",
      message:
        "Image nodes and text articles, pronouns and verbs ([The ...], [They], [take]...) refer to Main, but the folder settings turn off the Main import. Import Main in the file header.",
      nodeId: firstMainUser.id,
    });
  }

  // Two dialogues with the same scene id would share (and overwrite) each other's saved memory.
  const sceneId = sceneIdFor(settings);
  const sharing = others && [...others].filter(([, info]) => info.sceneId === sceneId).map(([file]) => file);
  if (sharing?.length) {
    problems.push({
      level: "warning",
      message: `Scene id "${sceneId}" is also used by ${sharing.join(", ")}: their saved memory would be shared. Set another scene id.`,
    });
  }

  const constName = toIdentifier(settings.name);
  const labelOwners = new Map<string, string>();
  for (const n of nodes) {
    const label = describeNode(n);
    const name = n.data.content.trim();
    if (n.data.kind === "label") {
      const bad = identifierProblem(name);
      if (bad) {
        problems.push({ level: "error", message: `${label}: name ${bad}.`, nodeId: n.id });
      } else if (labelOwners.has(name)) {
        problems.push({ level: "error", message: `Label "${name}" is defined more than once.`, nodeId: n.id });
      } else if (name === constName || IMPORTED_NAMES.includes(name)) {
        problems.push({ level: "error", message: `Label "${name}" clashes with a name the export already uses.`, nodeId: n.id });
      } else {
        labelOwners.set(name, n.id);
      }
    }
    if (n.data.kind === "goto") {
      const file = n.data.file;
      // A goto into another dialogue may leave the label out: it then starts that dialogue from its first node.
      const bad = file && !name ? null : identifierProblem(name);
      if (bad) problems.push({ level: "error", message: `${label}: target label ${bad}.`, nodeId: n.id });
      if (file && !name && !others?.has(file)) {
        // Starting a dialogue refers to its exported const, whose name comes from that dialogue's file.
        problems.push({
          level: "error",
          message: `${label} starts ${file}, which isn't in the folder, so its exported name is unknown.`,
          nodeId: n.id,
        });
      } else if (file && others) {
        if (!others.has(file)) {
          problems.push({ level: "warning", message: `${label} jumps into ${file}, which isn't in the folder.`, nodeId: n.id });
        } else if (name && !bad && !others.get(file)!.labels.includes(name)) {
          problems.push({ level: "warning", message: `${label}: ${file} has no label "${name}".`, nodeId: n.id });
        }
      }
    }
    if (n.data.kind === "text") {
      if (n.data.items.length === 0) {
        problems.push({ level: "warning", message: `${label} has no lines.`, nodeId: n.id });
      } else if (n.data.items.some((it) => !it.content.trim())) {
        problems.push({ level: "warning", message: `${label} has an empty line.`, nodeId: n.id });
      }
      for (const it of n.data.items) {
        for (const p of parseTextLine(singleLine(it.content)).problems) {
          problems.push({ level: "warning", message: `${label}: ${p}.`, nodeId: n.id });
        }
      }
    }
    if (n.data.kind === "image" && !n.data.content.trim()) {
      problems.push({ level: "warning", message: `${label} has no content.`, nodeId: n.id });
    }
    if (isMulti(n.data.kind)) {
      if (n.data.items.length === 0) {
        problems.push({ level: "warning", message: `${label} has no entries.`, nodeId: n.id });
      }
      if (n.data.kind === "branch" && n.data.items.some((it) => !it.content.trim())) {
        problems.push({
          level: "warning",
          message: `${label} has an empty condition (exports as false).`,
          nodeId: n.id,
        });
      }
    }
  }

  if (start) {
    // Labels are entry points too (other dialogues may jump to them), and a goto leads to its label.
    const roots = [start.id, ...nodes.filter((n) => n.data.kind === "label").map((n) => n.id)];
    const reachable = new Set<string>(roots);
    const queue = [...roots];
    const gotoTarget = (id: string) => {
      const n = nodes.find((x) => x.id === id);
      // A goto into another file leaves this dialogue, even if a label here has the same name.
      return n?.data.kind === "goto" && !n.data.file ? labelOwners.get(n.data.content.trim()) : undefined;
    };
    while (queue.length) {
      const id = queue.shift()!;
      const targets = edges.filter((e) => e.source === id).map((e) => e.target);
      const jump = gotoTarget(id);
      if (jump) targets.push(jump);
      for (const t of targets) {
        if (!reachable.has(t)) {
          reachable.add(t);
          queue.push(t);
        }
      }
    }
    for (const n of nodes) {
      if (!reachable.has(n.id)) {
        problems.push({
          level: "warning",
          message: `${describeNode(n)} is not reachable from the first node or any label.`,
          nodeId: n.id,
        });
      }
    }
  }
  return problems;
}

function indentLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((l) => (l.trim() ? prefix + l : ""))
    .join("\n");
}

/** `return <expr>;` with the expression's trailing semicolons removed. */
function returnStatement(expr: string, ind: string): string {
  const e = expr.trim().replace(/;+\s*$/, "");
  if (!e.includes("\n")) return `${ind}return ${e};`;
  return `${ind}return (\n${indentLines(e, ind + IND)}\n${ind});`;
}

function fn(body: string, ind: string): string {
  return `() => {\n${body}\n${ind}}`;
}

function typeDefinitions(imageType: string): string {
  const f = (ret: string) => `() => ${ret}`;
  return `export type DialogueNodeId = string;

export interface DialogueScriptNode {
  type: "script";
  content: ${f("void")};
  next: DialogueNodeId | null;
}

export interface DialogueImageNode {
  type: "image";
  content: ${f(imageType)};
  next: DialogueNodeId | null;
}

export interface DialogueTextNode {
  type: "text";
  /**
   * The lines of text, in order. Each line is its pieces: strings, and the values its bracketed parts refer to
   * ("[the King]" -> Main.The, Content.King; "[They]" -> Main.They; "[take]" -> Main.Verb("take")).
   */
  content: ${f("any[][]")};
  next: DialogueNodeId | null;
}

export interface DialogueBranch {
  condition: ${f("boolean")};
  next: DialogueNodeId | null;
}

export interface DialogueBranchNode {
  type: "branch";
  /** Evaluated in order; the first condition that returns true is taken. */
  branches: DialogueBranch[];
  /** Taken when no condition returns true. */
  fallback: DialogueNodeId | null;
}

export interface DialogueChoice {
  text: ${f("string")};
  next: DialogueNodeId | null;
}

export interface DialogueChoiceNode {
  type: "choice";
  choices: DialogueChoice[];
}

export interface DialogueLabelNode {
  type: "label";
  /** Also exported as a const holding this node's id, for gotos to target. */
  name: string;
  next: DialogueNodeId | null;
}

export interface DialogueGotoNode {
  type: "goto";
  /**
   * Where to jump: a label (the id its const holds), or a whole dialogue (start it at its firstNode).
   * Called when the jump is taken; dialogues that jump into each other import each other, and only then are
   * both sure to be loaded.
   */
  next: () => Dialogue | DialogueNodeId;
}

export type DialogueNode =
  | DialogueScriptNode
  | DialogueImageNode
  | DialogueTextNode
  | DialogueBranchNode
  | DialogueChoiceNode
  | DialogueLabelNode
  | DialogueGotoNode;

export interface Dialogue {
  name: string;
  firstNode: DialogueNodeId;
  nodes: Record<DialogueNodeId, DialogueNode>;
}
`;
}

/** The contents of Definitions.ts, which sits in the root of the dialogue folder (next to which Main lives). */
export function generateDefinitions(folderSettings: Pick<FolderSettings, "imageType"> = defaultFolderSettings()): string {
  const imageType = folderSettings.imageType.trim() || DEFAULT_IMAGE_TYPE;
  return [
    // Only the image type can refer to Main; an unused import would fail projects built with noUnusedLocals.
    ...(/\bMain\b/.test(imageType) ? [mainImport(0), ""] : []),
    "// Generated by dialog-tool. Do not edit by hand.",
    "",
    typeDefinitions(imageType),
  ].join("\n");
}

export interface GenerateOptions {
  /**
   * The sub-folder of the dialogue folder the file is saved in ("" = the folder itself, "npcs/town" = two
   * levels down). Imports of Main, Definitions and other dialogues are relative to it.
   */
  folder?: string;
  /** The other dialogues in the folder; a goto that starts one returns its exported const. */
  others?: DialogueIndex;
  /** The open folder's settings (the defaults without one). */
  folderSettings?: FolderSettings;
}

export function generate(
  settings: ProjectSettings,
  nodes: DNode[],
  edges: DEdge[],
  { folder = "", others, folderSettings = defaultFolderSettings() }: GenerateOptions = {},
): string {
  const depth = folderDepth(folder);
  const imports = crossFileImports(settings, nodes);
  const ids = new Set(nodes.map((n) => n.id));
  const next = (nodeId: string, handle: string): string => {
    const e = edges.find((ed) => ed.source === nodeId && (ed.sourceHandle ?? NEXT_HANDLE) === handle);
    return e && ids.has(e.target) ? JSON.stringify(e.target) : "null";
  };

  const ordered = [...nodes].sort(
    (a, b) => Number(b.id === settings.startNodeId) - Number(a.id === settings.startNodeId),
  );

  const i2 = IND.repeat(2);
  const i3 = IND.repeat(3);
  const i4 = IND.repeat(4);
  const i5 = IND.repeat(5);

  const nodeBlocks = ordered.map((n) => {
    const { kind, content, items } = n.data;
    const lines: string[] = [`${i2}${JSON.stringify(n.id)}: {`, `${i3}type: "${kind}",`];
    switch (kind) {
      case "script":
        lines.push(`${i3}content: ${fn(indentLines(content.trimEnd(), i4), i3)},`);
        lines.push(`${i3}next: ${next(n.id, NEXT_HANDLE)},`);
        break;
      case "image": {
        const body = content.trim()
          ? returnStatement(imageExpression(content), i4)
          : `${i4}return undefined as never; // TODO: empty image node`;
        lines.push(`${i3}content: ${fn(body, i3)},`);
        lines.push(`${i3}next: ${next(n.id, NEXT_HANDLE)},`);
        break;
      }
      case "text": {
        // Each line is an array of its pieces. One line stays on one line; several get one per row.
        const strings = items.map(
          (it) => `[${parseTextLine(singleLine(it.content)).parts.map(textPartExpression).join(", ")}]`,
        );
        const body =
          strings.length <= 1
            ? `${i4}return [${strings.join("")}];`
            : [`${i4}return [`, ...strings.map((str) => `${i5}${str},`), `${i4}];`].join("\n");
        lines.push(`${i3}content: ${fn(body, i3)},`);
        lines.push(`${i3}next: ${next(n.id, NEXT_HANDLE)},`);
        break;
      }
      case "branch":
        lines.push(`${i3}branches: [`);
        for (const it of items) {
          const condition = singleLine(it.content);
          const body = condition.trim() ? returnStatement(condition, i5 + IND) : `${i5}${IND}return false;`;
          lines.push(`${i4}{`);
          lines.push(`${i5}condition: ${fn(body, i5)},`);
          lines.push(`${i5}next: ${next(n.id, it.id)},`);
          lines.push(`${i4}},`);
        }
        lines.push(`${i3}],`);
        lines.push(`${i3}fallback: ${next(n.id, FALLBACK_HANDLE)},`);
        break;
      case "choice":
        lines.push(`${i3}choices: [`);
        for (const it of items) {
          lines.push(`${i4}{`);
          lines.push(`${i5}text: ${fn(`${i5}${IND}return ${JSON.stringify(it.content)};`, i5)},`);
          lines.push(`${i5}next: ${next(n.id, it.id)},`);
          lines.push(`${i4}},`);
        }
        lines.push(`${i3}],`);
        break;
      case "label":
        lines.push(`${i3}name: ${JSON.stringify(content.trim())},`);
        lines.push(`${i3}next: ${next(n.id, NEXT_HANDLE)},`);
        break;
      case "goto": {
        // `next` is a function, so it's evaluated only when the jump is taken: dialogues that jump into each
        // other import each other, and while such a cycle loads, one module isn't initialized yet.
        const name = content.trim();
        const file = n.data.file;
        const ns = file ? imports.get(file) : undefined;
        const dialogueConst = file ? others?.get(file)?.constName : undefined;
        const target = ns
          ? name
            ? `${ns}.${name}` // a label of the other dialogue
            : dialogueConst && `${ns}.${dialogueConst}` // the other dialogue itself, from its first node
          : name; // the label's const: defined in this file, or brought into scope by the file header
        const body = target
          ? `${i4}return ${target};`
          : `${i4}return undefined as never; // TODO: ${file && !name ? `${file} not found` : "no target label"}`;
        lines.push(`${i3}next: ${fn(body, i3)},`);
        break;
      }
    }
    lines.push(`${i2}},`);
    return lines.join("\n");
  });

  const first = nodes.find((n) => n.id === settings.startNodeId);
  const constName = toIdentifier(settings.name);
  const out: string[] = [
    sceneMemoryImport(depth),
    ...(folderSettings.importMain ? [mainImport(depth)] : []),
    contentImport(depth),
    definitionsImport(depth),
    ...[...imports].map(([file, ns]) => `import * as ${ns} from ${JSON.stringify(relativeModule(folder, file))};`),
    "",
    ...sceneDeclaration(sceneIdFor(settings)),
    "",
    "// Generated by dialog-tool. Do not edit by hand.",
    "",
  ];
  if (settings.header.trim()) out.push(settings.header.trimEnd(), "");
  const labels = nodes.filter((n) => n.data.kind === "label" && n.data.content.trim());
  if (labels.length) {
    out.push("// Labels: each holds its label node's id, so gotos (here or in other files) can jump to it.");
    for (const n of labels) out.push(`export const ${n.data.content.trim()} = ${JSON.stringify(n.id)};`);
    out.push("");
  }
  out.push(
    `export const ${constName}: Dialogue = {`,
    `${IND}name: ${JSON.stringify(settings.name)},`,
    `${IND}firstNode: ${JSON.stringify(first ? first.id : "")},`,
    `${IND}nodes: {`,
    ...nodeBlocks,
    `${IND}},`,
    `};`,
    "",
  );
  return out.join("\n");
}
