import type { Edge, Node } from "@xyflow/react";

export type NodeKind = "script" | "image" | "text" | "branch" | "choice" | "label" | "goto";

/** One entry of a Branching (a condition), Choices (an option text) or Text (a line) node. */
export interface NodeItem {
  id: string;
  content: string;
}

export interface DialogueNodeData extends Record<string, unknown> {
  kind: NodeKind;
  /** Body for script / image nodes; the name for label / goto nodes. Unused ("") for the others. */
  content: string;
  /** Entries for branch / choice nodes (one output each), and the lines of a text node (single-line). */
  items: NodeItem[];
  /**
   * Goto nodes only: the other dialogue the target label is in, as the path of its `.dialog.json` relative to
   * the opened folder. Absent: the label is in this dialogue (or brought into scope by the file header).
   */
  file?: string;
}

export type DNode = Node<DialogueNodeData, "dialogue">;

export interface ProjectSettings {
  /** Dialogue name; used for the export file name and the exported const. */
  name: string;
  /** Emitted verbatim at the top of the exported file (imports, etc). */
  header: string;
  /**
   * A UUID chosen when the dialogue is created and never changed (renaming or moving the file keeps it): by
   * default, the id its memory is kept under in saves (see sceneIdFor).
   */
  sceneUuid: string;
  /** Overrides sceneUuid as the id its memory is kept under in saves (`SceneMemory.Create(id)`). Blank: sceneUuid. */
  sceneId?: string;
  /** Id of the first node (exported as `firstNode`). */
  startNodeId: string | null;
}

export interface ProjectFile {
  version: 1;
  settings: ProjectSettings;
  nodes: { id: string; position: { x: number; y: number }; data: DialogueNodeData }[];
  edges: { id: string; source: string; sourceHandle: string | null; target: string }[];
}

export interface Problem {
  level: "error" | "warning";
  message: string;
  nodeId?: string;
}

/** Source handle id for the single output of script / image / text nodes. */
export const NEXT_HANDLE = "next";
/** Source handle id for the "no condition matched" output of branch nodes. */
export const FALLBACK_HANDLE = "fallback";

/** Kinds with an output per entry. */
export const isMulti = (kind: NodeKind) => kind === "branch" || kind === "choice";

/** Kinds whose content is a list of entries rather than a single `content` string. */
export const hasItems = (kind: NodeKind) => isMulti(kind) || kind === "text";

/** Text lines are single-line: line breaks become spaces. */
export const singleLine = (text: string) => text.replace(/\r?\n/g, " ");

export const KINDS: Record<
  NodeKind,
  { label: string; color: string; placeholder: string; itemLabel?: string }
> = {
  text: { label: "Text", color: "#5b9cf0", placeholder: "Hello, traveler!", itemLabel: "Line" },
  choice: {
    label: "Choices",
    color: "#62b86a",
    placeholder: "Sure, here you go.",
    itemLabel: "Choice",
  },
  branch: {
    label: "Branching",
    color: "#e0646f",
    placeholder: "player.gold >= 10",
    itemLabel: "Condition",
  },
  script: { label: "Script", color: "#b57ad9", placeholder: "player.gold -= 10;" },
  image: { label: "Image", color: "#d9a84a", placeholder: "HeroSmiling" },
  label: { label: "Label", color: "#4fb8b0", placeholder: "MerchantGreeting" },
  goto: { label: "Goto", color: "#8a93a6", placeholder: "MerchantGreeting" },
};

export type DEdge = Edge;
