# Dialog Tool

A small browser-based editor for dialogue trees. You draw the tree as a flowchart and export it as a TypeScript file.

![The Dialog Tool editor with the sample "Merchant intro" dialogue: node types in the toolbar, the dialogue as a flowchart on the canvas, and the Dialogue tab on the right.](docs/screenshots/app.png)

```sh
npm install
npm run dev      # start the editor
npm test         # codegen tests (they also type-check the generated output with tsc)
npm run build
```

## Distributable

`npm run dist` builds a single executable per platform into `out/`, named after the `version` in `package.json` (e.g. `dialog-tool-0.1.0-linux-x64`). The launcher also prints that version when it starts:

| File | Runs on |
|---|---|
| `out/dialog-tool-<version>-linux-x64` | Linux x64 |
| `out/dialog-tool-<version>-windows-x64.exe` | Windows x64 |

Each is about 1 MB and needs nothing installed. Running it starts a small local server with the editor built in, on `http://127.0.0.1:47615` (or the next free port up to 47624). It then opens the editor as an app window in Chrome, Edge or Brave, or in the default browser if none of those is found. Folder access needs a Chromium-based browser, so the editor falls back to file downloads in others.

- Running it again while it's running just opens another window.
- It stops by itself about 2½ minutes after the last editor window is closed. On Windows there's no console window; on Linux, started from a terminal, it also stops on Ctrl+C.
- The port stays the same between runs, so the browser keeps the autosaved dialogue and the remembered folder.

`npm run dist -- linux` or `npm run dist -- windows` builds just one of them. Building needs:

- a Rust toolchain: `rustup default stable`;
- for Windows, cross-compiled from Linux: `rustup target add x86_64-pc-windows-gnu` and the MinGW-w64 linker (Arch: `sudo pacman -S mingw-w64-gcc`, Debian/Ubuntu: `sudo apt install gcc-mingw-w64-x86-64`).

The launcher is `launcher/`, a Rust program that only uses the standard library. Its build script embeds `dist/` (the output of `npm run build`) into the executable.

## Using it

- **Add nodes** with the toolbar buttons. A new node is selected right away. Selecting a node, new or clicked, opens it in the **Node** tab with the keyboard in its content (for Branching and Choices, the first entry), so you can start typing. Node ids are UUIDs generated for you. The canvas shows the first 8 characters of each one.
- **First node**: the first node you add becomes the dialogue's entry point, exported as `firstNode`. Use "Set as first node" in the Node tab to change it.
- **Connect** a node by dragging from an output handle (the dot on the right) to another node. Each output leads to exactly one node. If you connect an output that's already connected, the new connection replaces the old one. An output with no connection ends the dialogue (`next: null`).
- **Drop a connection on empty canvas** to create a node there. A menu of node types opens where you released, and the node you pick is created at that spot, already connected. You can drag from an output, or backwards from an input. Backwards, the new node's output (its first one for Branching and Choices) leads to that input, and Goto isn't offered because it has no output. <kbd>Esc</kbd> or a click elsewhere cancels.
- **Delete** the selected nodes or edges with <kbd>Delete</kbd>/<kbd>Backspace</kbd>. While a node's content has the keyboard, those keys edit the text. Press <kbd>Esc</kbd> first to give the keyboard back to the canvas, or use **Delete node** in the Node tab.
- The **Dialogue** tab holds the export settings and lists any problems. Click a problem to jump to its node.
- The **TypeScript** tab shows a live preview of the export.
- **Open folder…** to work in a folder on disk. The panel on the left shows its `*.dialog.json` files as a tree, sub-folders included (hidden folders and `node_modules` are skipped). Click a file to open it. Hover a folder (or use the buttons next to the root) and click **+** for a new dialogue in it or **+📁** for a new sub-folder.
- **Save** (<kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>S</kbd>) writes `<Name>.dialog.json` (the editable source) and `<Name>.ts` (the export) side by side in the dialogue's folder. If the dialogue has errors, only the `.json` is written and the existing `.ts` is left unchanged. Renaming a dialogue renames both files when you save. Picking another **Folder** in the Dialogue tab moves both files there when you save. Saving also writes `Definitions.ts` (the shared `Dialogue` types, see below) to the root of the opened folder if it's missing or out of date. It's generated, so don't edit it by hand.
- Tick **Auto-save** (next to Save) to have every change written to the folder as it's made, the same as pressing Save. Auto-save never replaces an existing file: if another dialogue already has the name, it shows a warning and waits until you rename the dialogue or press Save. A dialogue that was never saved is only written once you edit it, not just because you opened a folder. The setting is remembered in the browser.
- **− 100% +** at the right end of the toolbar zooms the panels: the toolbar, the file list, the side panel and dialogs. Click the percentage to go back to 100%. The canvas isn't affected, since it has its own zoom (the buttons at its bottom left, or the mouse wheel). The zoom level is remembered in the browser.
- Your work is also autosaved in the browser, and the last folder is remembered. After a reload, click **Reopen <folder>** if the browser asks for access again.
- Folder access needs a Chromium-based browser (Chrome, Edge, Opera…). Other browsers get **Open…** / **Save project** / **Export .ts** instead, which upload and download single files.

## Node types

| Node | Content | Exported as |
|---|---|---|
| Text | one or more single-line strings | `content: () => { return ["…", "…"]; }` (typed as `string[]`) |
| Script | statements | `content: () => { <statements> }` |
| Image | the name of an image exported by `Main` (not quoted) | `content: () => { return Main.<name>; }` (typed as the folder's image type, `Main.AssetImage` by default) |
| Branching | *n* single-line conditions + an "otherwise" output | `branches: [{ condition: () => { return <expr>; }, next }]`, `fallback` |
| Choices | *n* option strings | `choices: [{ text: () => { return "…"; }, next }]` |
| Label | a name (a valid identifier) | `{ type: "label", name: "…", next }`, plus `export const <Name> = "<node id>";` |
| Goto | a label, a label in another dialogue of the folder, or another dialogue | `{ type: "goto", next: () => { return <Name>; } }` (the label's const), `return <Other>.<Name>;`, or `return <Other>.<otherDialogue>;` (the other dialogue's exported const, typed `Dialogue`) |

Text lines are edited like lines in a text editor. <kbd>Enter</kbd> splits the line at the cursor, and <kbd>Backspace</kbd> at the start of a line joins it to the previous one. Pasting several lines inserts them as separate lines. Projects saved before text nodes had lines are converted when opened: each line of the old text becomes one entry.

A label is a named entry point, and flow continues through its output. Its const is emitted before the dialogue object. A goto has no output: it jumps to the label it names. A **Go to label** button on the goto node (and in its Node tab) selects the label and shows it on the canvas. For a goto into another dialogue, the button (**Go to start** when there's no label) opens that dialogue and shows the label or its first node. The button only appears when the target can be found: the label in this dialogue, or the dialogue (and label) in the open folder. After a jump, a **← Back** button just below the node you landed on returns to the goto you jumped from, reopening its dialogue if the jump went to another one. It goes away once you select a different node. The label doesn't have to be in the same dialogue. A goto to a label from another file works as long as that label's const is in scope, e.g. through an import in the file header. Labels can be entered from outside, so they count as entry points when the editor warns about unreachable nodes.

**Gotos into other dialogues.** When you work in a folder, a goto's Node tab has a **Target dialogue** picker listing the folder's other dialogues. Its label field then suggests that dialogue's labels. Leave the label empty to jump to the start of that dialogue. The goto then returns that dialogue's exported const (e.g. `Merchant_intro.merchantIntro`), and your game starts it at its `firstNode`. The const's name comes from the other dialogue's Name, so after renaming a dialogue, re-save the dialogues that start it. The export imports that dialogue's `.ts` with a path relative to its own folder, e.g. `import * as Merchant_intro from "../npcs/Merchant_intro";`. The import is named after the file, with `_2`, `_3`… added if that name is already used in the file. A goto's `next` is a function (`() => Dialogue | DialogueNodeId`) that's called when the jump is taken. Dialogues that jump into each other import each other, and only by then are both sure to be loaded. A goto whose dialogue or label can't be found in the folder shows a warning. Renaming or moving a dialogue doesn't update gotos in other dialogues that point to it.

Branch conditions are meant to be evaluated in order: the first one that returns `true` is taken, and `fallback` is used if none do. The player picks a choice manually.

## Export settings

- **Name** sets the file name and the exported const (`Merchant intro` → `Merchant_intro.ts`, `export const merchantIntro`).
- **File header** is emitted verbatim near the top of the file. Put any other imports your content needs here.

Every exported file starts with `import * as Main from "../Main";` (unless turned off in the [folder settings](#folder-settings)), with one more `../` for every sub-folder level below the opened folder (`npcs/merchant/X.ts` imports `"../../../Main"`). So `Main` sits next to the opened dialogue folder. `Main` lives in the project the file is used in (not in this tool) and must export the images that image nodes name, and the image type if it comes from `Main` (`AssetImage` by default, see [Folder settings](#folder-settings)). Every exported file also starts with `import * as Content from "../Content";` (always, with the same `../` per sub-folder level), so `Content` sits next to `Main` and must exist in the target project. The label names `Main` and `Content` are reserved because of these imports.

The `Dialogue` / `DialogueNode` types live in one shared `Definitions.ts` in the root of the opened folder. It imports `"../Main"` for the image type. Every exported file imports `Dialogue` from it, so `Dialogue` is also a reserved label name: `X.ts` in the root imports `"./Definitions"`, and `npcs/merchant/X.ts` imports `"../../Definitions"`. In browsers without folder access, download it from the TypeScript tab and put it next to your exported files.

## Folder settings

**⚙ Folder settings**, at the bottom of the left panel, holds settings for every dialogue in the opened folder. They're saved in `dialog-tool.json` at the folder's root, and saving them rewrites `Definitions.ts` right away.

- **Image type**: the type image nodes return, e.g. `Main.Sprite` or `string` (default `Main.AssetImage`). The images that `Main` exports have to match it. If the type doesn't refer to `Main`, `Definitions.ts` doesn't import `Main` at all.
- **Import Main** (on by default): adds `import * as Main from "../Main";` to every exported dialogue. Turn it off if your project provides `Main` some other way. Image nodes still return `Main.<name>`, so a dialogue with image nodes then needs to import `Main` in its File header; it gets a warning otherwise. Each dialogue's `.ts` picks up the change the next time it's saved. This setting doesn't affect `Definitions.ts`, which follows the image type.

The exported files expect to find `Main.ts` at `../Main` from the opened folder, i.e. next to that folder, wherever the exports end up. Files in sub-folders reach the same file with more `../`, and so does `Definitions.ts`. Image nodes return `Main.<name>` and the default image type is `Main.AssetImage`, so `Main.ts` re-exports the image type and every image, e.g.:

```ts
// Main.ts
export { AssetImage } from "../Assets/Asset";

export * from "../Assets/AssetImg";
```

## Example output

```ts
import * as Main from "../Main";
import type { Dialogue } from "./Definitions";

// …

export const merchantIntro: Dialogue = {
  name: "Merchant intro",
  firstNode: "0b3c6a4e-6f1d-4c55-9a43-2f6f1c0d8a01",
  nodes: {
    "0b3c6a4e-6f1d-4c55-9a43-2f6f1c0d8a01": {
      type: "image",
      content: () => {
        return Main.MerchantSmiling;
      },
      next: "1d7e2b90-3a5c-4e8f-b0d2-7c9a4e6f1b02",
    },
    "3c1e8d5a-2f7b-4a96-8e3c-5d0f7a2b6c04": {
      type: "branch",
      branches: [
        {
          condition: () => {
            return player.gold >= 10;
          },
          next: "4e6a0f27-9c3d-4b18-b5e2-8a7c1d3f9e05",
        },
      ],
      fallback: "6a8d3e19-7b2c-4f50-a1d4-9e3f5b7c0a07",
    },
    // …
  },
};
```

## Layout

- `src/codegen.ts`: validation and TypeScript generation. This is pure logic and has no React in it.
- `src/project.ts`: the project file format, (de)serialization, and the sample dialogue.
- `src/App.tsx`: the editor shell (React Flow canvas, toolbar, sidebar).
- `src/highlight.ts`: a small TypeScript tokenizer for syntax highlighting (`src/components/Code.tsx` renders it, and also provides the highlighted editor used for scripts and conditions).
- `src/folder.ts`: reading and writing the opened folder and its sub-folders (File System Access API).
- `launcher/`: the Rust launcher of the distributable (see [Distributable](#distributable)); `scripts/dist.mjs` builds it.
- `src/components/`: the canvas node, the node inspector, the dialogue settings panel, and the file tree.
