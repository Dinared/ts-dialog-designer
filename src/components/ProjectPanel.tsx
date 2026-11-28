import { fileNameFor, toIdentifier } from "../codegen";
import type { Problem, ProjectSettings } from "../types";

interface Props {
  settings: ProjectSettings;
  problems: Problem[];
  onChange: (patch: Partial<ProjectSettings>) => void;
  onSelectNode: (id: string) => void;
}

export default function ProjectPanel({ settings, problems, onChange, onSelectNode }: Props) {
  return (
    <div className="panel">
      <div className="panel-title">Dialogue</div>

      <label className="field">
        <span>Name</span>
        <input value={settings.name} onChange={(e) => onChange({ name: e.target.value })} />
        <small className="muted">
          Exports <code>{fileNameFor(settings.name)}</code> as <code>{toIdentifier(settings.name)}</code>
        </small>
      </label>

      <label className="field">
        <span>Function parameters</span>
        <input
          className="code"
          value={settings.params}
          placeholder="ctx: GameContext"
          spellCheck={false}
          onChange={(e) => onChange({ params: e.target.value })}
        />
        <small className="muted">Every generated function takes these, so content can use them.</small>
      </label>

      <label className="field">
        <span>File header</span>
        <textarea
          className="code"
          rows={6}
          value={settings.header}
          spellCheck={false}
          onChange={(e) => onChange({ header: e.target.value })}
        />
        <small className="muted">Emitted at the top of the file, after the Main import — put any other imports your content needs here.</small>
      </label>

      <label className="check">
        <input type="checkbox" checked={settings.includeTypes} onChange={(e) => onChange({ includeTypes: e.target.checked })} />
        Include Dialogue type definitions in the export
      </label>
      {!settings.includeTypes && (
        <small className="muted">Make sure the header imports <code>Dialogue</code>.</small>
      )}

      <div className="panel-title sub">Problems {problems.length > 0 && <span className="count">{problems.length}</span>}</div>
      {problems.length === 0 ? (
        <p className="muted">No problems found.</p>
      ) : (
        <ul className="problems">
          {problems.map((p, i) => (
            <li
              key={i}
              className={`${p.level}${p.nodeId ? " clickable" : ""}`}
              onClick={() => p.nodeId && onSelectNode(p.nodeId)}
            >
              <span className="level">{p.level === "error" ? "Error" : "Warning"}</span> {p.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
