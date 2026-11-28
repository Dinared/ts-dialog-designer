import { createContext, memo, useContext, useEffect, type CSSProperties } from "react";
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { FALLBACK_HANDLE, KINDS, NEXT_HANDLE, type DNode } from "../types";

export const StartNodeContext = createContext<string | null>(null);

function preview(text: string, fallback: string) {
  const t = text.trim();
  return t ? <span>{t}</span> : <span className="muted">{fallback}</span>;
}

function DialogueNodeView({ id, data, selected }: NodeProps<DNode>) {
  const startId = useContext(StartNodeContext);
  const updateInternals = useUpdateNodeInternals();
  const handleIds = data.items.map((i) => i.id).join(",");

  // Handles are added/removed with entries; React Flow must re-measure them.
  useEffect(() => updateInternals(id), [id, handleIds, updateInternals]);

  const meta = KINDS[data.kind];
  const code = data.kind !== "text" && data.kind !== "choice";

  return (
    <div className={`dnode${selected ? " selected" : ""}`} style={{ "--kind": meta.color } as CSSProperties}>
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
              {preview(it.content, data.kind === "branch" ? "false" : "(empty)")}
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
        <div className="dnode-body dnode-lines">
          {data.items.length === 0 ? (
            <span className="muted">(no lines)</span>
          ) : (
            <>
              {data.items.slice(0, 3).map((it) => (
                <span key={it.id} className="dnode-line">{it.content.trim() ? it.content : <span className="muted">(empty)</span>}</span>
              ))}
              {data.items.length > 3 && <span className="muted">+{data.items.length - 3} more</span>}
            </>
          )}
          <Handle type="source" position={Position.Right} id={NEXT_HANDLE} />
        </div>
      ) : data.kind === "goto" ? (
        <div className="dnode-body code">
          <span className="goto">→ {data.content.trim() || <span className="muted">(no label)</span>}</span>
        </div>
      ) : (
        <div className={`dnode-body${code ? " code" : ""}`}>
          {preview(data.content, data.kind === "label" ? "(no name)" : "(empty)")}
          <Handle type="source" position={Position.Right} id={NEXT_HANDLE} />
        </div>
      )}
    </div>
  );
}

export default memo(DialogueNodeView);
