import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Connection,
  type DefaultEdgeOptions,
  type NodeTypes,
} from "@xyflow/react";
import DialogueNode, { StartNodeContext } from "./components/DialogueNode";
import Inspector from "./components/Inspector";
import ProjectPanel from "./components/ProjectPanel";
import { fileNameFor, generate, validate } from "./codegen";
import { defaultSettings, deserialize, makeNode, sampleProject, serialize, uid } from "./project";
import {
  KINDS,
  NEXT_HANDLE,
  type DEdge,
  type DNode,
  type DialogueNodeData,
  type NodeKind,
  type ProjectSettings,
} from "./types";

const STORAGE_KEY = "dialog-tool:project";
const nodeTypes: NodeTypes = { dialogue: DialogueNode };
const defaultEdgeOptions: DefaultEdgeOptions = {
  type: "smoothstep",
  markerEnd: { type: MarkerType.ArrowClosed },
};

function loadInitial() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return deserialize(JSON.parse(saved));
  } catch {
    /* fall through to the sample */
  }
  return deserialize(sampleProject());
}

function download(fileName: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

type Tab = "node" | "project" | "code";

export default function App() {
  const initial = useMemo(loadInitial, []);
  const [nodes, setNodes, onNodesChange] = useNodesState<DNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<DEdge>(initial.edges);
  const [settings, setSettings] = useState<ProjectSettings>(initial.settings);
  const [tab, setTab] = useState<Tab>("project");
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const rf = useReactFlow<DNode, DEdge>();

  // Fit the whole graph into view once every node has been measured (on load and on Open).
  const [pendingFit, setPendingFit] = useState(true);
  const nodesInitialized = useNodesInitialized();
  useEffect(() => {
    if (pendingFit && nodesInitialized) {
      rf.fitView({ padding: "60px", maxZoom: 1 });
      setPendingFit(false);
    }
  }, [pendingFit, nodesInitialized, rf]);

  // Autosave.
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize(settings, nodes, edges)));
    } catch {
      /* storage unavailable */
    }
  }, [settings, nodes, edges]);

  const selected = nodes.filter((n) => n.selected);
  const selectedNode = selected.length === 1 ? selected[0] : null;
  const selectedId = selectedNode?.id ?? null;

  useEffect(() => {
    if (selectedId) setTab("node");
    else setTab((t) => (t === "node" ? "project" : t));
  }, [selectedId]);

  const problems = useMemo(() => validate(settings, nodes, edges), [settings, nodes, edges]);
  const errors = problems.filter((p) => p.level === "error");
  const code = useMemo(
    () => (tab === "code" ? generate(settings, nodes, edges) : ""),
    [tab, settings, nodes, edges],
  );

  const patchSettings = (patch: Partial<ProjectSettings>) => setSettings((s) => ({ ...s, ...patch }));

  const updateNode = (id: string, patch: Partial<DialogueNodeData>) => {
    const current = nodes.find((n) => n.id === id);
    if (current && patch.items) {
      // Drop connections whose entry was removed.
      const keep = new Set(patch.items.map((i) => i.id));
      const removed = new Set(current.data.items.filter((i) => !keep.has(i.id)).map((i) => i.id));
      if (removed.size) {
        setEdges((es) => es.filter((e) => !(e.source === id && removed.has(e.sourceHandle ?? ""))));
      }
    }
    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)));
  };

  const onConnect = useCallback(
    (c: Connection) => {
      // Each output leads to exactly one node: replace any existing edge from it.
      const handle = c.sourceHandle ?? NEXT_HANDLE;
      setEdges((es) =>
        addEdge(
          { ...c, sourceHandle: handle, id: uid() },
          es.filter((e) => !(e.source === c.source && (e.sourceHandle ?? NEXT_HANDLE) === handle)),
        ),
      );
    },
    [setEdges],
  );

  const addNode = (kind: NodeKind) => {
    const el = document.querySelector(".canvas");
    const rect = el?.getBoundingClientRect();
    const center = rect
      ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 0, y: 0 };
    const jitter = () => (Math.random() - 0.5) * 60;
    const node = makeNode(kind, { x: center.x - 110 + jitter(), y: center.y - 40 + jitter() });
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), { ...node, selected: true }]);
    if (!settings.startNodeId || !nodes.some((n) => n.id === settings.startNodeId)) {
      patchSettings({ startNodeId: node.id });
    }
  };

  const deleteNode = (id: string) => {
    rf.deleteElements({ nodes: [{ id }] });
  };

  const focusNode = (id: string) => {
    const n = nodes.find((x) => x.id === id);
    if (!n) return;
    setNodes((ns) => ns.map((x) => ({ ...x, selected: x.id === id })));
    rf.setCenter(n.position.x + 110, n.position.y + 40, { zoom: 1.1, duration: 300 });
  };

  const newProject = () => {
    if (!window.confirm("Discard the current dialogue and start a new one?")) return;
    setNodes([]);
    setEdges([]);
    setSettings(defaultSettings());
  };

  const openProject = async (file: File) => {
    try {
      const loaded = deserialize(JSON.parse(await file.text()));
      setNodes(loaded.nodes);
      setEdges(loaded.edges);
      setSettings(loaded.settings);
      setPendingFit(true);
    } catch (err) {
      window.alert(`Could not open ${file.name}: ${(err as Error).message}`);
    }
  };

  const saveProject = () => {
    const json = JSON.stringify(serialize(settings, nodes, edges), null, 2);
    download(fileNameFor(settings.name).replace(/\.ts$/, ".dialog.json"), json, "application/json");
  };

  const exportTs = () => {
    if (errors.length) {
      setTab("project");
      return;
    }
    download(fileNameFor(settings.name), generate(settings, nodes, edges), "text/typescript");
  };

  const copyCode = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="app">
      <header className="toolbar">
        <strong className="brand">Dialog Tool</strong>
        <div className="group">
          {(Object.keys(KINDS) as NodeKind[]).map((k) => (
            <button key={k} className="add" style={{ borderColor: KINDS[k].color }} onClick={() => addNode(k)}>
              + {KINDS[k].label}
            </button>
          ))}
        </div>
        <div className="group right">
          <button onClick={newProject}>New</button>
          <button onClick={() => fileInput.current?.click()}>Open…</button>
          <button onClick={saveProject}>Save project</button>
          <button
            className="primary"
            onClick={exportTs}
            title={errors.length ? "Fix the errors listed in the Dialogue tab first" : "Download the .ts file"}
          >
            Export .ts{errors.length > 0 && ` (${errors.length} error${errors.length > 1 ? "s" : ""})`}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) openProject(f);
              e.target.value = "";
            }}
          />
        </div>
      </header>

      <main className="workspace">
        <div className="canvas">
          <StartNodeContext.Provider value={settings.startNodeId}>
            <ReactFlow<DNode, DEdge>
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              nodeTypes={nodeTypes}
              defaultEdgeOptions={defaultEdgeOptions}
              deleteKeyCode={["Backspace", "Delete"]}
              forceColorMode="dark"
            >
              <Background gap={20} />
              <Controls />
              <MiniMap pannable zoomable nodeColor={(n) => KINDS[(n as DNode).data.kind].color} />
            </ReactFlow>
          </StartNodeContext.Provider>
        </div>

        <aside className="sidebar">
          <nav className="tabs">
            <button className={tab === "node" ? "active" : ""} disabled={!selectedNode} onClick={() => setTab("node")}>
              Node
            </button>
            <button className={tab === "project" ? "active" : ""} onClick={() => setTab("project")}>
              Dialogue
              {errors.length > 0 && <span className="count error">{errors.length}</span>}
            </button>
            <button className={tab === "code" ? "active" : ""} onClick={() => setTab("code")}>
              TypeScript
            </button>
          </nav>

          <div className="tab-body">
            {tab === "node" && selectedNode && (
              <Inspector
                key={selectedNode.id}
                node={selectedNode}
                isStart={settings.startNodeId === selectedNode.id}
                labelNames={nodes.filter((n) => n.data.kind === "label").map((n) => n.data.content.trim()).filter(Boolean)}
                onChange={(patch) => updateNode(selectedNode.id, patch)}
                onSetStart={() => patchSettings({ startNodeId: selectedNode.id })}
                onDelete={() => deleteNode(selectedNode.id)}
              />
            )}
            {tab === "project" && (
              <ProjectPanel settings={settings} problems={problems} onChange={patchSettings} onSelectNode={focusNode} />
            )}
            {tab === "code" && (
              <div className="panel code-panel">
                <div className="row">
                  <button onClick={copyCode}>{copied ? "Copied!" : "Copy"}</button>
                  <button className="primary" onClick={exportTs} disabled={errors.length > 0}>
                    Download {fileNameFor(settings.name)}
                  </button>
                </div>
                {errors.length > 0 && (
                  <p className="error-text">Fix the errors in the Dialogue tab before exporting.</p>
                )}
                <pre className="code-view">{code}</pre>
              </div>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
