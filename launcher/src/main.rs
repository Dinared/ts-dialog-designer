//! Dialog Tool launcher: a single executable that serves the editor (embedded at build time) on localhost
//! and opens it in the browser.
//!
//! - The editor needs a Chromium-based browser for folder access, so Chrome / Edge / Brave are tried first
//!   (as an app window), then the system's default browser. If none of them opens, the user gets a message
//!   box with the address to open by hand.
//! - The port is fixed (first free one of PORTS) so the page keeps the same origin between runs: the browser
//!   keys its autosave and the remembered folder by origin.
//! - Running it again while it's already running just opens another window on the running instance.
//! - The page pings PING_PATH while it's open; once no editor window has pinged for IDLE_LIMIT, the launcher
//!   exits. (On Windows it has no console window, so this is how it ends.)

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

include!(concat!(env!("OUT_DIR"), "/assets.rs"));

const PORTS: std::ops::Range<u16> = 47615..47625;
/// The editor's version (from package.json, set by `npm run dist`), or the launcher's own when built directly.
const VERSION: &str = match option_env!("DIALOG_TOOL_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};
const PING_PATH: &str = "/__dialog-tool/ping";
/// What the ping answers, so a running launcher can be told apart from anything else on the port.
const PING_REPLY: &str = "dialog-tool";
/// Exit once no editor window has pinged for this long. The page pings every 20 s, but browsers slow timers
/// in background tabs down to about once a minute, so this leaves room for that.
const IDLE_LIMIT: Duration = Duration::from_secs(150);
/// A browser that exits with an error within this time counts as not opened. One that's still running after
/// it (or that exited successfully, e.g. by handing the window to an already running browser) counts as opened.
const LAUNCH_GRACE: Duration = Duration::from_secs(2);
const TITLE: &str = "Dialog Tool";

fn main() {
    for port in PORTS {
        match TcpListener::bind(("127.0.0.1", port)) {
            Ok(listener) => return serve(listener, port),
            Err(_) if is_running_here(port) => {
                // Already running: just open another editor window.
                let address = url(port);
                if !open_browser(&address) {
                    alert(&no_browser_message(&address));
                }
                return;
            }
            Err(_) => continue, // something else has this port
        }
    }
    alert(&format!(
        "Dialog Tool couldn't start: ports {} to {} are all taken by other programs.",
        PORTS.start,
        PORTS.end - 1
    ));
    std::process::exit(1);
}

fn url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/")
}

fn serve(listener: TcpListener, port: u16) {
    let last_ping = Arc::new(Mutex::new(Instant::now()));
    // Set while the "no browser" message is up, so the launcher doesn't quit under it.
    let alerting = Arc::new(AtomicBool::new(false));

    {
        let last_ping = Arc::clone(&last_ping);
        let alerting = Arc::clone(&alerting);
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(5));
            if !alerting.load(Ordering::SeqCst) && last_ping.lock().unwrap().elapsed() > IDLE_LIMIT {
                std::process::exit(0);
            }
        });
    }

    let address = url(port);
    println!("Dialog Tool {VERSION} is running at {address}");
    println!("It stops by itself a couple of minutes after the last editor window is closed (or press Ctrl+C).");

    // Opened on its own thread, so requests are already answered while it checks whether the browser started.
    {
        let last_ping = Arc::clone(&last_ping);
        let address = address.clone();
        thread::spawn(move || {
            if !open_browser(&address) {
                alerting.store(true, Ordering::SeqCst);
                alert(&format!(
                    "{}\n\nDialog Tool keeps running for a couple of minutes so you can do that.",
                    no_browser_message(&address)
                ));
                // Give the user the full idle time from when they closed the message.
                *last_ping.lock().unwrap() = Instant::now();
                alerting.store(false, Ordering::SeqCst);
            }
        });
    }

    for stream in listener.incoming().flatten() {
        let last_ping = Arc::clone(&last_ping);
        thread::spawn(move || {
            let _ = handle(stream, port, &last_ping);
        });
    }
}

fn handle(mut stream: TcpStream, port: u16, last_ping: &Mutex<Instant>) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut reader = BufReader::new(stream.try_clone()?);

    let mut request_line = String::new();
    reader.read_line(&mut request_line)?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");

    let mut host = String::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("host") {
                host = value.trim().to_string();
            }
        }
    }

    // Only answer requests addressed to this server itself. A web page elsewhere could otherwise point its
    // own domain name at 127.0.0.1 ("DNS rebinding") and read the editor through it.
    let allowed = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    if !allowed.iter().any(|h| h.eq_ignore_ascii_case(&host)) {
        return respond(&mut stream, "403 Forbidden", "text/plain; charset=utf-8", b"Forbidden", false, method);
    }
    if method != "GET" && method != "HEAD" {
        return respond(&mut stream, "405 Method Not Allowed", "text/plain; charset=utf-8", b"Method not allowed", false, method);
    }

    let path = target.split(['?', '#']).next().unwrap_or("/");

    if path == PING_PATH {
        *last_ping.lock().unwrap() = Instant::now();
        return respond(&mut stream, "200 OK", "text/plain; charset=utf-8", PING_REPLY.as_bytes(), false, method);
    }

    let wanted = if path == "/" { "/index.html" } else { path };
    match find(wanted) {
        Some(body) => {
            // Vite gives built assets content-hashed names, so they never change; index.html always must be fresh.
            let immutable = wanted.starts_with("/assets/");
            respond(&mut stream, "200 OK", content_type(wanted), body, immutable, method)
        }
        None => respond(&mut stream, "404 Not Found", "text/plain; charset=utf-8", b"Not found", false, method),
    }?;
    let _ = stream.shutdown(Shutdown::Both);
    Ok(())
}

fn find(path: &str) -> Option<&'static [u8]> {
    FILES.iter().find(|(p, _)| *p == path).map(|(_, body)| *body)
}

fn respond(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    immutable: bool,
    method: &str,
) -> std::io::Result<()> {
    let cache = if immutable { "public, max-age=31536000, immutable" } else { "no-cache" };
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: {cache}\r\n\
         X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    if method != "HEAD" {
        stream.write_all(body)?;
    }
    stream.flush()
}

fn content_type(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "txt" => "text/plain; charset=utf-8",
        "map" => "application/json",
        _ => "application/octet-stream",
    }
}

/// Whether a Dialog Tool launcher already answers on `port`.
fn is_running_here(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let request = format!("GET {PING_PATH} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut response = String::new();
    let _ = stream.take(4096).read_to_string(&mut response);
    response.starts_with("HTTP/1.1 200") && response.ends_with(PING_REPLY)
}

// ---- Opening the browser ----

/// Opens `url` as an app window in a Chromium-based browser if one is installed (the editor's folder access
/// needs one), else in the default browser. Returns false if no browser could be opened.
fn open_browser(url: &str) -> bool {
    let app = format!("--app={url}");
    chromium_browsers().iter().any(|browser| launch(Command::new(browser).arg(&app))) || open_default(url)
}

/// Starts `cmd` and reports whether it opened: it didn't fail to start, nor exit with an error within
/// LAUNCH_GRACE. If it's still running then, it's reaped in the background whenever it exits.
fn launch(cmd: &mut Command) -> bool {
    let Ok(mut child) = quiet(cmd).spawn() else { return false };
    let deadline = Instant::now() + LAUNCH_GRACE;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(100)),
            _ => {
                thread::spawn(move || {
                    let _ = child.wait();
                });
                return true;
            }
        }
    }
}

fn no_browser_message(url: &str) -> String {
    format!(
        "Dialog Tool couldn't open a web browser.\n\n\
         Open {url} in Chrome, Edge or Brave to use the editor (other browsers work too, without folder access)."
    )
}

fn quiet(cmd: &mut Command) -> &mut Command {
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[cfg(windows)]
fn chromium_browsers() -> Vec<std::path::PathBuf> {
    let roots = ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"]
        .iter()
        .filter_map(|var| std::env::var_os(var))
        .map(std::path::PathBuf::from);
    let apps = [
        r"Google\Chrome\Application\chrome.exe",
        r"Microsoft\Edge\Application\msedge.exe",
        r"BraveSoftware\Brave-Browser\Application\brave.exe",
    ];
    let mut found = Vec::new();
    for root in roots {
        for app in apps {
            let path = root.join(app);
            if path.is_file() && !found.contains(&path) {
                found.push(path);
            }
        }
    }
    found
}

#[cfg(windows)]
fn open_default(url: &str) -> bool {
    launch(Command::new("cmd").args(["/C", "start", "", url]))
}

/// Shows `message` in a message box and waits until it's closed.
#[cfg(windows)]
fn alert(message: &str) {
    use std::ffi::c_void;

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
    }
    const MB_ICONWARNING: u32 = 0x30;
    const MB_SETFOREGROUND: u32 = 0x1_0000;
    const MB_TOPMOST: u32 = 0x4_0000;

    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (text, caption) = (wide(message), wide(TITLE));
    // SAFETY: both strings are NUL-terminated UTF-16 that outlive the call; a null owner window is allowed.
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), MB_ICONWARNING | MB_SETFOREGROUND | MB_TOPMOST);
    }
}

#[cfg(not(windows))]
fn chromium_browsers() -> Vec<std::path::PathBuf> {
    let names = [
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "microsoft-edge",
        "microsoft-edge-stable",
        "brave-browser",
        "brave",
        "vivaldi",
    ];
    let Some(path) = std::env::var_os("PATH") else { return Vec::new() };
    let dirs: Vec<_> = std::env::split_paths(&path).collect();
    names
        .iter()
        .filter_map(|name| dirs.iter().map(|d| d.join(name)).find(|p| p.is_file()))
        .collect()
}

#[cfg(not(windows))]
fn open_default(url: &str) -> bool {
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    launch(Command::new(opener).arg(url))
}

/// Prints `message` and shows it in a dialog, waiting until it's closed. With no standard library dialog on
/// Linux, this uses the first dialog program that works (zenity on GNOME and others, kdialog on KDE, xmessage
/// as a last resort), or a desktop notification if none does.
#[cfg(not(windows))]
fn alert(message: &str) {
    eprintln!("{message}");

    let dialogs: Vec<Vec<&str>> = if cfg!(target_os = "macos") {
        vec![vec![
            "osascript",
            "-e",
            "on run argv",
            "-e",
            "display alert (item 1 of argv) message (item 2 of argv) as warning",
            "-e",
            "end run",
            TITLE,
            message,
        ]]
    } else {
        vec![
            vec!["zenity", "--warning", "--no-markup", "--title", TITLE, "--text", message],
            vec!["kdialog", "--title", TITLE, "--sorry", message],
            vec!["xmessage", "-center", "-title", TITLE, message],
            vec!["notify-send", "--urgency=critical", TITLE, message],
        ]
    };
    for dialog in dialogs {
        let shown = quiet(Command::new(dialog[0]).args(&dialog[1..]))
            .status()
            // 1 is how zenity reports the window being closed instead of OK'd.
            .is_ok_and(|status| matches!(status.code(), Some(0 | 1)));
        if shown {
            return;
        }
    }
}
