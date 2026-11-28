import {
  forwardRef,
  useCallback,
  useMemo,
  useRef,
  type TextareaHTMLAttributes,
  type UIEvent,
} from "react";
import { tokenize } from "../highlight";

/** TypeScript, syntax-highlighted (read-only), as inline spans: put it in a <pre>, <code> or any text element. */
export function Highlighted({ code }: { code: string }) {
  const tokens = useMemo(() => tokenize(code), [code]);
  return (
    <>
      {tokens.map((t, i) =>
        t.type === "plain" ? t.text : (
          <span key={i} className={`tok-${t.type}`}>
            {t.text}
          </span>
        ),
      )}
    </>
  );
}

type EditorProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value"> & { value: string };

/**
 * A textarea with TypeScript syntax highlighting. The highlighted code is drawn in a layer underneath the
 * textarea, whose own text is transparent: typing, the caret, selection and undo stay the browser's own. Both
 * layers share font, padding, border and wrapping (see .code-editor in the CSS), and scroll together.
 */
export const CodeEditor = forwardRef<HTMLTextAreaElement, EditorProps>(function CodeEditor(
  { value, className, onScroll, ...rest },
  ref,
) {
  const layer = useRef<HTMLPreElement>(null);

  const sync = useCallback(
    (e: UIEvent<HTMLTextAreaElement>) => {
      if (layer.current) {
        layer.current.scrollTop = e.currentTarget.scrollTop;
        layer.current.scrollLeft = e.currentTarget.scrollLeft;
      }
      onScroll?.(e);
    },
    [onScroll],
  );

  return (
    <div className="code-editor">
      <pre ref={layer} className={`code-editor-layer ${className ?? ""}`} aria-hidden="true">
        <Highlighted code={value} />
        {/* A trailing newline in a textarea makes an empty last row; keep the layer the same height. */}
        {value.endsWith("\n") || value === "" ? " " : ""}
      </pre>
      <textarea
        ref={ref}
        {...rest}
        value={value}
        className={`code-editor-input ${className ?? ""}`}
        spellCheck={false}
        onScroll={sync}
      />
    </div>
  );
});
