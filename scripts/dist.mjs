// Builds the distributable: the web app, embedded into the Rust launcher (launcher/), one executable per
// platform in out/.
//
// Files are named after the version in package.json, e.g. out/dialog-tool-0.1.0-linux-x64.
//
//   npm run dist                 Linux and Windows
//   npm run dist -- linux        only Linux
//   npm run dist -- windows      only Windows
//
// Needs a Rust toolchain (rustup). Windows builds are cross-compiled from Linux and also need the
// x86_64-pc-windows-gnu target and the MinGW-w64 linker (see README).

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
// The version in package.json goes into the file names (and into the launcher, which prints it).
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (!/^[0-9A-Za-z.+-]+$/.test(version ?? "")) {
  console.error(`package.json has no usable "version" (found ${JSON.stringify(version)}).`);
  process.exit(2);
}
const out = join(root, "out");
const manifest = join(root, "launcher", "Cargo.toml");

const TARGETS = {
  linux: {
    triple: "x86_64-unknown-linux-gnu",
    binary: "dialog-tool",
    output: `dialog-tool-${version}-linux-x64`,
    needs: [],
  },
  windows: {
    triple: "x86_64-pc-windows-gnu",
    binary: "dialog-tool.exe",
    output: `dialog-tool-${version}-windows-x64.exe`,
    needs: [
      {
        tool: "x86_64-w64-mingw32-gcc",
        hint: "Install the MinGW-w64 cross compiler (Arch: `sudo pacman -S mingw-w64-gcc`, Debian/Ubuntu: `sudo apt install gcc-mingw-w64-x86-64`).",
      },
    ],
  },
};

const requested = process.argv.slice(2);
const names = requested.length ? requested : Object.keys(TARGETS);
for (const name of names) {
  if (!TARGETS[name]) {
    console.error(`Unknown target "${name}". Use: ${Object.keys(TARGETS).join(", ")}.`);
    process.exit(2);
  }
}

const onPath = (tool) =>
  (process.env.PATH ?? "").split(delimiter).some((dir) => {
    try {
      return statSync(join(dir, tool)).isFile();
    } catch {
      return false;
    }
  });

const run = (cmd, args) => {
  console.log(`\n> ${cmd} ${args.join(" ")}`);
  return spawnSync(cmd, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, DIALOG_TOOL_VERSION: version },
  }).status === 0;
};

if (!run("npm", ["run", "build"])) process.exit(1);

// Rust targets installed in the toolchain (empty if rustup can't say).
let installedTargets = [];
try {
  installedTargets = execFileSync("rustup", ["target", "list", "--installed"], { encoding: "utf8" }).split("\n");
} catch {
  /* checked per target below */
}

mkdirSync(out, { recursive: true });
const built = [];
const failed = [];
for (const name of names) {
  const t = TARGETS[name];
  const missing = t.needs.filter((n) => !onPath(n.tool));
  if (installedTargets.length && !installedTargets.includes(t.triple)) {
    missing.unshift({ tool: t.triple, hint: `Add the Rust target: \`rustup target add ${t.triple}\`.` });
  }
  if (missing.length) {
    failed.push({ name, why: missing.map((m) => m.hint) });
    continue;
  }
  if (!run("cargo", ["build", "--release", "--manifest-path", manifest, "--target", t.triple])) {
    failed.push({ name, why: ["cargo build failed (see above)."] });
    continue;
  }
  const from = join(root, "launcher", "target", t.triple, "release", t.binary);
  const to = join(out, t.output);
  copyFileSync(from, to);
  if (name !== "windows") chmodSync(to, 0o755);
  built.push(`${to} (${(statSync(to).size / 1024 / 1024).toFixed(1)} MB)`);
}

console.log("");
for (const b of built) console.log(`Built ${b}`);
for (const f of failed) console.log(`Skipped ${f.name}:\n  ${f.why.join("\n  ")}`);
process.exit(failed.length ? 1 : 0);
