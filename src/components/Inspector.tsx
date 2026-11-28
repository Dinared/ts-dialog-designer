import { useEffect, useRef } from "react";
import { identifierProblem } from "../codegen";
import { uid } from "../project";
import { KINDS, isMulti, type DNode, type DialogueNodeData, type NodeItem } from "../types";

interface Props {
  node: DNode;
  isStart: boolean;
  /** Label names defined in this dialogue, offered as goto targets. */
  labelNames: string[];
  onChange: (patch: Partial<DialogueNodeData>) => void;
  onSetStart: () => void;
  onDelete: () => void;
}

const HINTS: Record<DialogueNodeData["kind"], string> = {
  script: "Statements run as the body of a function.",
  image: "The name of an image exported by Main (not quoted), e.g. HeroSmiling. Exported as Main.<name>, returned as Main.AssetImage.",
  text: "Returned from a function as a string.",
  branch: "Each condition is returned from a function as a boolean. The first one that's true is taken; otherwise the fallback output is used.",
  choice: "Each choice text is returned from a function as a string. The player picks one.",
  label: "A named entry point. The name is exported as a const holding this node's id, so gotos here or in other files can jump to it. Flow continues through its output.",
  goto: "Jumps to a label by name. The label may live in another file, as long as its const is in scope there (e.g. imported in the file header).",
};

export default function Inspector({
  node,
  isStart,
  labelNames,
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

  // Esc hands the keyboard back to the canvas, so Delete / Backspace delete the node again.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
      e.target.blur();
    }
  };

  const { kind, content, items } = node.data;
  const meta = KINDS[kind];
  const codeish = kind !== "text" && kind !== "choice";
  const isName = kind === "label" || kind === "goto";
  const nameProblem = isName ? identifierProblem(content.trim()) : null;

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
      <p className="hint">{HINTS[kind]}</p>

      <div className="field">
        <span>Node id</span>
        <code className="node-id">{node.id}</code>
      </div>

      {isName && (
        <label className="field">
          <span>{kind === "label" ? "Label name" : "Target label"}</span>
          <input
            className={`code${nameProblem ? " invalid" : ""}`}
            value={content}
            placeholder={meta.placeholder}
            spellCheck={false}
            list={kind === "goto" ? "label-names" : undefined}
            onChange={(e) => onChange({ content: e.target.value })}
          />
          {kind === "goto" && (
            <datalist id="label-names">
              {labelNames.map((l) => <option key={l} value={l} />)}
            </datalist>
          )}
          {nameProblem && <small className="error-text">Name {nameProblem}.</small>}
          {kind === "goto" && !nameProblem && !labelNames.includes(content.trim()) && (
            <small className="muted">Not defined in this dialogue. It must exist in the final project.</small>
          )}
        </label>
      )}

      {!isMulti(kind) && !isName && (
        <label className="field">
          <span>Content</span>
          <textarea
            className={codeish ? "code" : ""}
            rows={kind === "script" ? 8 : 4}
            value={content}
            placeholder={meta.placeholder}
            spellCheck={!codeish}
            onChange={(e) => onChange({ content: e.target.value })}
          />
        </label>
      )}

      {isMulti(kind) && (
        <div className="field">
          <span>{meta.itemLabel}s</span>
          {items.map((it, i) => (
            <div key={it.id} className="item-row">
              <span className="idx">{i + 1}</span>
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
