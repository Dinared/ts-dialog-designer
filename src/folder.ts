/**
 * Working with a folder on disk through the File System Access API (Chromium browsers).
 * The folder (and its sub-folders) hold `<base>.dialog.json` sources; each one is saved together with
 * its `<base>.ts` export next to it. Files and folders are addressed by "/"-separated paths relative to
 * the opened folder, e.g. "npcs/merchant/Merchant_intro.dialog.json"; "" is the opened folder itself.
 */
import {
  FOLDER_SETTINGS_FILE,
  defaultFolderSettings,
  fileNameFor,
  folderSettingsFrom,
  toIdentifier,
  type DialogueIndex,
  type FolderSettings,
} from "./codegen";
import { defaultSettings } from "./project";

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { id?: string; mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
  }
  interface FileSystemHandle {
    queryPermission?(desc: { mode: "read" | "readwrite" }): Promise<PermissionState>;
    requestPermission?(desc: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  }
}

export const JSON_EXT = ".dialog.json";

export const supportsFolders = typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

/** "Merchant intro" -> "Merchant_intro.dialog.json" */
export const jsonNameFor = (dialogueName: string) => fileNameFor(dialogueName).replace(/\.ts$/, JSON_EXT);

/** "npcs/Merchant_intro.dialog.json" -> "npcs/Merchant_intro.ts" */
export const tsNameForJson = (jsonName: string) => jsonName.slice(0, -JSON_EXT.length) + ".ts";

// ---- Paths ----

/** "a/b/c.dialog.json" -> "a/b"; "c.dialog.json" -> "" */
export const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** "a/b/c.dialog.json" -> "c.dialog.json" */
export const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

/** How many folders deep `folder` is below the opened folder ("" -> 0, "a/b" -> 2). */
export const depthOf = (folder: string) => (folder ? folder.split("/").length : 0);

/** Why `name` can't be used as a new folder name, or null if it can. */
export function folderNameProblem(name: string): string | null {
  if (!name) return "is empty";
  if (/[\\/:*?"<>|]/.test(name)) return 'can\'t contain / \\ : * ? " < > |';
  if (name.startsWith(".")) return "can't start with a dot";
  if (name !== name.trim()) return "can't start or end with a space";
  return null;
}

/** Folders that are never scanned: hidden ones and dependency folders. */
const SKIPPED = (name: string) => name.startsWith(".") || name === "node_modules";

/** Walks down to the folder at `path`, optionally creating missing folders on the way. */
async function folderAt(root: FileSystemDirectoryHandle, path: string, create = false) {
  let d = root;
  for (const part of path.split("/").filter(Boolean)) d = await d.getDirectoryHandle(part, { create });
  return d;
}

export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await window.showDirectoryPicker!({ id: "dialog-tool", mode: "readwrite" });
  } catch (err) {
    if ((err as DOMException).name === "AbortError") return null;
    throw err;
  }
}

/** Asks for read/write access if it isn't granted yet. `request` must be called from a user gesture. */
export async function ensurePermission(dir: FileSystemDirectoryHandle, request: boolean): Promise<boolean> {
  const desc = { mode: "readwrite" as const };
  if ((await dir.queryPermission?.(desc)) === "granted") return true;
  return request && (await dir.requestPermission?.(desc)) === "granted";
}

export interface FolderTree {
  /** Paths of every dialogue source, sorted. */
  files: string[];
  /** Paths of every sub-folder (empty ones included), sorted. */
  folders: string[];
}

/** Scans the opened folder and all its sub-folders. */
export async function scanFolder(root: FileSystemDirectoryHandle): Promise<FolderTree> {
  const tree: FolderTree = { files: [], folders: [] };
  const walk = async (d: FileSystemDirectoryHandle, path: string) => {
    for await (const entry of d.values()) {
      const p = joinPath(path, entry.name);
      if (entry.kind === "file") {
        if (entry.name.endsWith(JSON_EXT)) tree.files.push(p);
      } else if (!SKIPPED(entry.name)) {
        tree.folders.push(p);
        await walk(entry as FileSystemDirectoryHandle, p);
      }
    }
  };
  await walk(root, "");
  const byName = (a: string, b: string) => a.localeCompare(b);
  tree.files.sort(byName);
  tree.folders.sort(byName);
  return tree;
}

/**
 * What gotos into other dialogues need to know about each dialogue in `files`: the const it's exported as and
 * its label names. Files that can't be read or parsed are left out.
 */
/** The folder's settings; the defaults if it has no settings file (or one that can't be read). */
export async function readFolderSettings(root: FileSystemDirectoryHandle): Promise<FolderSettings> {
  try {
    return folderSettingsFrom(JSON.parse(await readText(root, FOLDER_SETTINGS_FILE)));
  } catch {
    return defaultFolderSettings();
  }
}

export async function writeFolderSettings(root: FileSystemDirectoryHandle, settings: FolderSettings): Promise<void> {
  await writeText(root, FOLDER_SETTINGS_FILE, JSON.stringify(settings, null, 2) + "\n");
}

export async function readDialogueIndex(root: FileSystemDirectoryHandle, files: string[]): Promise<DialogueIndex> {
  const index: DialogueIndex = new Map();
  await Promise.all(
    files.map(async (path) => {
      try {
        const raw = JSON.parse(await readText(root, path)) as {
          settings?: { name?: string; sceneUuid?: string; sceneId?: string };
          nodes?: { data?: { kind?: string; content?: string } }[];
        };
        const labels = (raw.nodes ?? [])
          .filter((n) => n.data?.kind === "label" && n.data.content?.trim())
          .map((n) => n.data!.content!.trim());
        index.set(path, {
          constName: toIdentifier(raw.settings?.name ?? defaultSettings().name),
          // Without a UUID yet (an older file), it can't share one: it gets its own when next opened.
          sceneId: raw.settings?.sceneId?.trim() || raw.settings?.sceneUuid || undefined,
          labels: [...new Set(labels)].sort((a, b) => a.localeCompare(b)),
        });
      } catch {
        /* unreadable: not offered as a goto target */
      }
    }),
  );
  return index;
}

export async function createFolder(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  await folderAt(root, path, true);
}

export async function readText(root: FileSystemDirectoryHandle, path: string): Promise<string> {
  const handle = await (await folderAt(root, dirOf(path))).getFileHandle(baseOf(path));
  return (await handle.getFile()).text();
}

/** Writes a file, creating its folder (and any missing parents) if needed. */
export async function writeText(root: FileSystemDirectoryHandle, path: string, text: string): Promise<void> {
  const handle = await (await folderAt(root, dirOf(path), true)).getFileHandle(baseOf(path), { create: true });
  const stream = await handle.createWritable();
  await stream.write(text);
  await stream.close();
}

/** Removes a file; a file that's already gone is not an error. */
export async function removeFile(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  try {
    await (await folderAt(root, dirOf(path))).removeEntry(baseOf(path));
  } catch (err) {
    if ((err as DOMException).name !== "NotFoundError") throw err;
  }
}

// ---- Remembering the last folder across reloads (handles can be stored in IndexedDB, not localStorage) ----

const DB_NAME = "dialog-tool";
const STORE = "handles";
const KEY = "folder";

function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.transaction!.oncomplete = () => db.close();
    };
  });
}

export async function rememberFolder(dir: FileSystemDirectoryHandle | null): Promise<void> {
  try {
    await withStore<unknown>("readwrite", (s) => (dir ? s.put(dir, KEY) : s.delete(KEY)) as IDBRequest<unknown>);
  } catch {
    /* IndexedDB unavailable: the folder just won't be remembered */
  }
}

export async function recallFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return ((await withStore("readonly", (s) => s.get(KEY))) as FileSystemDirectoryHandle | undefined) ?? null;
  } catch {
    return null;
  }
}
