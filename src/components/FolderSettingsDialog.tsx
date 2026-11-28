import { useEffect, useRef, useState, type FormEvent } from "react";
import { Highlighted } from "./Code";
import { DEFAULT_IMAGE_TYPE, DEFINITIONS_FILE, FOLDER_SETTINGS_FILE, type FolderSettings } from "../codegen";

interface Props {
  folderName: string;
  settings: FolderSettings;
  /** Saves the settings (and regenerates Definitions.ts); resolves to false if that failed. */
  onSave: (settings: FolderSettings) => Promise<boolean>;
  onClose: () => void;
}

/** Settings for the whole open folder, kept in its dialog-tool.json. */
export default function FolderSettingsDialog({ folderName, settings, onSave, onClose }: Props) {
  const [imageType, setImageType] = useState(settings.imageType);
  const [importMain, setImportMain] = useState(settings.importMain);
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    first.current?.select();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shownType = imageType.trim() || DEFAULT_IMAGE_TYPE;
  const changed = shownType !== settings.imageType || importMain !== settings.importMain;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!changed) return onClose();
    setSaving(true);
    const ok = await onSave({ imageType: shownType, importMain });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal panel"
        role="dialog"
        aria-label="Folder settings"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="panel-title">Folder settings</div>
        <p className="hint">
          For every dialogue in <strong>{folderName}</strong>. Saved in <code>{FOLDER_SETTINGS_FILE}</code> there, and
          applied to <code>{DEFINITIONS_FILE}</code>.
        </p>

        <label className="field">
          <span>Image type</span>
          <input
            ref={first}
            className="code"
            value={imageType}
            placeholder={DEFAULT_IMAGE_TYPE}
            spellCheck={false}
            onChange={(e) => setImageType(e.target.value)}
          />
          <small className="muted">
            The type image nodes return, e.g. <code>Main.Sprite</code> or <code>string</code>. Written into{" "}
            {DEFINITIONS_FILE}, where <code>Main</code> is imported. Empty uses <code>{DEFAULT_IMAGE_TYPE}</code>.
          </small>
          <pre className="code-view preview">
            <Highlighted code={`export interface DialogueImageNode {\n  type: "image";\n  content: () => ${shownType};\n  // …\n}`} />
          </pre>
        </label>

        <div className="field">
          <span>The Main module</span>
          <label className="check">
            <input
              type="checkbox"
              checked={importMain}
              onChange={(e) => setImportMain(e.target.checked)}
            />
            Add{" "}
            <code>
              <Highlighted code={'import * as Main from "../Main";'} />
            </code>{" "}
            to every exported dialogue
          </label>
          {!importMain && (
            <small className="muted">
              Dialogue exports won't import <code>Main</code>. Image nodes still return <code>Main.&lt;name&gt;</code>,
              so a dialogue that has them must bring <code>Main</code> in through its file header (it gets a warning
              otherwise). {DEFINITIONS_FILE} imports <code>Main</code> only if the image type above uses it.
            </small>
          )}
          {importMain !== settings.importMain && (
            <small className="muted">Each dialogue's .ts picks this up the next time that dialogue is saved.</small>
          )}
          <p className="hint">
            The exported files import <code>Main</code> from <code>../Main</code>: they expect a <code>Main.ts</code> next to
            the <strong>{folderName}</strong> folder (in its parent folder) wherever the exports end up. Files in
            sub-folders reach the same file with more <code>../</code>, and so does <code>{DEFINITIONS_FILE}</code>.
            Image nodes return <code>Main.&lt;name&gt;</code>, and the default image type is <code>Main.AssetImage</code>,
            so <code>Main.ts</code> re-exports the image type and every image, e.g.:
          </p>
          <pre className="code-view preview">
            <Highlighted code={`// Main.ts\nexport { AssetImage } from "../Assets/Asset";\n\nexport * from "../Assets/AssetImg";`} />
          </pre>
        </div>

        <div className="row end">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
