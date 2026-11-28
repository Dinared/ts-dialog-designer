import { useEffect, useLayoutEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { DEFAULT_IMAGE_TYPE, identifierProblem, type DialogueIndex } from "../codegen";
import { uid } from "../project";
import { CodeEditor } from "./Code";
import { KINDS, isMulti, singleLine, type DNode, type DialogueNodeData, type NodeItem } from "../types";

interface Props {
  node: DNode;
  isStart: boolean;
  /** Label names defined in this dialogue, offered as goto targets. */
  labelNames: string[];
  /**
   * When working in a folder: the other dialogues in it (path -> label names), offered as goto targets.
   * Undefined without a folder, where gotos can only name labels.
   */
  otherDialogues?: DialogueIndex;
  /** The folder's image type, for the image node hint. */
  imageType?: string;
  /** For a goto whose target can be reached: shows it (in this dialogue, or by opening the other one). */
  onJumpToLabel?: () => void;
  onChange: (patch: Partial<DialogueNodeData>) => void;
  onSetStart: () => void;
  onDelete: () => void;
}

const HINTS: Record<DialogueNodeData["kind"], string> = {
  script: "Statements run as the body of a function.",
  image: "The name of an image exported by Main (not quoted), e.g. HeroSmiling. Exported as Main.<name>, returned as {imageType} (set in the folder settings).",
  text: "Lines of text, returned from a function as an array of strings. Enter starts a new line; Backspace at the start of a line joins it to the previous one.",
  branch: "Each condition is a single-line expression, returned from a function as a boolean. The first one that's true is taken; otherwise the fallback output is used.",
  choice: "Each choice text is returned from a function as a string. The player picks one.",
  label: "A named entry point. The name is exported as a const holding this node's id, so gotos here or in other files can jump to it. Flow continues through its output.",
  goto: "Jumps to a label by name, in this dialogue or in another dialogue of the folder (which then gets imported), or to the start of another dialogue. A label from elsewhere also works if its const is in scope, e.g. imported in the file header.",
};

export default function Inspector({
  node,
  isStart,
  labelNames,
  otherDialogues,
  imageType,
  onJumpToLabel,
  onChange,
  onSetStart,
  onDelete,
}: Props) {
  const panel = useRef<HTMLDivElement>(null);

  // This panel is keyed by node, so it mounts whenever a node gets selected (clicked or just created): put the
  // keyboard in its content, the first text field (a label/goto name, the body, or the first branch/choice).
  // Deferred, so it lands after the click that selected the node has finished moving focus to the canvas.
  useEffect(() => {
    const t = setTimeout(() => {
      const field = panel.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
      if (!field) return;
      field.focus({ preventScroll: true });
      const end = field.value.length;
      field.setSelectionRange(end, end);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Single-line fields (text lines, branch conditions) word-wrap and grow to fit their text, then scroll.
  // Re-fit them after every change (text edited, entries added, joined or reordered)...
  useLayoutEffect(() => {
    panel.current?.querySelectorAll<HTMLTextAreaElement>("textarea.line-field").forEach(fitHeight);
  });

  // ...and when the sidebar changes width.
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      el.querySelectorAll<HTMLTextAreaElement>("textarea.line-field").forEach(fitHeight),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Esc hands the keyboard back to the canvas, so Delete / Backspace delete the node again.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
      e.target.blur();
    }
  };

  const { kind, content, items } = node.data;
  const meta = KINDS[kind];
  const codeish = kind !== "text" && kind !== "choice";
  const isName = kind === "label" || kind === "goto";
  /** A goto into another dialogue with no label starts that dialogue from its first node. */
  const startsDialogue = kind === "goto" && !!node.data.file && !content.trim();
  const nameProblem = isName && !startsDialogue ? identifierProblem(content.trim()) : null;
  /** The labels a goto can pick from: this dialogue's, or those of the dialogue it jumps into. */
  const targetLabels = node.data.file ? (otherDialogues?.get(node.data.file)?.labels ?? []) : labelNames;

  const setItems = (next: NodeItem[]) => onChange({ items: next });
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
  };

  return (
    <div className="panel" ref={panel} onKeyDown={onKeyDown}>
      <div className="panel-title">
        <span className="kind-dot" style={{ background: meta.color }} />
        {meta.label} node
      </div>
      <p className="hint">{HINTS[kind].replace("{imageType}", imageType ?? DEFAULT_IMAGE_TYPE)}</p>

      <div className="field">
        <span>Node id</span>
        <code className="node-id">{node.id}</code>
      </div>

      {kind === "goto" && otherDialogues && (
        <label className="field">
          <span>Target dialogue</span>
          <select
            value={node.data.file ?? ""}
            onChange={(e) => onChange({ file: e.target.value || undefined })}
          >
            <option value="">This dialogue</option>
            {node.data.file && !otherDialogues.has(node.data.file) && (
              <option value={node.data.file}>{node.data.file} (not found)</option>
            )}
            {[...otherDialogues.keys()].map((path) => (
              <option key={path} value={path}>
                {path.replace(/\.dialog\.json$/, "")}
              </option>
            ))}
          </select>
          {node.data.file && (
            <small className="muted">
              Its export is imported into this one. The goto jumps to the label below, or, with no label, to the
              start of that dialogue.
            </small>
          )}
        </label>
      )}

      {isName && (
        <label className="field">
          <span>{kind === "label" ? "Label name" : "Target label"}</span>
          <div className="input-row">
            <input
              className={`code${nameProblem ? " invalid" : ""}`}
              value={content}
              placeholder={startsDialogue ? "(start of the dialogue)" : meta.placeholder}
              spellCheck={false}
              list={kind === "goto" ? "label-names" : undefined}
              onChange={(e) => onChange({ content: e.target.value })}
            />
            {kind === "goto" && onJumpToLabel && (
              <button
                title={
                  node.data.file
                    ? `Open ${node.data.file} and show the ${startsDialogue ? "first node" : "label"}`
                    : "Select the label node and show it on the canvas"
                }
                onClick={(e) => {
                  e.preventDefault(); // inside a <label>: don't refocus the input
                  onJumpToLabel();
                }}
              >
                {startsDialogue ? "Go to start" : "Go to label"}
              </button>
            )}
          </div>
          {kind === "goto" && (
            <datalist id="label-names">
              {targetLabels.map((l) => <option key={l} value={l} />)}
            </datalist>
          )}
          {nameProblem && <small className="error-text">Name {nameProblem}.</small>}
          {startsDialogue && <small className="muted">Starts the dialogue from its first node.</small>}
          {kind === "goto" && !startsDialogue && !nameProblem && !targetLabels.includes(content.trim()) && (
            <small className="muted">
              {node.data.file
                ? otherDialogues?.has(node.data.file)
                  ? `${node.data.file} has no label with this name.`
                  : `${node.data.file} isn't in the folder.`
                : "Not defined in this dialogue. It must exist in the final project."}
            </small>
          )}
        </label>
      )}

      {kind === "text" && <TextLines lines={items} onChange={(next) => onChange({ items: next })} />}

      {!isMulti(kind) && !isName && kind !== "text" && (
        <label className="field">
          <span>Content</span>
          {kind === "script" ? (
            <CodeEditor
              className="code"
              rows={8}
              value={content}
              placeholder={meta.placeholder}
              onChange={(e) => onChange({ content: e.target.value })}
            />
          ) : (
            <textarea
              className={codeish ? "code" : ""}
              rows={4}
              value={content}
              placeholder={meta.placeholder}
              spellCheck={!codeish}
              onChange={(e) => onChange({ content: e.target.value })}
            />
          )}
        </label>
      )}

      {isMulti(kind) && (
        <div className="field">
          <span>{meta.itemLabel}s</span>
          {items.map((it, i) => (
            <div key={it.id} className={`item-row${kind === "branch" ? " line" : ""}`}>
              <span className="idx">{i + 1}</span>
              {kind === "branch" ? (
                <CodeEditor
                  className="code line-field"
                  rows={1}
                  value={it.content}
                  placeholder={meta.placeholder}
                  onKeyDown={(e) => {
                    // Conditions are single-line: Enter doesn't add a line break.
                    if (e.key === "Enter") e.preventDefault();
                  }}
                  onChange={(e) => {
                    const value = singleLine(e.target.value);
                    setItems(items.map((x) => (x.id === it.id ? { ...x, content: value } : x)));
                  }}
                />
              ) : (
                <textarea
                  className={codeish ? "code" : ""}
                  rows={2}
                  value={it.content}
                  placeholder={meta.placeholder}
                  spellCheck={!codeish}
                  onChange={(e) =>
                    setItems(items.map((x) => (x.id === it.id ? { ...x, content: e.target.value } : x)))
                  }
                />
              )}
              <div className="item-actions">
                <button title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button title="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button title="Remove" className="danger" onClick={() => setItems(items.filter((x) => x.id !== it.id))}>✕</button>
              </div>
            </div>
          ))}
          <button onClick={() => setItems([...items, { id: uid(), content: "" }])}>+ Add {meta.itemLabel?.toLowerCase()}</button>
        </div>
      )}

      <div className="row">
        <button disabled={isStart} onClick={onSetStart}>{isStart ? "This is the first node" : "Set as first node"}</button>
        <button className="danger" onClick={onDelete}>Delete node</button>
      </div>
    </div>
  );
}

/** Grows a textarea to fit its text; past the CSS max-height it scrolls instead. */
function fitHeight(field: HTMLTextAreaElement | null) {
  if (!field) return;
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
}

/**
 * The lines of a text node, edited like lines in a text editor. Each line is a single-line string, but its
 * field word-wraps (and grows, then scrolls) so long lines can be read in full.
 */
function TextLines({ lines, onChange }: { lines: NodeItem[]; onChange: (lines: NodeItem[]) => void }) {
  const list = useRef<HTMLDivElement>(null);
  /** Field to put the caret in after the next render (a line was just split, joined or pasted). */
  const caret = useRef<{ id: string; pos: number } | null>(null);

  useLayoutEffect(() => {
    if (!caret.current) return;
    const field = list.current?.querySelector<HTMLTextAreaElement>(`textarea[data-line="${caret.current.id}"]`);
    field?.focus();
    field?.setSelectionRange(caret.current.pos, caret.current.pos);
    caret.current = null;
  });

  const focusLine = (i: number, pos?: number) => {
    const field = list.current?.querySelectorAll<HTMLTextAreaElement>("textarea[data-line]")[i];
    if (!field) return;
    field.focus();
    const p = pos ?? field.value.length;
    field.setSelectionRange(p, p);
  };

  /** Replaces line `i`'s text from `start` to `end` with `text`, which may hold several lines. */
  const insert = (i: number, start: number, end: number, text: string) => {
    const line = lines[i];
    const [first, ...rest] = (line.content.slice(0, start) + text).split(/\r?\n/);
    const tail = line.content.slice(end);
    const added = rest.map((content) => ({ id: uid(), content }));
    const all = [{ ...line, content: first }, ...added];
    const last = all[all.length - 1];
    caret.current = { id: last.id, pos: last.content.length };
    all[all.length - 1] = { ...last, content: last.content + tail };
    onChange([...lines.slice(0, i), ...all, ...lines.slice(i + 1)]);
  };

  const onKeyDown = (i: number, e: KeyboardEvent<HTMLTextAreaElement>) => {
    const field = e.currentTarget;
    const start = field.selectionStart ?? 0;
    const end = field.selectionEnd ?? start;
    if (e.key === "Enter") {
      e.preventDefault();
      insert(i, start, end, "\n");
    } else if (e.key === "Backspace" && start === 0 && end === 0 && i > 0) {
      e.preventDefault();
      const prev = lines[i - 1];
      caret.current = { id: prev.id, pos: prev.content.length };
      const joined = { ...prev, content: prev.content + lines[i].content };
      onChange([...lines.slice(0, i - 1), joined, ...lines.slice(i + 1)]);
    } else if (e.key === "Delete" && start === field.value.length && end === start && i < lines.length - 1) {
      e.preventDefault();
      caret.current = { id: lines[i].id, pos: start };
      const joined = { ...lines[i], content: lines[i].content + lines[i + 1].content };
      onChange([...lines.slice(0, i), joined, ...lines.slice(i + 2)]);
    } else if (e.key === "ArrowUp" && i > 0 && start === 0 && end === 0) {
      // Within a wrapped line, Up moves between its rows (and lands at its start on the top row); from the
      // very start it moves on to the previous line.
      e.preventDefault();
      focusLine(i - 1);
    } else if (e.key === "ArrowDown" && i < lines.length - 1 && start === field.value.length && end === start) {
      e.preventDefault();
      focusLine(i + 1, 0);
    }
  };

  const onPaste = (i: number, e: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData("text");
    if (!/\r?\n/.test(text)) return;
    e.preventDefault();
    const field = e.currentTarget;
    insert(i, field.selectionStart ?? 0, field.selectionEnd ?? 0, text.replace(/\r?\n$/, ""));
  };

  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= lines.length) return;
    const next = [...lines];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div className="field" ref={list}>
      <span>Lines</span>
      {lines.map((line, i) => (
        <div key={line.id} className="item-row line">
          <span className="idx">{i + 1}</span>
          <textarea
            data-line={line.id}
            className="line-field"
            rows={1}
            value={line.content}
            placeholder={i === 0 ? KINDS.text.placeholder : ""}
            onChange={(e) => onChange(lines.map((x) => (x.id === line.id ? { ...x, content: singleLine(e.target.value) } : x)))}
            onKeyDown={(e) => onKeyDown(i, e)}
            onPaste={(e) => onPaste(i, e)}
          />
          <div className="item-actions">
            <button title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button title="Move down" disabled={i === lines.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button title="Remove" className="danger" onClick={() => onChange(lines.filter((x) => x.id !== line.id))}>✕</button>
          </div>
        </div>
      ))}
      <button
        onClick={() => {
          const line = { id: uid(), content: "" };
          caret.current = { id: line.id, pos: 0 };
          onChange([...lines, line]);
        }}
      >
        + Add line
      </button>
    </div>
  );
}
