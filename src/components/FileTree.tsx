import { useState, type KeyboardEvent } from "react";
import { JSON_EXT, baseOf, dirOf, folderNameProblem, joinPath } from "../folder";

interface Props {
  rootName: string;
  files: string[];
  folders: string[];
  /** Path of the open dialogue's source, or null if it hasn't been saved yet. */
  currentFile: string | null;
  /** Folder the open dialogue is (or will be) saved in. */
  currentFolder: string;
  /** File name the open dialogue will be saved as. */
  currentName: string;
  dirty: boolean;
  onOpen: (path: string) => void;
  onNewDialogue: (folder: string) => void;
  /** Creates the folder; resolves to false (and keeps the name field open) if it failed. */
  onNewFolder: (path: string) => Promise<boolean>;
  onRefresh: () => void;
  onClose: () => void;
  /** Opens the settings for the whole folder. */
  onSettings: () => void;
}

const stripExt = (name: string) => name.slice(0, -JSON_EXT.length);

export default function FileTree(props: Props) {
  const { rootName, files, folders, currentFile, currentFolder, currentName, dirty } = props;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  /** Folder a new sub-folder is being named in, or null. */
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const toggle = (path: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const startFolder = (parent: string) => {
    setCreatingIn(parent);
    setDraft("");
    setCollapsed((c) => {
      const next = new Set(c);
      next.delete(parent);
      return next;
    });
  };

  const draftProblem = (() => {
    if (creatingIn === null) return null;
    const p = folderNameProblem(draft);
    if (p) return draft ? `Name ${p}.` : null;
    if (folders.includes(joinPath(creatingIn, draft))) return "That folder already exists.";
    return null;
  })();

  const onDraftKey = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") setCreatingIn(null);
    if (e.key !== "Enter" || creatingIn === null || !draft || draftProblem) return;
    if (await props.onNewFolder(joinPath(creatingIn, draft))) setCreatingIn(null);
  };

  const actions = (folder: string) => (
    <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
      <button title="New dialogue here" onClick={() => props.onNewDialogue(folder)}>+</button>
      <button title="New folder here" onClick={() => startFolder(folder)}>+📁</button>
    </span>
  );

  const renderFolder = (folder: string, depth: number) => {
    const indent = { paddingLeft: 8 + depth * 14 };
    const subFolders = folders.filter((f) => dirOf(f) === folder);
    const ownFiles = files.filter((f) => dirOf(f) === folder);
    return (
      <>
        {creatingIn === folder && (
          <li className="tree-new-folder" style={indent}>
            <input
              autoFocus
              value={draft}
              placeholder="Folder name"
              className={draftProblem ? "invalid" : ""}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onDraftKey}
              onBlur={() => !draft && setCreatingIn(null)}
            />
            {draftProblem && <small className="error-text">{draftProblem}</small>}
          </li>
        )}
        {subFolders.map((f) => {
          const open = !collapsed.has(f);
          return (
            <li key={f} className="tree-folder-group">
              <div className="tree-row tree-folder" style={indent} onClick={() => toggle(f)} title={f}>
                <span className="caret">{open ? "▾" : "▸"}</span>
                <span className="name">{baseOf(f)}</span>
                {actions(f)}
              </div>
              {open && <ul>{renderFolder(f, depth + 1)}</ul>}
            </li>
          );
        })}
        {currentFile === null && currentFolder === folder && (
          <li className="tree-row active" style={indent}>
            <span className="name">{stripExt(currentName)}</span>
            <span className="tag">new</span>
          </li>
        )}
        {ownFiles.map((f) => (
          <li
            key={f}
            className={`tree-row${f === currentFile ? " active" : ""}`}
            style={indent}
            onClick={() => props.onOpen(f)}
            title={f}
          >
            <span className="name">{stripExt(baseOf(f))}</span>
            {f === currentFile && dirty && <span className="tag">unsaved</span>}
            {f === currentFile && dirOf(f) !== currentFolder && <span className="tag">moving</span>}
          </li>
        ))}
      </>
    );
  };

  return (
    <aside className="files">
      <div className="files-head">
        <span className="folder" title={rootName}>{rootName}</span>
        {actions("")}
        <button title="Rescan the folder" onClick={props.onRefresh}>⟳</button>
        <button title="Close the folder" onClick={props.onClose}>✕</button>
      </div>
      <ul className="tree">{renderFolder("", 0)}</ul>
      {files.length === 0 && folders.length === 0 && currentFile !== null && <p className="muted">No dialogues yet.</p>}
      <div className="files-foot">
        <button onClick={props.onSettings} title={`Settings for every dialogue in ${rootName}`}>
          ⚙ Folder settings
        </button>
      </div>
    </aside>
  );
}
