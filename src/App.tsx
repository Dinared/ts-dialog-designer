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
  type FinalConnectionState,
  type NodeTypes,
} from "@xyflow/react";
import DialogueNode, { GotoContext, StartNodeContext } from "./components/DialogueNode";
import Inspector from "./components/Inspector";
import ProjectPanel from "./components/ProjectPanel";
import FileTree from "./components/FileTree";
import NodeTypeMenu from "./components/NodeTypeMenu";
import { Highlighted } from "./components/Code";
import FolderSettingsDialog from "./components/FolderSettingsDialog";
import {
  DEFINITIONS_FILE,
  FOLDER_SETTINGS_FILE,
  defaultFolderSettings,
  fileNameFor,
  generate,
  generateDefinitions,
  validate,
  type DialogueIndex,
  type FolderSettings,
} from "./codegen";
import { defaultSettings, deserialize, makeNode, sampleProject, serialize, uid } from "./project";
import {
  createFolder,
  dirOf,
  ensurePermission,
  joinPath,
  jsonNameFor,
  pickFolder,
  readDialogueIndex,
  readFolderSettings,
  writeFolderSettings,
  recallFolder,
  readText,
  rememberFolder,
  removeFile,
  scanFolder,
  supportsFolders,
  tsNameForJson,
  writeText,
} from "./folder";
import {
  KINDS,
  NEXT_HANDLE,
  isMulti,
  type DEdge,
  type DNode,
  type DialogueNodeData,
  type NodeKind,
  type ProjectSettings,
} from "./types";

const STORAGE_KEY = "dialog-tool:project";
/** The `.dialog.json` in the open folder that the autosaved project belongs to. */
const FILE_KEY = "dialog-tool:file";
/** The sub-folder an unsaved dialogue will be saved into. */
const FOLDER_KEY = "dialog-tool:folder";
/** Whether every change is saved to the folder right away ("1") or only on Save. */
const AUTOSAVE_KEY = "dialog-tool:autosave";
/** Changes this close together (e.g. while dragging a node or typing) are written in one save. */
const AUTOSAVE_DELAY = 250;
const nodeTypes: NodeTypes = { dialogue: DialogueNode };
const defaultEdgeOptions: DefaultEdgeOptions = {
  type: "smoothstep",
  markerEnd: { type: MarkerType.ArrowClosed },
};

type Loaded = ReturnType<typeof deserialize>;

/** The project as it's written to disk; comparing these tells whether there are unsaved changes. */
const snapshotOf = (p: Loaded) => JSON.stringify(serialize(p.settings, p.nodes, p.edges));

function loadInitial(): { project: Loaded; isSample: boolean } {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return { project: deserialize(JSON.parse(saved)), isSample: false };
  } catch {
    /* fall through to the sample */
  }
  return { project: deserialize(sampleProject()), isSample: true };
}

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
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

/** Where a goto jump came from, so it can be undone with "Back". */
interface JumpBack {
  /** The dialogue the jump started in (null: the open one was never saved). */
  file: string | null;
  /** The goto node the jump started from. */
  nodeId: string;
  /** The node the jump selected; selecting any other node drops the way back. */
  target: string;
}

/** Where to land in a dialogue opened by a jump: a label by name (null: the first node), or a node by id. */
type JumpTarget = { label: string | null } | { nodeId: string };

/** The right panel's width: dragged by its left edge, remembered in the browser. */
const SIDEBAR_KEY = "dialog-tool:sidebar-width";
const SIDEBAR_DEFAULT = 380;
const SIDEBAR_MIN = 280;
/** Always leave the canvas at least this much room. */
const CANVAS_MIN = 320;

/** `w` is in the panel's own (unzoomed) pixels; at `zoom` it takes `w * zoom` pixels of the window. */
const clampSidebar = (w: number, zoom: number) =>
  Math.round(Math.max(SIDEBAR_MIN, Math.min(w, (window.innerWidth - CANVAS_MIN) / zoom)));

/**
 * The zoom level of the panels around the canvas (toolbar, files, side panel, dialogs), picked in the toolbar and
 * remembered in the browser. The canvas isn't zoomed with them: it has its own zoom.
 */
const ZOOM_KEY = "dialog-tool:zoom";
const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** A connection that was dropped on empty canvas, waiting for a node type to be picked. */
interface PendingDrop {
  /** Where it was dropped, in screen and in flow coordinates. */
  screen: { x: number; y: number };
  flow: { x: number; y: number };
  nodeId: string;
  /** The handle the drag started from: a node's output ("source") or its input ("target"). */
  handleId: string | null;
  handleType: "source" | "target";
}

/** Canvas node width (see .dnode) and where its handles sit, for placing a node under the cursor. */
const NODE_WIDTH = 230;
const INPUT_HANDLE_Y = 16;
const OUTPUT_HANDLE_Y = 45;
/** `auto`: reported by an auto-save, so the next successful auto-save clears it. */
type Status = { text: string; level: "info" | "warning" | "error"; auto?: boolean };

export default function App() {
  const initial = useMemo(loadInitial, []);
  const [nodes, setNodes, onNodesChange] = useNodesState<DNode>(initial.project.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<DEdge>(initial.project.edges);
  const [settings, setSettings] = useState<ProjectSettings>(initial.project.settings);
  const [tab, setTab] = useState<Tab>("project");
  const [copied, setCopied] = useState(false);

  const [zoom, setZoomState] = useState(() => {
    const saved = Number(storageGet(ZOOM_KEY));
    return ZOOM_LEVELS.includes(saved) ? saved : 1;
  });
  const setZoom = (z: number) => {
    setZoomState(z);
    storageSet(ZOOM_KEY, z === 1 ? null : String(z));
  };
  /** Steps to the next zoom level up (+1) or down (-1). */
  const stepZoom = (dir: 1 | -1) => {
    const i = ZOOM_LEVELS.indexOf(zoom);
    setZoom(ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, i + dir))]);
  };
  useEffect(() => {
    document.documentElement.style.setProperty("--ui-zoom", String(zoom));
  }, [zoom]);

  const [sidebarWidth, setSidebarWidthState] = useState(() => {
    const saved = Number(storageGet(SIDEBAR_KEY));
    return clampSidebar(saved > 0 ? saved : SIDEBAR_DEFAULT, zoom);
  });
  const setSidebarWidth = (w: number) => {
    const width = clampSidebar(w, zoom);
    setSidebarWidthState(width);
    storageSet(SIDEBAR_KEY, String(width));
  };
  // Keep it within bounds when the window shrinks or the panels are zoomed in.
  useEffect(() => {
    const onResize = () => setSidebarWidthState((w) => clampSidebar(w, zoom));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [zoom]);

  const startSidebarDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    document.body.classList.add("resizing");
    // The pointer moves in window pixels; the width is in the zoomed panel's pixels.
    const onMove = (ev: PointerEvent) => setSidebarWidth(startWidth + (startX - ev.clientX) / zoom);
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("resizing");
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  const onSidebarHandleKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 80 : 20;
    if (e.key === "ArrowLeft") setSidebarWidth(sidebarWidth + step);
    else if (e.key === "ArrowRight") setSidebarWidth(sidebarWidth - step);
    else return;
    e.preventDefault();
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const rf = useReactFlow<DNode, DEdge>();

  // Once every node has been measured (on load and on Open), fit the whole graph into view, or, after a goto
  // jumped into this dialogue, center on the node it jumped to.
  const [pendingFit, setPendingFit] = useState(true);
  const [pendingCenter, setPendingCenter] = useState<string | null>(null);
  const nodesInitialized = useNodesInitialized();
  useEffect(() => {
    if (!pendingFit || !nodesInitialized) return;
    const target = pendingCenter ? rf.getNode(pendingCenter) : undefined;
    if (target) {
      const w = target.measured?.width ?? 0;
      const h = target.measured?.height ?? 0;
      rf.setCenter(target.position.x + w / 2, target.position.y + h / 2, { zoom: 1.1 });
    } else {
      rf.fitView({ padding: "60px", maxZoom: 1 });
    }
    setPendingFit(false);
    setPendingCenter(null);
  }, [pendingFit, pendingCenter, nodesInitialized, rf]);

  // The project as it would be saved, and the last version known to be on disk.
  const snapshot = useMemo(() => snapshotOf({ settings, nodes, edges }), [settings, nodes, edges]);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(() =>
    initial.isSample ? snapshotOf(initial.project) : null,
  );

  // Autosave to the browser, so a reload never loses work.
  useEffect(() => storageSet(STORAGE_KEY, snapshot), [snapshot]);

  // ---- Folder ----
  const [dir, setDir] = useState<FileSystemDirectoryHandle | null>(null);
  /** A folder from a previous session that needs a click to get access again. */
  const [rememberedDir, setRememberedDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  /** Path of the open dialogue's `.dialog.json`, relative to the opened folder; null until it's saved. */
  const [currentFile, setCurrentFileState] = useState<string | null>(() => storageGet(FILE_KEY));
  /** Sub-folder the open dialogue is saved in ("" = the opened folder). Changing it moves the files on save. */
  const [folder, setFolderState] = useState<string>(() => {
    const file = storageGet(FILE_KEY);
    return file !== null ? dirOf(file) : (storageGet(FOLDER_KEY) ?? "");
  });
  const dirty = snapshot !== savedSnapshot || (currentFile !== null && dirOf(currentFile) !== folder);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);

  const setCurrentFile = (path: string | null) => {
    setCurrentFileState(path);
    storageSet(FILE_KEY, path);
  };
  const setFolder = (path: string) => {
    setFolderState(path);
    storageSet(FOLDER_KEY, path);
  };

  const showStatus = (text: string, level: Status["level"] = "info", auto = false) => setStatus({ text, level, auto });

  const [autosave, setAutosaveState] = useState(() => storageGet(AUTOSAVE_KEY) === "1");
  const setAutosave = (on: boolean) => {
    setAutosaveState(on);
    storageSet(AUTOSAVE_KEY, on ? "1" : null);
  };
  /** What auto-save compares: the project and the folder it's saved in. */
  const autosaveKeyOf = (inFolder: string, snap: string) => `${inFolder}\u0000${snap}`;
  /**
   * A state auto-save must leave alone until it changes: one whose save just failed (so it isn't retried in a
   * loop), or a never-saved dialogue that was only carried into a newly opened folder, not edited.
   */
  const autosaveSkip = useRef<string | null>(null);
  useEffect(() => {
    if (status?.level !== "info") return;
    const t = setTimeout(() => setStatus(null), 3000);
    return () => clearTimeout(t);
  }, [status]);

  /** Settings for the whole open folder (from its dialog-tool.json), and whether their dialog is open. */
  const [folderSettings, setFolderSettings] = useState<FolderSettings>(defaultFolderSettings);
  const [showFolderSettings, setShowFolderSettings] = useState(false);

  /** Every dialogue in the folder (exported name, labels), for gotos into other dialogues. */
  const [dialogueIndex, setDialogueIndex] = useState<DialogueIndex>(new Map());

  const refreshFiles = async (d = dir) => {
    if (!d) return;
    const tree = await scanFolder(d);
    setFiles(tree.files);
    setFolders(tree.folders);
    setDialogueIndex(await readDialogueIndex(d, tree.files));
    return tree;
  };

  /** Starts working in `d`. `keepFile`: the open dialogue belongs to this folder (it's the one from last time). */
  const connectFolder = async (d: FileSystemDirectoryHandle, keepFile: boolean) => {
    const tree = (await refreshFiles(d))!;
    setFolderSettings(await readFolderSettings(d));
    setDir(d);
    setRememberedDir(null);
    rememberFolder(d);
    const file = keepFile ? currentFile : null;
    const nextFolder = !keepFile || !(folder === "" || tree.folders.includes(folder)) ? "" : folder;
    if (nextFolder !== folder) setFolder("");
    if (file && tree.files.includes(file)) {
      // Compare the autosaved work with what's on disk, so unsaved changes still show as unsaved.
      try {
        setSavedSnapshot(snapshotOf(deserialize(JSON.parse(await readText(d, file)))));
      } catch {
        setSavedSnapshot(null);
      }
    } else {
      setCurrentFile(null);
      setSavedSnapshot(null);
      // Opening a folder isn't a change: auto-save writes this dialogue there only once it's edited.
      autosaveSkip.current = autosaveKeyOf(nextFolder, snapshot);
    }
  };

  // Reconnect to last session's folder: silently if the browser still grants access, else offer a button.
  useEffect(() => {
    if (!supportsFolders) return;
    let cancelled = false;
    (async () => {
      const d = await recallFolder();
      if (!d || cancelled) return;
      if (await ensurePermission(d, false)) {
        if (!cancelled) await connectFolder(d, true);
      } else if (!cancelled) {
        setRememberedDir(d);
      }
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const openFolder = async () => {
    try {
      const d = await pickFolder();
      if (!d) return;
      const same = !!(dir ?? rememberedDir) && (await d.isSameEntry((dir ?? rememberedDir)!));
      await connectFolder(d, same);
    } catch (err) {
      showStatus(`Could not open the folder: ${(err as Error).message}`, "error");
    }
  };

  const reopenFolder = async () => {
    if (!rememberedDir) return;
    try {
      if (await ensurePermission(rememberedDir, true)) await connectFolder(rememberedDir, true);
      else showStatus(`No access to ${rememberedDir.name}.`, "error");
    } catch (err) {
      showStatus(`Could not open ${rememberedDir.name}: ${(err as Error).message}`, "error");
    }
  };

  const closeFolder = () => {
    setJumpBack(null);
    setShowFolderSettings(false);
    setFolderSettings(defaultFolderSettings());
    setDir(null);
    setFiles([]);
    setFolders([]);
    setDialogueIndex(new Map());
    setCurrentFile(null);
    setFolder("");
    setSavedSnapshot(null);
    rememberFolder(null);
  };

  const confirmDiscard = () => !dirty || window.confirm("Discard unsaved changes to the current dialogue?");

  const loadProject = (loaded: Loaded) => {
    setNodes(loaded.nodes);
    setEdges(loaded.edges);
    setSettings(loaded.settings);
    setPendingFit(true);
  };

  /**
   * Opens a dialogue of the folder. `jump`: a goto (or going back from one) led here, so select and show
   * `jump.to`; `jump.back` is where to offer going back to.
   */
  const openFile = async (path: string, jump?: { to: JumpTarget; back?: Omit<JumpBack, "target"> }) => {
    if (!dir || path === currentFile || !confirmDiscard()) return;
    try {
      const raw = JSON.parse(await readText(dir, path));
      const loaded = deserialize(raw);
      let target: string | null | undefined;
      if (jump) {
        const to = jump.to;
        target =
          "nodeId" in to
            ? loaded.nodes.find((n) => n.id === to.nodeId)?.id
            : to.label
              ? loaded.nodes.find((n) => n.data.kind === "label" && n.data.content.trim() === to.label)?.id
              : loaded.settings.startNodeId;
        if (target) {
          loaded.nodes = loaded.nodes.map((n) => (n.id === target ? { ...n, selected: true } : n));
          setPendingCenter(target);
        }
      }
      loadProject(loaded);
      // Opening a file any other way (or going back) leaves no way back.
      setJumpBack(jump?.back && target ? { ...jump.back, target } : null);
      setCurrentFile(path);
      setFolder(dirOf(path));
      // A file from before scene ids just got its UUID: it shows as unsaved until that's written.
      const hadUuid = typeof raw?.settings?.sceneUuid === "string" && raw.settings.sceneUuid;
      setSavedSnapshot(snapshotOf(hadUuid ? loaded : { ...loaded, settings: { ...loaded.settings, sceneUuid: "" } }));
    } catch (err) {
      showStatus(`Could not open ${path}: ${(err as Error).message}`, "error");
    }
  };

  const newFolder = async (path: string) => {
    if (!dir) return false;
    try {
      await createFolder(dir, path);
      await refreshFiles();
      return true;
    } catch (err) {
      showStatus(`Could not create ${path}: ${(err as Error).message}`, "error");
      return false;
    }
  };

  const selected = nodes.filter((n) => n.selected);
  const selectedNode = selected.length === 1 ? selected[0] : null;
  const selectedId = selectedNode?.id ?? null;

  useEffect(() => {
    if (selectedId) setTab("node");
    else setTab((t) => (t === "node" ? "project" : t));
  }, [selectedId]);

  // The other dialogues a goto can jump into (not this one: its own labels are reached without a file).
  const otherDialogues = useMemo<DialogueIndex | undefined>(() => {
    if (!dir) return undefined;
    const others = new Map(dialogueIndex);
    if (currentFile) others.delete(currentFile);
    return others;
  }, [dir, dialogueIndex, currentFile]);

  const problems = useMemo(
    () => validate(settings, nodes, edges, otherDialogues, folderSettings),
    [settings, nodes, edges, otherDialogues, folderSettings],
  );
  const errors = problems.filter((p) => p.level === "error");
  const code = useMemo(
    () => (tab === "code" ? generate(settings, nodes, edges, { folder, others: otherDialogues, folderSettings }) : ""),
    [tab, settings, nodes, edges, folder, otherDialogues, folderSettings],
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

  /** Adds a node and selects it (which focuses its content in the Node tab); the first node of an empty dialogue becomes its first node. */
  const insertNode = (node: DNode) => {
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), { ...node, selected: true }]);
    if (!settings.startNodeId || !nodes.some((n) => n.id === settings.startNodeId)) {
      patchSettings({ startNodeId: node.id });
    }
  };

  const addNode = (kind: NodeKind) => {
    const el = document.querySelector(".canvas");
    const rect = el?.getBoundingClientRect();
    const center = rect
      ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 0, y: 0 };
    const jitter = () => (Math.random() - 0.5) * 60;
    insertNode(makeNode(kind, { x: center.x - 110 + jitter(), y: center.y - 40 + jitter() }));
  };

  // Dropping a connection on empty canvas offers to create a node there, already connected.
  const [pendingDrop, setPendingDrop] = useState<PendingDrop | null>(null);

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (state.isValid || !state.fromNode || !state.fromHandle) return;
      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      if (!point) return;
      const screen = { x: point.clientX, y: point.clientY };
      // Only on empty canvas: not on a node, handle, edge or control. (A touch event's target is where the
      // touch started, so look at what's under the release point instead.)
      if (!document.elementFromPoint(screen.x, screen.y)?.classList.contains("react-flow__pane")) return;
      setPendingDrop({
        screen,
        flow: rf.screenToFlowPosition(screen),
        nodeId: state.fromNode.id,
        handleId: state.fromHandle.id ?? null,
        handleType: state.fromHandle.type,
      });
    },
    [rf],
  );

  const closeDropMenu = useCallback(() => setPendingDrop(null), []);

  const createFromDrop = (kind: NodeKind) => {
    const drop = pendingDrop;
    setPendingDrop(null);
    if (!drop) return;
    if (drop.handleType === "source") {
      // Dragged from an output: the new node's input sits under the cursor.
      const node = makeNode(kind, { x: drop.flow.x, y: drop.flow.y - INPUT_HANDLE_Y });
      insertNode(node);
      onConnect({ source: drop.nodeId, sourceHandle: drop.handleId, target: node.id, targetHandle: null });
    } else {
      // Dragged backwards from an input: the new node's (first) output sits under the cursor and leads to it.
      const node = makeNode(kind, { x: drop.flow.x - NODE_WIDTH, y: drop.flow.y - OUTPUT_HANDLE_Y });
      insertNode(node);
      const handle = isMulti(kind) ? node.data.items[0].id : NEXT_HANDLE;
      onConnect({ source: node.id, sourceHandle: handle, target: drop.nodeId, targetHandle: null });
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

  // Gotos can jump to labels in this dialogue. Label names map to their node (the first, if a name is
  // defined twice). Rebuilt only when labels change, not on every node move, so canvas nodes don't all re-render.
  const labelKey = nodes
    .filter((n) => n.data.kind === "label" && n.data.content.trim())
    .map((n) => `${n.data.content.trim()}\u0000${n.id}`)
    .join("\n");
  const labelIds = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of labelKey ? labelKey.split("\n") : []) {
      const [name, id] = entry.split("\u0000");
      if (!map.has(name)) map.set(name, id);
    }
    return map;
  }, [labelKey]);
  const focusNodeRef = useRef(focusNode);
  focusNodeRef.current = focusNode;
  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;

  /**
   * How a goto jumps to its target, or undefined if it can't: a label of this dialogue is selected on the
   * canvas; another dialogue of the folder is opened at the label (or, with none, its first node). A label
   * that isn't there, or a dialogue that isn't in the open folder, can't be jumped to.
   */
  const gotoJump = useCallback(
    ({ id: gotoId, data }: { id: string; data: DialogueNodeData }): (() => void) | undefined => {
      if (data.kind !== "goto") return undefined;
      const name = data.content.trim();
      if (!data.file) {
        const id = labelIds.get(name);
        if (!id) return undefined;
        return () => {
          focusNodeRef.current(id);
          setJumpBack({ file: currentFile, nodeId: gotoId, target: id });
        };
      }
      const target = otherDialogues?.get(data.file);
      if (!target || (name && !target.labels.includes(name))) return undefined;
      const file = data.file;
      // An unsaved dialogue can't be reopened, so there's no way back into it.
      const back = currentFile ? { file: currentFile, nodeId: gotoId } : undefined;
      return () => void openFileRef.current(file, { to: { label: name || null }, back });
    },
    [labelIds, otherDialogues, currentFile],
  );

  // The way back from the last jump. It's dropped once the user selects some other node.
  const [jumpBack, setJumpBack] = useState<JumpBack | null>(null);
  useEffect(() => {
    if (jumpBack && selectedId && selectedId !== jumpBack.target) setJumpBack(null);
  }, [jumpBack, selectedId]);

  const goBack = () => {
    if (!jumpBack) return;
    if (jumpBack.file === currentFile) {
      focusNode(jumpBack.nodeId);
      setJumpBack(null);
    } else if (jumpBack.file) {
      openFile(jumpBack.file, { to: { nodeId: jumpBack.nodeId } });
    }
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  // The Back button is drawn on the node the jump landed on; it names the dialogue it returns to if that's
  // another one.
  const backTarget = jumpBack?.target ?? null;
  const backTo =
    jumpBack && jumpBack.file && jumpBack.file !== currentFile
      ? jumpBack.file.slice(jumpBack.file.lastIndexOf("/") + 1).replace(/\.dialog\.json$/, "")
      : null;
  const gotoContext = useMemo(
    () => ({
      jumpFor: gotoJump,
      back: backTarget ? { target: backTarget, to: backTo, go: () => goBackRef.current() } : null,
    }),
    [gotoJump, backTarget, backTo],
  );

  /** Starts a new, unsaved dialogue that will be saved into `inFolder` (by default the current one). */
  const newProject = (inFolder: string = folder) => {
    if (dir ? !confirmDiscard() : !window.confirm("Discard the current dialogue and start a new one?")) return;
    const empty = { settings: defaultSettings(), nodes: [], edges: [] };
    setJumpBack(null);
    loadProject(empty);
    setCurrentFile(null);
    setFolder(inFolder);
    setSavedSnapshot(snapshotOf(empty));
  };

  /**
   * Writes `<folder>/<name>.dialog.json` and `<folder>/<name>.ts`. Renaming the dialogue or changing its
   * folder renames / moves both files.
   *
   * `auto`: an auto-save. It never asks (an existing file isn't replaced) and only reports problems.
   * Returns whether it saved; undefined if it couldn't start (no folder, or a save is already running).
   */
  const saveToFolder = async (auto = false): Promise<boolean | undefined> => {
    if (!dir || busy) return undefined;
    const target = joinPath(folder, jsonNameFor(settings.name));
    if (target !== currentFile && files.includes(target)) {
      if (auto) {
        showStatus(
          `Not auto-saved: ${target} already exists. Rename the dialogue, or Save to replace it.`,
          "warning",
          true,
        );
        return false;
      }
      if (!window.confirm(`${target} already exists in ${dir.name}. Replace it (and its .ts)?`)) return false;
    }
    setBusy(true);
    try {
      const json = JSON.stringify(serialize(settings, nodes, edges), null, 2) + "\n";
      await writeText(dir, target, json);
      let definitions: "created" | "updated" | null = null;
      if (errors.length === 0) {
        await writeText(dir, tsNameForJson(target), generate(settings, nodes, edges, { folder, others: otherDialogues, folderSettings }));
        definitions = await ensureDefinitions(dir);
      }
      if (currentFile && currentFile !== target) {
        await removeFile(dir, currentFile);
        await removeFile(dir, tsNameForJson(currentFile));
      }
      setCurrentFile(target);
      setSavedSnapshot(snapshot);
      await refreshFiles();
      if (errors.length) {
        showStatus(
          `Saved ${target}, but ${tsNameForJson(target)} was not written: fix the ${errors.length} error${errors.length > 1 ? "s" : ""} first.`,
          "warning",
          auto,
        );
      } else if (auto) {
        setStatus((s) => (s?.auto ? null : s));
      } else {
        showStatus(
          `Saved ${target} and ${tsNameForJson(target)}.` +
            (definitions ? ` ${definitions === "created" ? "Created" : "Updated"} ${DEFINITIONS_FILE}.` : ""),
        );
      }
      return true;
    } catch (err) {
      showStatus(`${auto ? "Auto-save" : "Save"} failed: ${(err as Error).message}`, "error", auto);
      return false;
    } finally {
      setBusy(false);
    }
  };

  // Auto-save: write every change to the folder as soon as it's made. A change made while a save is running
  // is written once that save is done (the project is still dirty then).
  const autosaveKey = autosaveKeyOf(folder, snapshot);
  useEffect(() => {
    if (!autosave || !dir || !dirty || busy || autosaveSkip.current === autosaveKey) return;
    autosaveSkip.current = null;
    const t = setTimeout(async () => {
      if ((await saveToFolder(true)) === false) autosaveSkip.current = autosaveKey;
    }, AUTOSAVE_DELAY);
    return () => clearTimeout(t);
  }, [autosave, dir, dirty, busy, autosaveKey]);

  /** Writes Definitions.ts to the root of the folder if it's missing or out of date. */
  const ensureDefinitions = async (
    d: FileSystemDirectoryHandle,
    settings: FolderSettings = folderSettings,
  ): Promise<"created" | "updated" | null> => {
    const wanted = generateDefinitions(settings);
    let existing: string | null = null;
    try {
      existing = await readText(d, DEFINITIONS_FILE);
    } catch (err) {
      if ((err as DOMException).name !== "NotFoundError") throw err;
    }
    if (existing === wanted) return null;
    await writeText(d, DEFINITIONS_FILE, wanted);
    return existing === null ? "created" : "updated";
  };

  /** Saves the folder settings and applies them to Definitions.ts right away. */
  const saveFolderSettings = async (next: FolderSettings): Promise<boolean> => {
    if (!dir) return false;
    try {
      await writeFolderSettings(dir, next);
      setFolderSettings(next);
      const definitions = await ensureDefinitions(dir, next);
      showStatus(
        `Saved ${FOLDER_SETTINGS_FILE}.` +
          (definitions ? ` ${definitions === "created" ? "Created" : "Updated"} ${DEFINITIONS_FILE}.` : ""),
      );
      return true;
    } catch (err) {
      showStatus(`Could not save the folder settings: ${(err as Error).message}`, "error");
      return false;
    }
  };

  const save = () => {
    if (dir) saveToFolder();
    else if (supportsFolders) showStatus("Open a folder to save into first.", "warning");
    else saveProject();
  };

  // Ctrl/Cmd+S saves.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- Fallback for browsers without folder access: single files via upload / download ----

  const openProject = async (file: File) => {
    try {
      loadProject(deserialize(JSON.parse(await file.text())));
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
          {status && (
            <span className={`status ${status.level}`} onClick={() => setStatus(null)} title="Dismiss">
              {status.text}
            </span>
          )}
          {supportsFolders ? (
            <>
              {rememberedDir && !dir && <button onClick={reopenFolder}>Reopen {rememberedDir.name}</button>}
              <button onClick={openFolder}>{dir ? "Change folder…" : "Open folder…"}</button>
              <button onClick={() => newProject()}>New</button>
              <label
                className="check autosave"
                title={dir ? "Save every change to the folder as soon as it's made" : "Open a folder first"}
              >
                <input type="checkbox" checked={autosave} onChange={(e) => setAutosave(e.target.checked)} />
                Auto-save
              </label>
              <button
                className="primary"
                onClick={() => save()}
                disabled={!dir || busy}
                title={
                  dir
                    ? `Save ${jsonNameFor(settings.name)} and ${tsNameForJson(jsonNameFor(settings.name))} (Ctrl+S)`
                    : "Open a folder first"
                }
              >
                Save{dirty && dir ? " •" : ""}
                {errors.length > 0 && ` (${errors.length} error${errors.length > 1 ? "s" : ""})`}
              </button>
            </>
          ) : (
            <>
              <button onClick={() => newProject()}>New</button>
              <button onClick={() => fileInput.current?.click()}>Open…</button>
              <button onClick={saveProject}>Save project</button>
              <button
                className="primary"
                onClick={exportTs}
                title={errors.length ? "Fix the errors listed in the Dialogue tab first" : "Download the .ts file"}
              >
                Export .ts{errors.length > 0 && ` (${errors.length} error${errors.length > 1 ? "s" : ""})`}
              </button>
            </>
          )}
          <div className="zoom" role="group" aria-label="Zoom">
            <button onClick={() => stepZoom(-1)} disabled={zoom === ZOOM_LEVELS[0]} title="Zoom out">
              −
            </button>
            <button
              className="zoom-level"
              onClick={() => setZoom(1)}
              title="Zoom of the panels (the canvas has its own zoom). Click to reset to 100%."
            >
              {Math.round(zoom * 100)}%
            </button>
            <button onClick={() => stepZoom(1)} disabled={zoom === ZOOM_LEVELS[ZOOM_LEVELS.length - 1]} title="Zoom in">
              +
            </button>
          </div>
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
        {dir && (
          <FileTree
            rootName={dir.name}
            files={files}
            folders={folders}
            currentFile={currentFile}
            currentFolder={folder}
            currentName={jsonNameFor(settings.name)}
            dirty={dirty}
            onOpen={openFile}
            onNewDialogue={newProject}
            onNewFolder={newFolder}
            onRefresh={() => refreshFiles().catch(() => {})}
            onClose={closeFolder}
            onSettings={() => setShowFolderSettings(true)}
          />
        )}
        {dir && showFolderSettings && (
          <FolderSettingsDialog
            folderName={dir.name}
            settings={folderSettings}
            onSave={saveFolderSettings}
            onClose={() => setShowFolderSettings(false)}
          />
        )}
        <div className="canvas">
          <StartNodeContext.Provider value={settings.startNodeId}>
          <GotoContext.Provider value={gotoContext}>
            <ReactFlow<DNode, DEdge>
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onConnectEnd={onConnectEnd}
              nodeTypes={nodeTypes}
              defaultEdgeOptions={defaultEdgeOptions}
              deleteKeyCode={["Backspace", "Delete"]}
              forceColorMode="dark"
            >
              <Background gap={20} />
              <Controls />
              <MiniMap pannable zoomable nodeColor={(n) => KINDS[(n as DNode).data.kind].color} />
            </ReactFlow>
          </GotoContext.Provider>
          </StartNodeContext.Provider>
          {pendingDrop && (
            <NodeTypeMenu
              x={pendingDrop.screen.x}
              y={pendingDrop.screen.y}
              // A node created behind an input has to lead somewhere, so it needs an output (gotos have none).
              kinds={(Object.keys(KINDS) as NodeKind[]).filter((k) => pendingDrop.handleType === "source" || k !== "goto")}
              onPick={createFromDrop}
              onClose={closeDropMenu}
            />
          )}
        </div>

        <div
          className="sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel"
          aria-valuenow={sidebarWidth}
          aria-valuemin={SIDEBAR_MIN}
          tabIndex={0}
          title="Drag to resize. Double-click to reset."
          onPointerDown={startSidebarDrag}
          onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT)}
          onKeyDown={onSidebarHandleKey}
        />
        <aside className="sidebar" style={{ width: sidebarWidth }}>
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
                labelNames={[...labelIds.keys()]}
                otherDialogues={otherDialogues}
                imageType={folderSettings.imageType}
                onJumpToLabel={gotoJump(selectedNode)}
                onChange={(patch) => updateNode(selectedNode.id, patch)}
                onSetStart={() => patchSettings({ startNodeId: selectedNode.id })}
                onDelete={() => deleteNode(selectedNode.id)}
              />
            )}
            {tab === "project" && (
              <ProjectPanel
                settings={settings}
                problems={problems}
                onChange={patchSettings}
                onSelectNode={focusNode}
                location={
                  dir
                    ? { root: dir.name, folder, folders, importMain: folderSettings.importMain, onChange: setFolder }
                    : null
                }
              />
            )}
            {tab === "code" && (
              <div className="panel code-panel">
                <div className="row">
                  <button onClick={copyCode}>{copied ? "Copied!" : "Copy"}</button>
                  {!supportsFolders && (
                    <>
                      <button className="primary" onClick={exportTs} disabled={errors.length > 0}>
                        Download {fileNameFor(settings.name)}
                      </button>
                      <button
                        onClick={() => download(DEFINITIONS_FILE, generateDefinitions(), "text/typescript")}
                        title="The Dialogue types every export imports; put it next to the exported files"
                      >
                        Download {DEFINITIONS_FILE}
                      </button>
                    </>
                  )}
                </div>
                {errors.length > 0 && (
                  <p className="error-text">
                    Fix the errors in the Dialogue tab before {supportsFolders ? "the .ts can be saved" : "exporting"}.
                  </p>
                )}
                <pre className="code-view">
                  <Highlighted code={code} />
                </pre>
              </div>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
