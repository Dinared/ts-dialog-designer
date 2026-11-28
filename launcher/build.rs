//! Embeds the built web app (`../dist`, from `npm run build`) into the executable: generates a table of
//! (URL path, bytes) pairs that main.rs includes.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let dist = manifest.join("..").join("dist");
    println!("cargo:rerun-if-changed={}", dist.display());
    // A new version from package.json (see scripts/dist.mjs) needs a rebuild.
    println!("cargo:rerun-if-env-changed=DIALOG_TOOL_VERSION");

    if !dist.join("index.html").is_file() {
        panic!(
            "{} has no index.html. Build the web app first: `npm run build` (or use `npm run dist`, which does both).",
            dist.display()
        );
    }

    let mut files = Vec::new();
    collect(&dist, &dist, &mut files);
    files.sort();

    let mut out = String::from("/// The built web app: (URL path, contents).\npub static FILES: &[(&str, &[u8])] = &[\n");
    for (url, path) in &files {
        println!("cargo:rerun-if-changed={}", path.display());
        let abs = path.canonicalize().unwrap();
        out.push_str(&format!("    ({:?}, include_bytes!({:?})),\n", url, abs.to_string_lossy()));
    }
    out.push_str("];\n");

    let dest = PathBuf::from(env::var("OUT_DIR").unwrap()).join("assets.rs");
    fs::write(dest, out).unwrap();
}

fn collect(root: &Path, dir: &Path, files: &mut Vec<(String, PathBuf)>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            collect(root, &path, files);
        } else {
            let rel = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            files.push((format!("/{rel}"), path));
        }
    }
}
