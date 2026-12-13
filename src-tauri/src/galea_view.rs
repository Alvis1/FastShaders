//! The Galea signal page: what the node's "Signals…" button opens. A page in
//! the user's WEB BROWSER, served by the desktop app on this computer only,
//! that draws every output, every sensor's trace and each channel's health,
//! and can change the Galea node's six filter settings and which of its
//! unwired sockets it shows.
//!
//! The owner asked for it on 2026-12-12 in place of the in-app window, and so
//! amended the Galea rule "only raw bytes cross IPC, to the main webview
//! only": the same numbers now also reach a page outside the app. Everything
//! below exists to keep that page from being more than it was asked to be.
//!
//! ## What the page can and cannot do
//!
//! - It WATCHES the frames a running session makes (`Hub`, fed by galea.rs).
//! - It may ASK for one of six filter settings to change (`POST …/set`, two
//!   bytes: a field and a value, both indices into closed vocabularies) or,
//!   since the owner's "C yes" of 2026-12-13, for the node's sockets to be
//!   shown or hidden (four bytes: `ASK_SOCKETS` and an output mask), for
//!   sensors to be used or left out (five bytes: `ASK_SENSORS` and the mask
//!   of the sensors left out), for a group's frequency band (six bytes:
//!   `ASK_BAND`, the group and two edges in tenths of a hertz) or for the
//!   compensation of electrode channels (6 to 18 bytes: `ASK_COMP`, a channel
//!   mask, a row count and up to four rows of a source and a weight in whole
//!   percent). Every request is whole numbers of a length its first bytes fix
//!   (`galea::valid_ask`). It is
//!   handed to the main webview as a SETTING frame on the running session's
//!   own channel; the webview edits the Galea node as its menu would, and
//!   the session is reconfigured through `galea_configure`.
//! - It can START nothing and STOP nothing, remove no wire, and no route
//!   names a source or an address: the arm light in the app stays the only
//!   way to connect.
//! - Nothing the headset sends reaches it as text: frames are a tag byte and
//!   fixed-width numbers, as on the channel.
//!
//! ## The server
//!
//! - Bound to 127.0.0.1 on a port the system picks, started only by the
//!   `galea_view` command (the main webview, the "Signals…" button) and
//!   stopped after `IDLE_STOP` with no page open. A later start has a new
//!   port and a new token.
//! - Every path begins with a 128-bit token made at the start, so another
//!   page or program on this computer cannot name a route. The app opens the
//!   address in the system's browser itself; the webview never learns it.
//!   The token is in the browser's address bar and history, and was for a
//!   moment an argument of the command that opened the browser: it keeps
//!   OTHER PAGES out, not a program already running as this user.
//! - Every request must name `127.0.0.1:<port>` as its `Host` (a rebound DNS
//!   name is refused), must not say `Sec-Fetch-Site: cross-site` or
//!   `same-site`, and a request that carries an `Origin` must carry the
//!   page's own. `set` requires that `Origin` and a content type no HTML form
//!   can send. No response carries a CORS header.
//! - The page's files are compiled in (`include_str!`); nothing is read from
//!   disk, and the page's own policy lets it load and reach nothing else.

use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::net::Ipv4Addr;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::galea::{
    valid_ask, GaleaState, FAILED, FORBIDDEN, FRAME_CONFIG, FRAME_END, FRAME_IDLE, FRAME_STATE,
    MAIN_WEBVIEW, MAX_ASK_BYTES,
};

/// The pages that may watch at once.
const MAX_CLIENTS: usize = 4;
/// Frames one page may fall behind (about three seconds of a stream) before
/// it is dropped; it connects again by itself.
const CLIENT_QUEUE: usize = 512;
/// Requests waiting for the session thread to pass them on.
const MAX_SETTINGS: usize = 16;
/// The least time between two requests that are taken.
const SETTING_GAP: Duration = Duration::from_millis(40);
/// With nothing to send, a page is sent an IDLE frame this often: its sign
/// that the app is still there.
const HEARTBEAT: Duration = Duration::from_secs(1);
/// The server stops once no page has been open for this long.
const IDLE_STOP: Duration = Duration::from_secs(60);
/// How often the server looks at its stop flag.
const SERVER_POLL: Duration = Duration::from_millis(250);
/// The most bytes one chunk of a stream carries.
const BATCH_BYTES: usize = 16 * 1024;

const PAGE_HTML: &str = include_str!("galea_view/page.html");
const PAGE_JS: &str = include_str!("galea_view/view.js");
const PAGE_CSS: &str = include_str!("galea_view/view.css");

/// The page's own policy: its two files, its own server, nothing else. The
/// `data:` picture is the empty tab icon, so no browser asks for one.
const PAGE_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// ---------------------------------------------------------------------------
// The hub: from the session thread to the pages, and back
// ---------------------------------------------------------------------------

type Frame = Arc<[u8]>;

/// What the session thread and the page server share. The session publishes
/// its frames; each open page has a bounded queue of them; what a page asks
/// for waits here until the session thread hands it to the webview.
#[derive(Default)]
pub(crate) struct Hub {
    inner: Mutex<HubInner>,
    /// The pages open now, readable without the lock: the session thread asks
    /// on every turn.
    watchers: AtomicUsize,
    /// Requests waiting, likewise.
    waiting: AtomicUsize,
}

#[derive(Default)]
struct HubInner {
    /// The session whose frames are passed on; 0 while none runs.
    session: u64,
    sessions: u64,
    /// The running session's last CONFIG and STATE frame: what a page that
    /// opens mid-session is told first.
    config: Option<Frame>,
    state: Option<Frame>,
    clients: Vec<(u64, SyncSender<Frame>)>,
    joined: u64,
    /// What the pages asked for, each as `valid_ask` passed it.
    asks: VecDeque<Vec<u8>>,
    last_request: Option<Instant>,
}

/// How a page's request ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Asked {
    Queued,
    /// Not a setting, or not one of its values.
    Unknown,
    /// No session runs: there is nothing to configure and nobody to tell.
    NoSession,
    /// Too many, too fast.
    Busy,
}

impl Hub {
    fn lock(&self) -> MutexGuard<'_, HubInner> {
        // Plain data; a panic elsewhere cannot leave it torn.
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A session is about to run: from now on only ITS frames are passed on.
    /// The number it must publish under.
    pub(crate) fn begin(&self) -> u64 {
        let mut inner = self.lock();
        inner.sessions += 1;
        inner.session = inner.sessions;
        inner.config = None;
        inner.state = None;
        inner.asks.clear();
        self.waiting.store(0, Ordering::SeqCst);
        inner.session
    }

    /// One frame of session `session`, for every open page. A frame of any
    /// session but the one begun last is dropped. END ends the session here
    /// too: what was asked of it is forgotten.
    pub(crate) fn publish(&self, session: u64, frame: &[u8]) {
        let tag = frame.first().copied();
        let kept = matches!(tag, Some(FRAME_STATE | FRAME_CONFIG | FRAME_END));
        if !kept && !self.watched() {
            return;
        }
        let mut inner = self.lock();
        if session == 0 || session != inner.session {
            return;
        }
        let frame: Frame = Arc::from(frame);
        match tag {
            Some(FRAME_STATE) => inner.state = Some(Arc::clone(&frame)),
            Some(FRAME_CONFIG) => inner.config = Some(Arc::clone(&frame)),
            Some(FRAME_END) => {
                inner.session = 0;
                inner.config = None;
                inner.state = None;
                inner.asks.clear();
                self.waiting.store(0, Ordering::SeqCst);
            }
            _ => {}
        }
        if inner.clients.is_empty() {
            return;
        }
        // A page whose queue is full has stopped reading: it is let go, and
        // its stream ends.
        inner
            .clients
            .retain(|(_, sender)| sender.try_send(Arc::clone(&frame)).is_ok());
        self.watchers.store(inner.clients.len(), Ordering::SeqCst);
    }

    /// Whether a page is open.
    pub(crate) fn watched(&self) -> bool {
        self.watchers.load(Ordering::SeqCst) > 0
    }

    /// What the pages asked for since the last call, for session `session`
    /// to hand to the webview.
    pub(crate) fn take_asks(&self, session: u64) -> Vec<Vec<u8>> {
        if self.waiting.load(Ordering::SeqCst) == 0 {
            return Vec::new();
        }
        let mut inner = self.lock();
        if session == 0 || session != inner.session {
            return Vec::new();
        }
        self.waiting.store(0, Ordering::SeqCst);
        inner.asks.drain(..).collect()
    }

    /// A page opened: its queue, already holding what it must know first —
    /// the running session's settings and state, or one IDLE frame when
    /// nothing runs. Nothing when too many pages are open.
    pub(crate) fn join(&self) -> Option<(u64, Receiver<Frame>)> {
        let mut inner = self.lock();
        if inner.clients.len() >= MAX_CLIENTS {
            return None;
        }
        let (sender, receiver) = mpsc::sync_channel::<Frame>(CLIENT_QUEUE);
        let hello: Vec<Frame> = match (&inner.config, &inner.state) {
            (Some(config), state) => std::iter::once(config).chain(state).cloned().collect(),
            _ => vec![Arc::from(&[FRAME_IDLE][..])],
        };
        for frame in hello {
            let _ = sender.try_send(frame);
        }
        inner.joined += 1;
        let id = inner.joined;
        inner.clients.push((id, sender));
        self.watchers.store(inner.clients.len(), Ordering::SeqCst);
        Some((id, receiver))
    }

    /// A page's stream ended.
    pub(crate) fn leave(&self, id: u64) {
        let mut inner = self.lock();
        inner.clients.retain(|(client, _)| *client != id);
        self.watchers.store(inner.clients.len(), Ordering::SeqCst);
    }

    /// A page asks for something: a setting to become one of its choices,
    /// or the sockets to show (`valid_ask`).
    fn ask(&self, ask: &[u8], now: Instant) -> Asked {
        if !valid_ask(ask) {
            return Asked::Unknown;
        }
        let mut inner = self.lock();
        if inner.session == 0 {
            return Asked::NoSession;
        }
        let too_soon = inner
            .last_request
            .is_some_and(|at| now.saturating_duration_since(at) < SETTING_GAP);
        if too_soon || inner.asks.len() >= MAX_SETTINGS {
            return Asked::Busy;
        }
        inner.last_request = Some(now);
        inner.asks.push_back(ask.to_vec());
        self.waiting.store(inner.asks.len(), Ordering::SeqCst);
        Asked::Queued
    }
}

#[cfg(test)]
impl Hub {
    /// For galea.rs's tests: ask as a page would; true when it was queued.
    pub(crate) fn ask_for_test(&self, ask: &[u8], now: Instant) -> bool {
        self.ask(ask, now) == Asked::Queued
    }
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/// What of a request decides its answer.
#[derive(Clone, Copy, Debug, Default)]
struct Head<'a> {
    method: &'a str,
    url: &'a str,
    host: Option<&'a str>,
    origin: Option<&'a str>,
    fetch_site: Option<&'a str>,
    content_type: Option<&'a str>,
    length: Option<usize>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Route {
    Page,
    Script,
    Style,
    Stream,
    Set,
    /// Refused, with this status and no body.
    Refuse(u16),
}

/// Byte by byte, whatever the first difference: the token is a secret.
fn same_bytes(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |diff, (x, y)| diff | (x ^ y))
            == 0
}

/// The one decision about a request. `host` is `127.0.0.1:<port>`.
fn route(head: &Head, host: &str, token: &str) -> Route {
    // A name that merely RESOLVES here (DNS rebinding) is not this server.
    if head.host != Some(host) {
        return Route::Refuse(403);
    }
    // Browsers say where a request comes from; another site's is refused.
    if !matches!(head.fetch_site, None | Some("same-origin" | "none")) {
        return Route::Refuse(403);
    }
    let own_origin = |origin: &str| origin.strip_prefix("http://") == Some(host);
    if head.origin.is_some_and(|origin| !own_origin(origin)) {
        return Route::Refuse(403);
    }
    let (path, query) = match head.url.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (head.url, None),
    };
    let Some(rest) = path
        .strip_prefix('/')
        .and_then(|path| path.split_once('/'))
        .and_then(|(first, rest)| same_bytes(first, token).then_some(rest))
    else {
        return Route::Refuse(404);
    };
    match (head.method, rest, query) {
        ("GET", "", None | Some("lang=en" | "lang=lv")) => Route::Page,
        ("GET", "view.js", None) => Route::Script,
        ("GET", "view.css", None) => Route::Style,
        ("GET", "stream", None) => Route::Stream,
        ("POST", "set", None) => {
            // The page's own script, saying so in a way no form can.
            if head.origin.is_none() || head.content_type != Some("application/octet-stream") {
                Route::Refuse(403)
            } else if !head
                .length
                .is_some_and(|n| (2..=MAX_ASK_BYTES).contains(&n))
            {
                Route::Refuse(400)
            } else {
                Route::Set
            }
        }
        (_, "" | "view.js" | "view.css" | "stream" | "set", None) => Route::Refuse(405),
        _ => Route::Refuse(404),
    }
}

fn header(name: &str, value: &str) -> tiny_http::Header {
    // Every name and value here is this file's own ASCII.
    tiny_http::Header::from_bytes(name.as_bytes(), value.as_bytes())
        .unwrap_or_else(|()| unreachable!("a header written in this file"))
}

/// The headers every answer carries.
fn guarded<R: Read>(response: tiny_http::Response<R>) -> tiny_http::Response<R> {
    response
        .with_header(header("Cache-Control", "no-store"))
        .with_header(header("X-Content-Type-Options", "nosniff"))
        .with_header(header("Referrer-Policy", "no-referrer"))
        .with_header(header("Cross-Origin-Resource-Policy", "same-origin"))
        .with_header(header("Content-Security-Policy", PAGE_CSP))
}

fn text(body: &'static str, content_type: &str) -> tiny_http::Response<io::Cursor<Vec<u8>>> {
    // Always with its length: the files are small, and whole.
    guarded(tiny_http::Response::from_data(body.as_bytes().to_vec()))
        .with_chunked_threshold(usize::MAX)
        .with_header(header("Content-Type", content_type))
}

fn status(code: u16) -> tiny_http::Response<io::Empty> {
    guarded(tiny_http::Response::empty(code))
}

/// A stream's response head, written by hand: the body is chunks for as long
/// as the page stays.
const STREAM_HEAD: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nCross-Origin-Resource-Policy: same-origin\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";

fn write_chunk(writer: &mut dyn Write, bytes: &[u8]) -> io::Result<()> {
    write!(writer, "{:x}\r\n", bytes.len())?;
    writer.write_all(bytes)?;
    writer.write_all(b"\r\n")?;
    writer.flush()
}

/// One page's stream: frames as they come, an IDLE frame when none does,
/// until the page goes, falls too far behind or the server stops.
fn pump(writer: &mut dyn Write, frames: &Receiver<Frame>, stop: &AtomicBool) -> io::Result<()> {
    writer.write_all(STREAM_HEAD)?;
    let mut batch: Vec<u8> = Vec::with_capacity(2048);
    while !stop.load(Ordering::SeqCst) {
        match frames.recv_timeout(HEARTBEAT) {
            Ok(frame) => {
                batch.extend_from_slice(&frame);
                while batch.len() < BATCH_BYTES {
                    match frames.try_recv() {
                        Ok(more) => batch.extend_from_slice(&more),
                        Err(_) => break,
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => batch.push(FRAME_IDLE),
            Err(RecvTimeoutError::Disconnected) => break,
        }
        write_chunk(writer, &batch)?;
        batch.clear();
    }
    writer.write_all(b"0\r\n\r\n")?;
    writer.flush()
}

/// What one running server's threads share.
struct Served {
    hub: Arc<Hub>,
    host: String,
    token: String,
    stop: AtomicBool,
    /// The pages streaming now.
    streams: AtomicUsize,
    /// When a page was last open, or the "Signals…" button last pressed.
    used: Mutex<Instant>,
}

impl Served {
    fn used(&self) -> MutexGuard<'_, Instant> {
        self.used.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn url(&self, lang: &str) -> String {
        format!("http://{}/{}/?lang={lang}", self.host, self.token)
    }
}

fn header_of<'a>(request: &'a tiny_http::Request, name: &'static str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|header| header.field.equiv(name))
        .map(|header| header.value.as_str())
}

fn answer(mut request: tiny_http::Request, served: &Arc<Served>) {
    let method = request.method().to_string();
    let url = request.url().to_string();
    let decided = route(
        &Head {
            method: &method,
            url: &url,
            host: header_of(&request, "Host"),
            origin: header_of(&request, "Origin"),
            fetch_site: header_of(&request, "Sec-Fetch-Site"),
            content_type: header_of(&request, "Content-Type"),
            length: request.body_length(),
        },
        &served.host,
        &served.token,
    );
    // A response that cannot be written is a page that went.
    let _ = match decided {
        Route::Page => request.respond(text(PAGE_HTML, "text/html; charset=utf-8")),
        Route::Script => request.respond(text(PAGE_JS, "text/javascript; charset=utf-8")),
        Route::Style => request.respond(text(PAGE_CSS, "text/css; charset=utf-8")),
        Route::Refuse(code) => request.respond(status(code)),
        Route::Set => {
            // One byte past the longest request: a body longer than its
            // stated length is refused, never cut to fit.
            let mut body = Vec::with_capacity(MAX_ASK_BYTES + 1);
            let read = request
                .as_reader()
                .take(MAX_ASK_BYTES as u64 + 1)
                .read_to_end(&mut body);
            let code = match read {
                Ok(_) => match served.hub.ask(&body, Instant::now()) {
                    Asked::Queued => 204,
                    Asked::Unknown => 400,
                    Asked::NoSession => 409,
                    Asked::Busy => 429,
                },
                Err(_) => 400,
            };
            request.respond(status(code))
        }
        Route::Stream => {
            stream(request, served);
            Ok(())
        }
    };
}

/// Hand a page its stream, on a thread of its own.
fn stream(request: tiny_http::Request, served: &Arc<Served>) {
    let Some((id, frames)) = served.hub.join() else {
        let _ = request.respond(status(503));
        return;
    };
    served.streams.fetch_add(1, Ordering::SeqCst);
    let shared = Arc::clone(served);
    let spawned = thread::Builder::new()
        .name("galea-view-stream".into())
        .spawn(move || {
            let mut writer = request.into_writer();
            let _ = pump(&mut *writer, &frames, &shared.stop);
            drop(writer);
            shared.hub.leave(id);
            *shared.used() = Instant::now();
            shared.streams.fetch_sub(1, Ordering::SeqCst);
        });
    if spawned.is_err() {
        served.hub.leave(id);
        served.streams.fetch_sub(1, Ordering::SeqCst);
    }
}

/// The server thread's whole life.
fn serve(server: tiny_http::Server, served: Arc<Served>) {
    while !served.stop.load(Ordering::SeqCst) {
        match server.recv_timeout(SERVER_POLL) {
            Ok(Some(request)) => answer(request, &served),
            Ok(None) => {}
            Err(_) => break,
        }
        // Decided under the lock `ViewState::open` takes before it reuses
        // this server, so a press cannot be answered with a dying address.
        let mut used = served.used();
        if served.streams.load(Ordering::SeqCst) > 0 {
            *used = Instant::now();
        } else if used.elapsed() >= IDLE_STOP {
            served.stop.store(true, Ordering::SeqCst);
        }
    }
    served.stop.store(true, Ordering::SeqCst);
}

/// 128 bits through std's `RandomState`, whose keys the OS seeds (engine.rs
/// makes its key the same way).
fn random_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let mut token = String::with_capacity(32);
    for round in 0..2u64 {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u64(round);
        hasher.write_u128(nanos);
        hasher.write_u32(std::process::id());
        token.push_str(&format!("{:016x}", hasher.finish()));
    }
    token
}

// ---------------------------------------------------------------------------
// Managed state and the command
// ---------------------------------------------------------------------------

/// Managed state (main.rs `.manage(galea_view::ViewState::default())`): the
/// page server, while one runs.
#[derive(Default)]
pub struct ViewState(Mutex<Option<Arc<Served>>>);

impl ViewState {
    /// The page's address in `lang`, starting the server when none runs.
    pub(crate) fn open(&self, hub: Arc<Hub>, lang: &str) -> Option<String> {
        let lang = if lang == "lv" { "lv" } else { "en" };
        let mut slot = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(served) = slot.as_ref() {
            let mut used = served.used();
            if !served.stop.load(Ordering::SeqCst) {
                *used = Instant::now();
                return Some(served.url(lang));
            }
        }
        let server = tiny_http::Server::http((Ipv4Addr::LOCALHOST, 0)).ok()?;
        let port = server.server_addr().to_ip()?.port();
        let served = Arc::new(Served {
            hub,
            host: format!("127.0.0.1:{port}"),
            token: random_token(),
            stop: AtomicBool::new(false),
            streams: AtomicUsize::new(0),
            used: Mutex::new(Instant::now()),
        });
        let shared = Arc::clone(&served);
        thread::Builder::new()
            .name("galea-view".into())
            .spawn(move || serve(server, shared))
            .ok()?;
        let url = served.url(lang);
        *slot = Some(served);
        Some(url)
    }

    /// Stop the server, if one runs (tests; the app just exits).
    #[cfg(test)]
    pub(crate) fn stop(&self) {
        if let Some(served) = self.0.lock().unwrap_or_else(PoisonError::into_inner).take() {
            served.stop.store(true, Ordering::SeqCst);
        }
    }
}

/// Hand `url` — made here, from digits, hex and a fixed word — to the
/// system's browser. False when the helper could not be started.
fn open_in_browser(url: &str) -> bool {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("/usr/bin/open");
        command.arg(url);
        command
    };
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        // No shell reads the address, and no console window flashes.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut command = Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", url]);
        command.creation_flags(CREATE_NO_WINDOW);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(url);
        command
    };
    let spawned = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    match spawned {
        Ok(mut child) => {
            // The helper hands over and exits; this only collects it.
            let _ = thread::Builder::new()
                .name("galea-view-open".into())
                .spawn(move || {
                    let _ = child.wait();
                });
            true
        }
        Err(_) => false,
    }
}

/// Open the signal page in the system's web browser, starting its server
/// when none runs. It starts no session and tells the webview nothing but
/// whether the browser was asked: the address stays on this side.
#[tauri::command]
pub async fn galea_view(
    webview: tauri::Webview,
    galea: tauri::State<'_, GaleaState>,
    view: tauri::State<'_, ViewState>,
    lang: String,
) -> Result<(), String> {
    if webview.label() != MAIN_WEBVIEW {
        return Err(FORBIDDEN.to_string());
    }
    let Some(url) = view.open(galea.hub(), &lang) else {
        return Err(FAILED.to_string());
    };
    // `tauri dev` only: the address on the terminal, to open the page in a
    // browser of one's choosing. A release build compiles it away.
    if cfg!(debug_assertions) {
        eprintln!("[galea view] {url}");
    }
    if open_in_browser(&url) {
        Ok(())
    } else {
        Err(FAILED.to_string())
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::galea::{ASK_BAND, ASK_COMP, ASK_SENSORS, ASK_SOCKETS, SETTING_SIZES};
    use std::io::{BufRead, BufReader};
    use std::net::TcpStream;

    const HOST: &str = "127.0.0.1:4321";
    const TOKEN: &str = "0123456789abcdef0123456789abcdef";

    fn get(url: &str) -> Head<'_> {
        Head {
            method: "GET",
            url,
            host: Some(HOST),
            ..Head::default()
        }
    }

    fn set() -> Head<'static> {
        Head {
            method: "POST",
            url: "/0123456789abcdef0123456789abcdef/set",
            host: Some(HOST),
            origin: Some("http://127.0.0.1:4321"),
            fetch_site: Some("same-origin"),
            content_type: Some("application/octet-stream"),
            length: Some(2),
        }
    }

    fn decide(head: &Head) -> Route {
        route(head, HOST, TOKEN)
    }

    #[test]
    fn the_five_routes_and_nothing_else() {
        let base = format!("/{TOKEN}/");
        assert_eq!(decide(&get(&base)), Route::Page);
        assert_eq!(decide(&get(&format!("{base}?lang=lv"))), Route::Page);
        assert_eq!(decide(&get(&format!("{base}?lang=en"))), Route::Page);
        assert_eq!(decide(&get(&format!("{base}view.js"))), Route::Script);
        assert_eq!(decide(&get(&format!("{base}view.css"))), Route::Style);
        assert_eq!(decide(&get(&format!("{base}stream"))), Route::Stream);
        assert_eq!(decide(&set()), Route::Set);
        for url in [
            format!("{base}?lang=de"),
            format!("{base}?x"),
            format!("{base}view.js?x"),
            format!("{base}stream?x"),
            format!("{base}start"),
            format!("{base}stop"),
            format!("{base}configure"),
            format!("{base}source"),
            format!("{base}ip"),
            format!("{base}../galea.rs"),
            format!("{base}view.js/"),
            format!("{base}/"),
            format!("/{TOKEN}"),
        ] {
            assert_eq!(decide(&get(&url)), Route::Refuse(404), "{url}");
        }
        // A known path with the wrong method.
        let mut post = get(&base);
        post.method = "POST";
        assert_eq!(decide(&post), Route::Refuse(405));
        let mut read = set();
        read.method = "GET";
        assert_eq!(decide(&read), Route::Refuse(405));
        for method in ["PUT", "DELETE", "OPTIONS", "HEAD", "PATCH"] {
            let mut head = set();
            head.method = method;
            assert_eq!(decide(&head), Route::Refuse(405), "{method}");
        }
    }

    #[test]
    fn no_route_without_the_token() {
        for url in [
            "/",
            "",
            "/view.js",
            "/stream",
            "/set",
            "/favicon.ico",
            "/0123456789abcdef0123456789abcdee/",
            "/0123456789abcdef0123456789abcde/",
            "/0123456789abcdef0123456789abcdef0/",
            "/0123456789ABCDEF0123456789ABCDEF/",
            "//0123456789abcdef0123456789abcdef/",
            "0123456789abcdef0123456789abcdef/",
            "/x/0123456789abcdef0123456789abcdef/",
            "/?0123456789abcdef0123456789abcdef/",
        ] {
            assert_eq!(decide(&get(url)), Route::Refuse(404), "{url}");
        }
        assert!(same_bytes("abc", "abc"));
        assert!(!same_bytes("abc", "abd"));
        assert!(!same_bytes("abc", "ab"));
        assert!(!same_bytes("", "a"));
    }

    #[test]
    fn a_request_must_name_this_server_and_come_from_its_own_page() {
        let base = format!("/{TOKEN}/");
        // The Host header: exactly the address the app opened.
        for host in [
            None,
            Some("localhost:4321"),
            Some("127.0.0.1"),
            Some("127.0.0.1:4322"),
            Some("evil.example:4321"),
            Some("127.0.0.1:4321.evil.example"),
            Some(" 127.0.0.1:4321"),
            Some("[::1]:4321"),
        ] {
            let mut head = get(&base);
            head.host = host;
            assert_eq!(decide(&head), Route::Refuse(403), "{host:?}");
        }
        // Where the browser says the request comes from.
        for (site, allowed) in [
            (Some("none"), true),
            (Some("same-origin"), true),
            (Some("same-site"), false),
            (Some("cross-site"), false),
            (Some(""), false),
            (Some("NONE"), false),
        ] {
            let mut head = get(&base);
            head.fetch_site = site;
            let expected = if allowed {
                Route::Page
            } else {
                Route::Refuse(403)
            };
            assert_eq!(decide(&head), expected, "{site:?}");
        }
        // An Origin, when there is one, is the page's own.
        for origin in [
            "http://127.0.0.1:4322",
            "https://127.0.0.1:4321",
            "http://localhost:4321",
            "http://evil.example",
            "null",
            "",
            "http://127.0.0.1:4321/",
        ] {
            let mut head = get(&base);
            head.origin = Some(origin);
            assert_eq!(decide(&head), Route::Refuse(403), "{origin}");
            let mut head = set();
            head.origin = Some(origin);
            assert_eq!(decide(&head), Route::Refuse(403), "{origin}");
        }
    }

    #[test]
    fn a_request_is_the_pages_own_script_and_two_to_eighteen_bytes() {
        assert_eq!(MAX_ASK_BYTES, 18);
        assert_eq!(decide(&set()), Route::Set);
        for length in 2..=MAX_ASK_BYTES {
            let mut head = set();
            head.length = Some(length);
            assert_eq!(decide(&head), Route::Set, "{length}");
        }
        let mut head = set();
        head.origin = None;
        assert_eq!(decide(&head), Route::Refuse(403));
        // What an HTML form can send, and so another page without a preflight.
        for content_type in [
            None,
            Some("text/plain"),
            Some("application/x-www-form-urlencoded"),
            Some("multipart/form-data"),
            Some("application/json"),
            Some("application/octet-stream; charset=utf-8"),
        ] {
            let mut head = set();
            head.content_type = content_type;
            assert_eq!(decide(&head), Route::Refuse(403), "{content_type:?}");
        }
        for length in [
            None,
            Some(0),
            Some(1),
            Some(MAX_ASK_BYTES + 1),
            Some(1 << 20),
        ] {
            let mut head = set();
            head.length = length;
            assert_eq!(decide(&head), Route::Refuse(400), "{length:?}");
        }
    }

    #[test]
    fn the_hub_passes_on_only_the_session_begun_last() {
        let hub = Hub::default();
        let first = hub.begin();
        let (_id, frames) = hub.join().unwrap();
        // Nothing runs yet as far as a page can tell: one IDLE frame.
        assert_eq!(&*frames.try_recv().unwrap(), &[FRAME_IDLE]);
        hub.publish(first, &[FRAME_CONFIG, 1, 0, 0, 0, 0, 0, 0]);
        hub.publish(first, &[FRAME_STATE, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
        hub.publish(first, &[2, 9]);
        assert_eq!(frames.try_iter().count(), 3);
        // A newer session: the old one's last words are dropped.
        let second = hub.begin();
        hub.publish(first, &[2, 1]);
        hub.publish(first, &[FRAME_END, 5]);
        assert!(frames.try_recv().is_err());
        hub.publish(second, &[2, 2]);
        assert_eq!(&*frames.try_recv().unwrap(), &[2, 2]);
        // Its END reaches the page and ends it here.
        hub.publish(second, &[FRAME_END, 0]);
        assert_eq!(&*frames.try_recv().unwrap(), &[FRAME_END, 0]);
        hub.publish(second, &[2, 3]);
        hub.publish(0, &[2, 4]);
        assert!(frames.try_recv().is_err());
    }

    #[test]
    fn a_page_that_opens_mid_session_is_told_the_settings_and_the_state() {
        let hub = Hub::default();
        let session = hub.begin();
        let config = [FRAME_CONFIG, 1, 0, 2, 0, 1, 3, 0];
        let state = [FRAME_STATE, 3, 0, 0, 0, 0, 0, 0, 0, 0];
        // Kept though nobody watches yet.
        hub.publish(session, &config);
        hub.publish(session, &state);
        hub.publish(session, &[2, 9]);
        let (_id, frames) = hub.join().unwrap();
        assert_eq!(&*frames.try_recv().unwrap(), &config);
        assert_eq!(&*frames.try_recv().unwrap(), &state);
        assert!(frames.try_recv().is_err());
        // After the END a new page is told nothing runs.
        hub.publish(session, &[FRAME_END, 0]);
        let (_id, late) = hub.join().unwrap();
        assert_eq!(&*late.try_recv().unwrap(), &[FRAME_IDLE]);
        assert!(late.try_recv().is_err());
    }

    #[test]
    fn watched_follows_the_open_pages_and_a_stalled_page_is_let_go() {
        let hub = Hub::default();
        let session = hub.begin();
        assert!(!hub.watched());
        let (first, _first_frames) = hub.join().unwrap();
        let (second, second_frames) = hub.join().unwrap();
        assert!(hub.watched());
        hub.leave(first);
        assert!(hub.watched());
        // The second page never reads: its queue fills, and it is dropped.
        drop(second_frames);
        hub.publish(session, &[2, 0]);
        assert!(!hub.watched());
        hub.leave(second);
        let (_id, slow) = hub.join().unwrap();
        for _ in 0..=CLIENT_QUEUE {
            hub.publish(session, &[2, 0]);
        }
        assert!(!hub.watched());
        // What was queued is still readable, then the stream ends.
        assert_eq!(slow.try_iter().count(), CLIENT_QUEUE);
        assert!(matches!(
            slow.recv_timeout(Duration::from_millis(10)),
            Err(RecvTimeoutError::Disconnected)
        ));
        // No more than `MAX_CLIENTS` at once.
        let held: Vec<_> = (0..MAX_CLIENTS).map(|_| hub.join().unwrap()).collect();
        assert!(hub.join().is_none());
        drop(held);
    }

    #[test]
    fn a_request_is_a_setting_or_the_sockets_and_only_while_a_session_runs() {
        let hub = Hub::default();
        let start = Instant::now();
        let at = |n: u32| start + SETTING_GAP * n;
        assert_eq!(hub.ask(&[0, 0], at(0)), Asked::NoSession);
        let session = hub.begin();
        // Every setting, every value of it, and nothing past either.
        let mut n = 1;
        for (field, size) in SETTING_SIZES.iter().enumerate() {
            for value in 0..*size {
                assert_eq!(hub.ask(&[field as u8, value], at(n)), Asked::Queued);
                assert_eq!(hub.take_asks(session), vec![vec![field as u8, value]]);
                n += 1;
            }
            assert_eq!(hub.ask(&[field as u8, *size], at(n)), Asked::Unknown);
            assert_eq!(hub.ask(&[field as u8, 255], at(n)), Asked::Unknown);
        }
        assert_eq!(
            hub.ask(&[SETTING_SIZES.len() as u8, 0], at(n)),
            Asked::Unknown
        );
        assert_eq!(hub.ask(&[255, 0], at(n)), Asked::Unknown);
        // The sockets: any mask of the 22 outputs, and no bit past them.
        assert_eq!(
            hub.ask(&[ASK_SOCKETS, 0xff, 0xff, 0x3f], at(n)),
            Asked::Queued
        );
        assert_eq!(
            hub.take_asks(session),
            vec![vec![ASK_SOCKETS, 0xff, 0xff, 0x3f]]
        );
        n += 1;
        // The sensors: any mask of the 21, never X1–X6 or a bit past the gyroscope.
        assert_eq!(
            hub.ask(&[ASK_SENSORS, 0xff, 0xff, 0x03, 0x07], at(n)),
            Asked::Queued
        );
        assert_eq!(
            hub.take_asks(session),
            vec![vec![ASK_SENSORS, 0xff, 0xff, 0x03, 0x07]]
        );
        n += 1;
        // A band: the EMG's 30–100 Hz, or a group's own band again.
        assert_eq!(hub.ask(&[ASK_BAND, 1, 44, 1, 232, 3], at(n)), Asked::Queued);
        n += 1;
        assert_eq!(hub.ask(&[ASK_BAND, 4, 0, 0, 0, 0], at(n)), Asked::Queued);
        assert_eq!(
            hub.take_asks(session),
            vec![
                vec![ASK_BAND, 1, 44, 1, 232, 3],
                vec![ASK_BAND, 4, 0, 0, 0, 0]
            ]
        );
        n += 1;
        // Compensation: F1 less 32 % of EOG V and all of the EEG mean, the
        // longest request (four rows), and F1's rows cleared.
        let comp = [ASK_COMP, 0, 1, 0, 0, 2, 5, 224, 255, 24, 156, 255];
        let longest = [
            ASK_COMP, 0, 1, 0, 0, 4, 4, 10, 0, 5, 246, 255, 18, 200, 0, 24, 56, 255,
        ];
        assert_eq!(longest.len(), MAX_ASK_BYTES);
        assert_eq!(hub.ask(&comp, at(n)), Asked::Queued);
        n += 1;
        assert_eq!(hub.ask(&longest, at(n)), Asked::Queued);
        n += 1;
        assert_eq!(hub.ask(&[ASK_COMP, 0, 1, 0, 0, 0], at(n)), Asked::Queued);
        assert_eq!(
            hub.take_asks(session),
            vec![
                comp.to_vec(),
                longest.to_vec(),
                vec![ASK_COMP, 0, 1, 0, 0, 0]
            ]
        );
        n += 1;
        for wrong in [
            &[ASK_SOCKETS, 0, 0, 0x40][..],
            &[ASK_SOCKETS, 0, 0],
            &[ASK_SOCKETS, 0, 0, 0, 0],
            &[ASK_SENSORS, 0, 0, 0x04, 0],
            &[ASK_SENSORS, 0, 0, 0, 0x08],
            &[ASK_SENSORS, 0, 0, 0],
            &[ASK_SENSORS, 0, 0, 0, 0, 0],
            &[ASK_SENSORS + 1, 0, 0, 0, 0],
            // A sixth group; the pulse above 20 Hz; a band under 1 Hz wide;
            // a request a byte short or long.
            &[ASK_BAND, 5, 0, 0, 0, 0],
            &[ASK_BAND, 4, 0, 0, 201, 0],
            &[ASK_BAND, 0, 10, 0, 19, 0],
            &[ASK_BAND, 0, 10, 0, 144],
            &[ASK_BAND, 0, 10, 0, 144, 1, 0],
            // A compensation for X1, of weight 0, with a row missing, with
            // its sources out of order, or one byte past the longest.
            &[ASK_COMP, 0, 0, 4, 0, 1, 5, 224, 255],
            &[ASK_COMP, 0, 1, 0, 0, 1, 5, 0, 0],
            &[ASK_COMP, 0, 1, 0, 0, 1],
            &[ASK_COMP, 0, 1, 0, 0, 2, 10, 10, 0, 5, 10, 0],
            &[
                ASK_COMP, 0, 1, 0, 0, 4, 4, 10, 0, 5, 246, 255, 18, 200, 0, 24, 56, 255, 0,
            ],
            &[1, 0, 0, 0],
            &[],
            &[4],
        ] {
            assert_eq!(hub.ask(wrong, at(n)), Asked::Unknown, "{wrong:?}");
        }
        // Too fast, then too many.
        assert_eq!(hub.ask(&[4, 1], at(n)), Asked::Queued);
        assert_eq!(hub.ask(&[4, 2], at(n)), Asked::Busy);
        for extra in 1..MAX_SETTINGS as u32 {
            assert_eq!(hub.ask(&[4, 2], at(n + extra)), Asked::Queued);
        }
        assert_eq!(
            hub.ask(&[4, 2], at(n + MAX_SETTINGS as u32)),
            Asked::Busy,
            "a full queue"
        );
        // Another session's thread takes nothing; the END forgets the rest.
        assert!(hub.take_asks(session + 1).is_empty());
        assert_eq!(hub.ask(&[4, 3], at(n + 100)), Asked::Busy);
        hub.publish(session, &[FRAME_END, 0]);
        assert!(hub.take_asks(session).is_empty());
        assert_eq!(hub.ask(&[4, 3], at(n + 200)), Asked::NoSession);
    }

    #[test]
    fn the_page_is_three_files_that_load_nothing_else() {
        // The policy: its own files, its own server.
        for part in [
            "default-src 'none'",
            "script-src 'self'",
            "style-src 'self'",
            "connect-src 'self'",
            "frame-ancestors 'none'",
            "form-action 'none'",
            "base-uri 'none'",
        ] {
            assert!(PAGE_CSP.contains(part), "{part}");
        }
        assert!(!PAGE_CSP.contains("unsafe"));
        assert!(!PAGE_CSP.contains("http"));
        // No inline script or style (the policy would refuse them), no
        // address but relative ones.
        assert!(PAGE_HTML.contains(r#"<script src="view.js" defer></script>"#));
        assert!(PAGE_HTML.contains(r#"<link rel="stylesheet" href="view.css">"#));
        assert_eq!(PAGE_HTML.matches("<script").count(), 1);
        assert!(!PAGE_HTML.contains("<style"));
        assert!(!PAGE_HTML.contains(" style="));
        assert!(!PAGE_HTML.contains(" on"));
        for file in [PAGE_HTML, PAGE_JS, PAGE_CSS] {
            assert!(!file.contains("http://"), "an absolute address");
            assert!(!file.contains("https://"), "an absolute address");
            assert!(!file.contains("//cdn"), "a CDN");
        }
        // The script writes text and numbers, never markup.
        for sink in [
            "innerHTML",
            "outerHTML",
            "insertAdjacentHTML",
            "document.write",
            "eval(",
            "new Function",
            "localStorage",
            "sessionStorage",
            "document.cookie",
        ] {
            assert!(!PAGE_JS.contains(sink), "{sink}");
        }
        // And asks for exactly two things of the server.
        assert_eq!(PAGE_JS.matches("fetch(").count(), 2);
        assert!(PAGE_JS.contains("fetch('stream'"));
        assert!(PAGE_JS.contains("fetch('set'"));
        assert!(!PAGE_JS.contains("XMLHttpRequest"));
        assert!(!PAGE_JS.contains("WebSocket"));
        assert!(!PAGE_JS.contains("EventSource"));
        assert!(!PAGE_JS.contains("sendBeacon"));
    }

    /// One request over a real socket: the status line, the headers (lower
    /// case) and the body.
    fn request(address: &str, text: &str) -> (u16, String, Vec<u8>) {
        let mut socket = TcpStream::connect(address).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        socket.write_all(text.as_bytes()).unwrap();
        let mut reader = BufReader::new(socket);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let code = line.split(' ').nth(1).unwrap().parse().unwrap();
        let mut headers = String::new();
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" || line.is_empty() {
                break;
            }
            headers.push_str(&line.to_ascii_lowercase());
        }
        let length = headers
            .lines()
            .find_map(|line| line.strip_prefix("content-length: "))
            .map_or(0, |n| n.trim().parse().unwrap());
        let mut body = vec![0; length];
        reader.read_exact(&mut body).unwrap();
        (code, headers, body)
    }

    /// `http://127.0.0.1:<port>/<token>/?lang=en` in its two parts.
    fn parts(url: &str) -> (String, String) {
        let rest = url.strip_prefix("http://").unwrap();
        let (host, path) = rest.split_once('/').unwrap();
        let token = path.split('/').next().unwrap();
        (host.to_string(), token.to_string())
    }

    #[test]
    fn the_server_answers_on_loopback_with_a_new_address_each_start() {
        let hub = Arc::new(Hub::default());
        let view = ViewState::default();
        let url = view.open(Arc::clone(&hub), "lv").unwrap();
        assert!(url.ends_with("/?lang=lv"));
        let (host, token) = parts(&url);
        assert!(host.starts_with("127.0.0.1:"));
        assert_eq!(token.len(), 32);
        assert!(token
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        // A second press reuses the running server; any other word is "en".
        let again = view.open(Arc::clone(&hub), "de").unwrap();
        assert_eq!(parts(&again), (host.clone(), token.clone()));
        assert!(again.ends_with("/?lang=en"));

        let get = |path: &str, host_header: &str| {
            request(
                &host,
                &format!("GET {path} HTTP/1.1\r\nHost: {host_header}\r\nConnection: close\r\n\r\n"),
            )
        };
        let (code, headers, body) = get(&format!("/{token}/?lang=lv"), &host);
        assert_eq!(code, 200);
        assert_eq!(body, PAGE_HTML.as_bytes());
        assert!(headers.contains("content-type: text/html; charset=utf-8"));
        assert!(headers.contains("cache-control: no-store"));
        assert!(headers.contains("x-content-type-options: nosniff"));
        assert!(headers.contains("referrer-policy: no-referrer"));
        assert!(headers.contains("content-security-policy: default-src 'none'"));
        assert!(!headers.contains("access-control-"));
        let (code, headers, body) = get(&format!("/{token}/view.js"), &host);
        assert_eq!((code, body.as_slice()), (200, PAGE_JS.as_bytes()));
        assert!(headers.contains("content-type: text/javascript"));
        let (code, _, body) = get(&format!("/{token}/view.css"), &host);
        assert_eq!((code, body.as_slice()), (200, PAGE_CSS.as_bytes()));
        // No token, a wrong Host, another site: refused with nothing in it.
        for (path, host_header, expected) in [
            ("/", host.as_str(), 404),
            ("/view.js", host.as_str(), 404),
            (&format!("/{token}/nothing") as &str, host.as_str(), 404),
            (&format!("/{token}/") as &str, "localhost", 403),
            (&format!("/{token}/") as &str, "evil.example", 403),
        ] {
            let (code, headers, body) = get(path, host_header);
            assert_eq!(code, expected, "{path} {host_header}");
            assert!(body.is_empty());
            assert!(!headers.contains("access-control-"));
        }
        let (code, _, _) = request(
            &host,
            &format!(
                "GET /{token}/ HTTP/1.1\r\nHost: {host}\r\nSec-Fetch-Site: cross-site\r\nConnection: close\r\n\r\n"
            ),
        );
        assert_eq!(code, 403);

        // A setting: refused while nothing runs, queued while a session does.
        let post = |body: &[u8], origin: &str| {
            let mut text = format!(
                "POST /{token}/set HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .into_bytes();
            text.extend_from_slice(body);
            request(&host, &String::from_utf8(text).unwrap()).0
        };
        let own = format!("http://{host}");
        assert_eq!(post(&[4, 1], &own), 409);
        let session = hub.begin();
        assert_eq!(post(&[4, 1], "http://evil.example"), 403);
        assert_eq!(post(&[4], &own), 400);
        assert_eq!(post(&[6, 0], &own), 400);
        assert_eq!(post(&[4, 4], &own), 400);
        assert_eq!(post(&[4, 1], &own), 204);
        assert_eq!(hub.take_asks(session), vec![vec![4, 1]]);
        // The sockets: four bytes, a mask of the outputs and nothing past it.
        assert_eq!(post(&[ASK_SOCKETS, 0, 0, 0x40], &own), 400);
        assert_eq!(post(&[ASK_SOCKETS, 4, 0, 0, 0], &own), 400);
        thread::sleep(SETTING_GAP);
        assert_eq!(post(&[ASK_SOCKETS, 4, 0, 0], &own), 204);
        assert_eq!(hub.take_asks(session), vec![vec![ASK_SOCKETS, 4, 0, 0]]);
        // The sensors: five bytes, and never one that feeds no output.
        assert_eq!(post(&[ASK_SENSORS, 0, 0, 0x04, 0], &own), 400);
        assert_eq!(post(&[ASK_SENSORS, 0, 1, 0, 0, 0], &own), 400);
        thread::sleep(SETTING_GAP);
        assert_eq!(post(&[ASK_SENSORS, 0, 1, 0, 0], &own), 204);
        assert_eq!(hub.take_asks(session), vec![vec![ASK_SENSORS, 0, 1, 0, 0]]);
        // A band: six bytes, inside the group's range (EDA: 30 Hz is past
        // its top of 20, 10 Hz is not).
        assert_eq!(post(&[ASK_BAND, 3, 0, 0, 44, 1], &own), 400);
        assert_eq!(post(&[ASK_BAND, 3, 0, 0, 100, 0, 0], &own), 400);
        thread::sleep(SETTING_GAP);
        assert_eq!(post(&[ASK_BAND, 3, 0, 0, 100, 0], &own), 204);
        assert_eq!(
            hub.take_asks(session),
            vec![vec![ASK_BAND, 3, 0, 0, 100, 0]]
        );

        // The server is stopped: the next start has another address.
        view.stop();
        thread::sleep(SERVER_POLL * 3);
        let fresh = view.open(Arc::clone(&hub), "en").unwrap();
        let (fresh_host, fresh_token) = parts(&fresh);
        assert_ne!(fresh_token, token);
        assert!(TcpStream::connect(&fresh_host).is_ok());
        view.stop();
    }

    #[test]
    fn a_stream_is_the_frames_in_chunks_and_ends_when_the_server_stops() {
        let hub = Arc::new(Hub::default());
        let view = ViewState::default();
        let url = view.open(Arc::clone(&hub), "en").unwrap();
        let (host, token) = parts(&url);
        let session = hub.begin();
        hub.publish(session, &[FRAME_CONFIG, 1, 0, 0, 0, 0, 0, 0]);
        let mut socket = TcpStream::connect(&host).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        socket
            .write_all(format!("GET /{token}/stream HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes())
            .unwrap();
        let mut reader = BufReader::new(socket);
        let mut head = String::new();
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" {
                break;
            }
            head.push_str(&line.to_ascii_lowercase());
        }
        assert!(head.starts_with("http/1.1 200 ok"));
        assert!(head.contains("transfer-encoding: chunked"));
        assert!(head.contains("content-type: application/octet-stream"));
        assert!(head.contains("cache-control: no-store"));
        assert!(!head.contains("access-control-"));
        let chunk = |reader: &mut BufReader<TcpStream>| {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let length = usize::from_str_radix(line.trim(), 16).unwrap();
            let mut bytes = vec![0; length + 2];
            reader.read_exact(&mut bytes).unwrap();
            bytes.truncate(length);
            bytes
        };
        // The hello: the running session's settings.
        assert_eq!(chunk(&mut reader), [FRAME_CONFIG, 1, 0, 0, 0, 0, 0, 0]);
        // The page is counted as watching once its stream is up.
        let deadline = Instant::now() + Duration::from_secs(2);
        while !hub.watched() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        assert!(hub.watched());
        hub.publish(session, &[2, 7, 7]);
        assert_eq!(chunk(&mut reader), [2, 7, 7]);
        // Nothing to say for a second: the heartbeat.
        assert_eq!(chunk(&mut reader), [FRAME_IDLE]);
        // The server stops: the stream ends with the last chunk, and the
        // page no longer counts.
        view.stop();
        loop {
            let bytes = chunk(&mut reader);
            if bytes.is_empty() {
                break;
            }
            assert_eq!(bytes, [FRAME_IDLE]);
        }
        let deadline = Instant::now() + Duration::from_secs(2);
        while hub.watched() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        assert!(!hub.watched());
    }

    #[test]
    fn a_token_is_128_bits_of_hex_and_never_the_same_twice() {
        let tokens: Vec<String> = (0..64).map(|_| random_token()).collect();
        for token in &tokens {
            assert_eq!(token.len(), 32);
            assert!(token.bytes().all(|b| b.is_ascii_hexdigit()));
        }
        let mut unique = tokens.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), tokens.len());
    }
}
