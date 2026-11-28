/**
 * Working with a folder on disk through the File System Access API (Chromium browsers).
 * A folder holds `<base>.dialog.json` sources; each one is saved together with its `<base>.ts` export.
 */
import { fileNameFor } from "./codegen";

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

/** "Merchant_intro.dialog.json" -> "Merchant_intro.ts" */
export const tsNameForJson = (jsonName: string) => jsonName.slice(0, -JSON_EXT.length) + ".ts";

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

/** Names of the dialogue sources in the folder, sorted. */
export async function listDialogues(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of dir.values()) {
    if (entry.kind === "file" && entry.name.endsWith(JSON_EXT)) names.push(entry.name);
  }
  return names.sort((a, b) => a.localeCompare(b));
}

export async function readText(dir: FileSystemDirectoryHandle, name: string): Promise<string> {
  const handle = await dir.getFileHandle(name);
  return (await handle.getFile()).text();
}

export async function writeText(dir: FileSystemDirectoryHandle, name: string, text: string): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true });
  const stream = await handle.createWritable();
  await stream.write(text);
  await stream.close();
}

/** Removes a file; a file that's already gone is not an error. */
export async function removeFile(dir: FileSystemDirectoryHandle, name: string): Promise<void> {
  try {
    await dir.removeEntry(name);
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
