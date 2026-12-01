import { hasItems, singleLine, type DEdge, type DNode, type NodeKind, type ProjectFile, type ProjectSettings, type DialogueNodeData, type NodeItem } from "./types";

/** Short id for edges and branch/choice entries (never exported). */
export const uid = () => Math.random().toString(36).slice(2, 10);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const defaultSettings = (): ProjectSettings => ({
  name: "New dialogue",
  header: "",
  sceneUuid: crypto.randomUUID(),
  sceneId: "",
  startNodeId: null,
});

export function makeNode(kind: NodeKind, position: { x: number; y: number }): DNode {
  return {
    id: crypto.randomUUID(),
    type: "dialogue",
    position,
    data: {
      kind,
      content: "",
      items: hasItems(kind) ? [{ id: uid(), content: "" }] : [],
    },
  };
}

/**
 * Text nodes keep their lines in `items`. Older files had a single `content` string: each of its lines becomes
 * one entry. Line breaks inside an entry are flattened, so every line stays single-line.
 */
function textData(content: string | undefined, items: NodeItem[] | undefined): DialogueNodeData {
  const lines = items?.length
    ? items.map((it) => ({ ...it, content: singleLine(it.content ?? "") }))
    : (content ?? "").split(/\r?\n/).map((line) => ({ id: uid(), content: line }));
  return { kind: "text", content: "", items: lines };
}

export function serialize(settings: ProjectSettings, nodes: DNode[], edges: DEdge[]): ProjectFile {
  return {
    version: 1,
    settings,
    nodes: nodes.map((n) => ({ id: n.id, position: n.position, data: n.data })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      sourceHandle: e.sourceHandle ?? null,
      target: e.target,
    })),
  };
}

export function deserialize(raw: unknown): { settings: ProjectSettings; nodes: DNode[]; edges: DEdge[] } {
  const file = raw as ProjectFile;
  if (!file || file.version !== 1 || !Array.isArray(file.nodes) || !Array.isArray(file.edges)) {
    throw new Error("Not a dialog-tool project file.");
  }
  // Older projects used hand-written node ids; give those nodes UUIDs.
  const idMap = new Map<string, string>();
  for (const n of file.nodes) idMap.set(n.id, UUID_RE.test(n.id) ? n.id : crypto.randomUUID());
  const mapId = (id: string) => idMap.get(id) ?? id;

  // Older project files had settings that are no longer used: `params` (function parameters) and
  // `includeTypes` (the types now live in Definitions.ts).
  const {
    params: _params,
    includeTypes: _includeTypes,
    ...saved
  } = (file.settings ?? {}) as Partial<ProjectSettings> & { params?: unknown; includeTypes?: unknown };
  // Files from before scene ids get one now; it's kept from the next save on.
  const settings: ProjectSettings = { ...defaultSettings(), ...saved };
  if (typeof settings.sceneUuid !== "string" || !settings.sceneUuid) settings.sceneUuid = crypto.randomUUID();
  if (settings.startNodeId) settings.startNodeId = mapId(settings.startNodeId);

  return {
    settings,
    nodes: file.nodes.map((n) => {
      const { kind, content, items } = n.data;
      return {
        id: mapId(n.id),
        type: "dialogue" as const,
        position: n.position,
        data:
          kind === "text"
            ? textData(content, items)
            : kind === "branch"
              ? // Conditions are single-line; older files could have line breaks in them.
                { kind, content: "", items: (items ?? []).map((it) => ({ ...it, content: singleLine(it.content ?? "") })) }
              : kind === "goto" && n.data.file
                ? { kind, content: content ?? "", items: items ?? [], file: n.data.file }
                : { kind, content: content ?? "", items: items ?? [] },
      };
    }),
    edges: file.edges.map((e) => ({ ...e, source: mapId(e.source), target: mapId(e.target) })),
  };
}

export function sampleProject(): ProjectFile {
  const id = {
    portrait: "0b3c6a4e-6f1d-4c55-9a43-2f6f1c0d8a01",
    greeting: "1d7e2b90-3a5c-4e8f-b0d2-7c9a4e6f1b02",
    offer: "2a9f4c13-8b6e-4d21-a7f5-3e1b9c0d4a03",
    canAfford: "3c1e8d5a-2f7b-4a96-8e3c-5d0f7a2b6c04",
    pay: "4e6a0f27-9c3d-4b18-b5e2-8a7c1d3f9e05",
    thanks: "5f2b7c84-1e9a-4d63-9c0f-6b4e8a2d7f06",
    tooPoor: "6a8d3e19-7b2c-4f50-a1d4-9e3f5b7c0a07",
    bye: "7b4f9a62-0d8e-4c35-8f7a-1c6e2b9d3e08",
    offerLabel: "8c5a1b73-4e9f-4d26-b3a8-2d7f0c6e4a09",
    retry: "9d6b2c84-5fa0-4e37-a4b9-3e8a1d7f5b10",
  };
  return {
    version: 1,
    settings: { ...defaultSettings(), name: "Merchant intro", startNodeId: id.portrait },
    nodes: [
      { id: id.portrait, position: { x: -320, y: 0 }, data: { kind: "image", content: "MerchantSmiling", items: [] } },
      { id: id.greeting, position: { x: 0, y: 0 }, data: { kind: "text", content: "", items: [{ id: "l_welcome", content: "Welcome, traveler!" }, { id: "l_map", content: "Care to buy a map?" }] } },
      {
        id: id.offer,
        position: { x: 320, y: 0 },
        data: {
          kind: "choice",
          content: "",
          items: [
            { id: "c_yes", content: "Yes, I'll take it." },
            { id: "c_no", content: "No thanks." },
          ],
        },
      },
      {
        id: id.canAfford,
        position: { x: 660, y: -80 },
        data: { kind: "branch", content: "", items: [{ id: "b_rich", content: "player.gold >= 10" }] },
      },
      { id: id.pay, position: { x: 1000, y: -160 }, data: { kind: "script", content: "player.gold -= 10;\nplayer.metMerchant = true;", items: [] } },
      { id: id.thanks, position: { x: 1320, y: -160 }, data: { kind: "text", content: "", items: [{ id: "l_thanks", content: "Pleasure doing business!" }] } },
      { id: id.tooPoor, position: { x: 1000, y: 60 }, data: { kind: "text", content: "", items: [{ id: "l_poor", content: "Come back when you have 10 gold." }] } },
      { id: id.bye, position: { x: 660, y: 180 }, data: { kind: "text", content: "", items: [{ id: "l_bye", content: "Safe travels, then." }] } },
      { id: id.offerLabel, position: { x: 160, y: 160 }, data: { kind: "label", content: "MerchantOffer", items: [] } },
      { id: id.retry, position: { x: 1320, y: 60 }, data: { kind: "goto", content: "MerchantOffer", items: [] } },
    ],
    edges: [
      { id: "e1", source: id.portrait, sourceHandle: "next", target: id.greeting },
      { id: "e2", source: id.greeting, sourceHandle: "next", target: id.offerLabel },
      { id: "e2b", source: id.offerLabel, sourceHandle: "next", target: id.offer },
      { id: "e3", source: id.offer, sourceHandle: "c_yes", target: id.canAfford },
      { id: "e4", source: id.offer, sourceHandle: "c_no", target: id.bye },
      { id: "e5", source: id.canAfford, sourceHandle: "b_rich", target: id.pay },
      { id: "e6", source: id.canAfford, sourceHandle: "fallback", target: id.tooPoor },
      { id: "e7", source: id.pay, sourceHandle: "next", target: id.thanks },
      { id: "e8", source: id.tooPoor, sourceHandle: "next", target: id.retry },
    ],
  };
}
