import type { Edge, Node } from "@xyflow/react";

export type NodeKind = "script" | "image" | "text" | "branch" | "choice" | "label" | "goto";

/** One entry of a Branching (a condition) or Choices (an option text) node. */
export interface NodeItem {
  id: string;
  content: string;
}

export interface DialogueNodeData extends Record<string, unknown> {
  kind: NodeKind;
  /** Body for script / image / text nodes. */
  content: string;
  /** Entries for branch / choice nodes. */
  items: NodeItem[];
}

export type DNode = Node<DialogueNodeData, "dialogue">;

export interface ProjectSettings {
  /** Dialogue name; used for the export file name and the exported const. */
  name: string;
  /** Parameter list given to every generated function, e.g. `ctx: GameContext`. */
  params: string;
  /** Emitted verbatim at the top of the exported file (imports, etc). */
  header: string;
  /** Whether the exported file declares its own Dialogue types. */
  includeTypes: boolean;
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

export const isMulti = (kind: NodeKind) => kind === "branch" || kind === "choice";

export const KINDS: Record<
  NodeKind,
  { label: string; color: string; placeholder: string; itemLabel?: string }
> = {
  text: { label: "Text", color: "#5b9cf0", placeholder: "Hello, traveler!" },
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
