import { contentImport, definitionsImport, fileNameFor, mainImport, sceneIdFor, sceneMemoryImport, toIdentifier } from "../codegen";
import { depthOf, joinPath, jsonNameFor, tsNameForJson } from "../folder";
import type { Problem, ProjectSettings } from "../types";
import { CodeEditor } from "./Code";

interface Props {
  settings: ProjectSettings;
  problems: Problem[];
  onChange: (patch: Partial<ProjectSettings>) => void;
  onSelectNode: (id: string) => void;
  /** Where the dialogue is saved, when working in a folder. */
  location: {
    root: string;
    folder: string;
    folders: string[];
    /** Whether exports import Main (a folder setting). */
    importMain: boolean;
    onChange: (folder: string) => void;
  } | null;
}

export default function ProjectPanel({ settings, problems, onChange, onSelectNode, location }: Props) {
  const json = location && joinPath(location.folder, jsonNameFor(settings.name));
  return (
    <div className="panel">
      <div className="panel-title">Dialogue</div>

      <label className="field">
        <span>Name</span>
        <input value={settings.name} onChange={(e) => onChange({ name: e.target.value })} />
        <small className="muted">
          Exports <code>{location ? tsNameForJson(json!) : fileNameFor(settings.name)}</code> as{" "}
          <code>{toIdentifier(settings.name)}</code>
        </small>
      </label>

      {location && (
        <label className="field">
          <span>Folder</span>
          <select value={location.folder} onChange={(e) => location.onChange(e.target.value)}>
            <option value="">{location.root}/</option>
            {location.folders.map((f) => (
              <option key={f} value={f}>
                {location.root}/{f}/
              </option>
            ))}
          </select>
          <small className="muted">
            Choose another folder to move the dialogue there when you save. From there it imports{" "}
            <code>{sceneMemoryImport(depthOf(location.folder))}</code>,{" "}
            {location.importMain && (
              <>
                <code>{mainImport(depthOf(location.folder))}</code>,{" "}
              </>
            )}
            <code>{contentImport(depthOf(location.folder))}</code> and{" "}
            <code>{definitionsImport(depthOf(location.folder))}</code>
          </small>
        </label>
      )}

      <label className="field">
        <span>Scene id</span>
        <input
          value={settings.sceneId ?? ""}
          placeholder={settings.sceneUuid}
          onChange={(e) => onChange({ sceneId: e.target.value })}
        />
        <small className="muted">
          The id this dialogue's memory (<code>scene</code>) is kept under in saves:{" "}
          <code>SceneMemory.Create({JSON.stringify(sceneIdFor(settings))})</code>. Leave blank to use this dialogue's UUID,
          which stays the same when it's renamed or moved. Changing it later means existing saves won't find this
          dialogue's memory.
        </small>
      </label>

      <label className="field">
        <span>File header</span>
        <CodeEditor
          className="code"
          rows={6}
          value={settings.header}
          placeholder={'import { quest } from "../Quests";'}
          onChange={(e) => onChange({ header: e.target.value })}
        />
        <small className="muted">Emitted at the top of the file, after the Main and Definitions imports. Put any other imports your content needs here.</small>
      </label>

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
