import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { KINDS, type NodeKind } from "../types";

interface Props {
  /** Where the connection was released, in screen (client) coordinates. */
  x: number;
  y: number;
  kinds: NodeKind[];
  onPick: (kind: NodeKind) => void;
  onClose: () => void;
}

/** A small menu of node types, opened where a dragged connection was dropped on empty canvas. */
export default function NodeTypeMenu({ x, y, kinds, onPick, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const buttons = [...(ref.current?.querySelectorAll("button") ?? [])];
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const n = buttons.length;
        buttons[(i + (e.key === "ArrowDown" ? 1 : n - 1)) % n]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="node-menu-backdrop" onMouseDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <div
        ref={ref}
        className="node-menu"
        role="menu"
        style={pos}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="node-menu-title">Add node</div>
        {kinds.map((k) => (
          <button key={k} role="menuitem" style={{ borderLeftColor: KINDS[k].color }} onClick={() => onPick(k)}>
            {KINDS[k].label}
          </button>
        ))}
      </div>
    </div>
  );
}
