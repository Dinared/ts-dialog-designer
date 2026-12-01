import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { Highlighted } from "./Code";
import { FALLBACK_HANDLE, KINDS, NEXT_HANDLE, type DNode } from "../types";

export const StartNodeContext = createContext<string | null>(null);

/** Lets goto nodes jump to their target: how a goto with this data jumps, or undefined if it can't. */
export const GotoContext = createContext<{
  jumpFor: (node: { id: string; data: DNode["data"] }) => (() => void) | undefined;
  /**
   * After a jump: the node it landed on (which shows a Back button), the other dialogue Back returns to
   * (null: this one), and going back.
   */
  back: { target: string; to: string | null; go: () => void } | null;
}>({
  jumpFor: () => undefined,
  back: null,
});

/** `highlight`: the text is TypeScript (a script or a condition). */
function preview(text: string, fallback: string, highlight = false) {
  const t = text.trim();
  if (!t) return <span className="muted">{fallback}</span>;
  return <span>{highlight ? <Highlighted code={t} /> : t}</span>;
}

function DialogueNodeView({ id, data, selected }: NodeProps<DNode>) {
  const startId = useContext(StartNodeContext);
  const goto = useContext(GotoContext);
  const jump = goto.jumpFor({ id, data });
  const updateInternals = useUpdateNodeInternals();
  const handleIds = data.items.map((i) => i.id).join(",");

  // Handles are added/removed with entries; React Flow must re-measure them.
  useEffect(() => updateInternals(id), [id, handleIds, updateInternals]);

  const meta = KINDS[data.kind];
  const code = data.kind !== "text" && data.kind !== "choice";

  return (
    <div className={`dnode${selected ? " selected" : ""}`} style={{ "--kind": meta.color } as CSSProperties}>
      {goto.back?.target === id && (
        <button
          className="jump-back nodrag"
          title={goto.back.to ? `Open ${goto.back.to} again and select the goto you jumped from` : "Select the goto you jumped from"}
          onClick={(e) => {
            e.stopPropagation();
            goto.back?.go();
          }}
        >
          ← Back{goto.back.to && <span className="muted"> to {goto.back.to}</span>}
        </button>
      )}
      <Handle type="target" position={Position.Left} className="handle-in" />
      <div className="dnode-header">
        <span className="dnode-kind">{meta.label}</span>
        <span className="dnode-key" title={id}>{id.slice(0, 8)}</span>
        {startId === id && <span className="badge">FIRST</span>}
      </div>

      {data.kind === "branch" || data.kind === "choice" ? (
        <div className="dnode-items">
          {data.items.map((it, i) => (
            <div key={it.id} className={`dnode-item${code ? " code" : ""}`}>
              <span className="idx">{i + 1}</span>
              {preview(it.content, data.kind === "branch" ? "false" : "(empty)", data.kind === "branch")}
              <Handle type="source" position={Position.Right} id={it.id} />
            </div>
          ))}
          {data.kind === "branch" && (
            <div className="dnode-item fallback">
              <span className="idx">↳</span>
              <span className="muted">otherwise</span>
              <Handle type="source" position={Position.Right} id={FALLBACK_HANDLE} />
            </div>
          )}
        </div>
      ) : data.kind === "text" ? (
        <div className="dnode-body">
          <TextLines lines={data.items.map((it) => it.content)} />
          <Handle type="source" position={Position.Right} id={NEXT_HANDLE} />
        </div>
      ) : data.kind === "goto" ? (
        <div className="dnode-body code">
          {data.file && (
            <span className="goto-file" title={data.file}>
              {data.file.slice(data.file.lastIndexOf("/") + 1).replace(/\.dialog\.json$/, "")}
            </span>
          )}
          <span className="goto">
            → {data.content.trim() || <span className="muted">{data.file ? "(start)" : "(no label)"}</span>}
          </span>
          {jump && (
            <button
              className="goto-jump nodrag"
              title={data.file ? `Open ${data.file} at the ${data.content.trim() ? "label" : "first node"}` : "Jump to the label"}
              onClick={(e) => {
                e.stopPropagation();
                jump();
              }}
            >
              {data.file && !data.content.trim() ? "Go to start ↗" : "Go to label ↗"}
            </button>
          )}
        </div>
      ) : (
        <div className={`dnode-body${code ? " code" : ""}`}>
          {preview(data.content, data.kind === "label" ? "(no name)" : "(empty)", data.kind === "script")}
          <Handle type="source" position={Position.Right} id={NEXT_HANDLE} />
        </div>
      )}
    </div>
  );
}

/**
 * Every line of a text node, word-wrapped. Past a maximum height the list scrolls; only then does it take the
 * mouse wheel (React Flow's "nowheel"), so the wheel still zooms the canvas over nodes that fit.
 */
function TextLines({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  // Re-check when the text changes and when the list resizes (e.g. fonts loading).
  const key = lines.join("\n");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [key]);

  if (lines.length === 0) return <span className="muted">(no lines)</span>;
  return (
    <div ref={ref} className={`dnode-lines${overflowing ? " nowheel" : ""}`}>
      {lines.map((line, i) => (
        <div key={i} className="dnode-line">
          {line.trim() ? <TextLineView line={line} /> : <span className="muted">(empty)</span>}
        </div>
      ))}
    </div>
  );
}

/** A piece of a text line for display: whether it's a bracketed reference, and whether it's quoted. */
interface LineSegment {
  text: string;
  ref: boolean;
  quote: boolean;
}

const QUOTE_CHARS = new Set(['"', "“", "”"]);

/**
 * Splits a text line for highlighting: [brackets] (including the brackets) and "quotes" (including the quote
 * marks). Brackets may sit inside quotes; quote marks inside brackets are code and don't start or end a quote.
 * An unclosed quote runs to the end of the line; an unclosed bracket is plain text.
 */
function lineSegments(line: string): LineSegment[] {
  const segments: LineSegment[] = [];
  let quote = false;
  let buf = "";
  const flush = (ref = false) => {
    if (!buf) return;
    const last = segments[segments.length - 1];
    if (!ref && last && !last.ref && last.quote === quote) last.text += buf;
    else segments.push({ text: buf, ref, quote });
    buf = "";
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "[") {
      const close = line.indexOf("]", i + 1);
      const reopen = line.indexOf("[", i + 1);
      if (close !== -1 && (reopen === -1 || reopen > close)) {
        flush();
        buf = line.slice(i, close + 1);
        flush(true);
        i = close;
        continue;
      }
    }
    if (QUOTE_CHARS.has(c)) {
      if (quote) {
        buf += c;
        flush();
        quote = false;
      } else {
        flush();
        quote = true;
        buf = c;
      }
      continue;
    }
    buf += c;
  }
  flush();
  return segments;
}

function TextLineView({ line }: { line: string }) {
  const segments = useMemo(() => lineSegments(line), [line]);
  return (
    <>
      {segments.map((s, i) =>
        !s.ref && !s.quote ? (
          s.text
        ) : (
          <span key={i} className={`${s.ref ? "line-ref" : ""}${s.ref && s.quote ? " " : ""}${s.quote ? "line-quote" : ""}`}>
            {s.text}
          </span>
        ),
      )}
    </>
  );
}

export default memo(DialogueNodeView);
