//! Galea bridge: the desktop app's link to an OpenBCI Galea headset on the
//! LOCAL network, for the editor's Galea node. Rust holds the UDP socket,
//! parses the stream, runs the signal processing and hands the webview 22
//! numbers about sixty times a second. A "simulated" source feeds synthetic
//! packets through the same parser and pipeline, so the node works with no
//! headset.
//!
//! **The signal processing was verified against the simulated source and a
//! fake device on loopback only: no output value was ever checked on real
//! hardware.** One run on a real headset (the owner's, 2026-12-11) showed
//! the connection sequence working — `d` and `~6` each acknowledged with
//! `A`, three 8-byte answers to the clock handshake, whole 114-byte packets
//! after `b`, a one-byte answer to `s` — and that this headset, being its own
//! Wi-Fi network, does not answer the search (asked four ways while idle),
//! so its address has to be typed. Every other device-side fact below is
//! read from BrainFlow's source, not measured.
//!
//! Protocol facts (commands, packet layout, scale factors) follow BrainFlow's
//! Galea board, src/board_controller/openbci/galea.cpp at commit
//! c2f37279248e588b6acfe093e64fbeca1990019e, © BrainFlow authors (Andrey
//! Parfenov and contributors), MIT License,
//! https://github.com/brainflow-dev/brainflow. No BrainFlow code is copied
//! verbatim: this file is an independent implementation of the same wire
//! format (the default gains come from its `GaleaGainTracker`, the channel
//! roles from its board table, the bit casts from its `custom_cast.h`).
//!
//! ## The boundary
//!
//! - **Caller**: every command refuses unless `webview.label()` is `main`
//!   (capabilities do not scope app commands; see llm.rs).
//! - **Start**: only `galea_start` opens anything, and the webview calls it
//!   from one real click on the node's arm light. `galea_configure` changes a
//!   RUNNING session and never starts one.
//! - **Target**: `parse_device_ip`, a strict hand-written dotted-quad parser
//!   that accepts PRIVATE IPv4 only (10/8, 172.16/12, 192.168/16, 169.254/16);
//!   the port is fixed at `DEVICE_PORT`. Loopback is reachable only from this
//!   file's tests. `src-tauri/tests/galea-addrs.json` holds the cases shared
//!   with the frontend's mirror. An address found by discovery passes the
//!   same parser and must equal the address its reply came from.
//! - **Out**: only RAW channel frames, each a tag byte plus fixed-width
//!   numbers. Nothing the device sends is ever turned into text for the
//!   webview: a `String` on a channel becomes the `Json` variant, which Tauri
//!   pastes unquoted into an `eval` (llm.rs says more).
//! - **The signal page** (galea_view.rs; the owner's amendment of
//!   2026-12-12 to "the main webview only"): a page in the web browser,
//!   served on 127.0.0.1 at an address made anew at every start. It is handed
//!   the same frames plus the page-only ones below through `Hub`, and may ask
//!   for one of six filter settings to change (`SETTING_SIZES`) or, since the
//!   owner's "C yes" of 2026-12-13, for the node's unwired sockets to be
//!   shown or hidden, for the sensors its outputs are made from and for a
//!   group's frequency band (`valid_ask`). It can start nothing, stop nothing, remove
//!   no wire and name no source or address: its request reaches the webview
//!   as a SETTING frame on a RUNNING session's channel, and the webview edits
//!   the Galea node as its own menu would.
//! - **Simulated** opens no socket at all.
//!
//! ## Frames (`galea_start`'s channel; mirrored by the frontend's session)
//!
//! - `[FRAME_STATE, state, pps: f32 LE, battery: f32 LE]` (10 bytes) on every
//!   state change and about once a second. `pps` is packets per second over
//!   the last second; `battery` is 0–100, or -1 when unknown.
//! - `[FRAME_VALUES, 22 × f32 LE]` (89 bytes) in `OUTPUTS` order, about 60 Hz
//!   while streaming. Always finite; 0..=1 in the `unit` range.
//! - `[FRAME_END, reason]`: exactly one per session, always last. A session
//!   that streamed sends one all-zero VALUES frame before it, and before a
//!   fall into `STATE_SILENT`.
//! - `[FRAME_SETTING, request…]`: the signal page asked for something, its
//!   request as `valid_ask` takes it (2 to `MAX_ASK_BYTES` bytes): a setting
//!   `[field, value]` — `field` an index into `SETTING_SIZES`, `value` the
//!   place of a choice in its vocabulary — `[ASK_SOCKETS, mask: 3 bytes
//!   LE]`, the outputs to show, `[ASK_SENSORS, mask: 4 bytes LE]`, the
//!   sensors to leave out, `[ASK_BAND, group, low: u16 LE, high: u16 LE]`,
//!   a group's band in tenths of a hertz (`0, 0`: its own), or `[ASK_COMP,
//!   channels: u32 LE, n, n × (source, percent: i16 LE)]`, the compensation
//!   rows of every channel in the mask. Only while a session streams or is
//!   silent.
//!
//! Every frame is under 1 KiB, so the webview receives them in order (larger
//! channel messages are fetched asynchronously).
//!
//! ## Frames for the signal page only (never on the channel)
//!
//! STATE, VALUES and END above go to the page too. Built only while a page
//! is watching (`Hub::watched`; opening one starts nothing):
//!
//! - `[FRAME_SIGNALS, 27 × (low: f32 LE, high: f32 LE)]` (217 bytes) and
//!   `[FRAME_RAW, 24 × (low: f32 LE, high: f32 LE)]` (193 bytes) behind each
//!   VALUES frame: each trace's range since the frame before, in the order
//!   of `TRACE_COUNT`'s comment — SIGNALS as its group's filter left it, RAW
//!   as the packet carried it, less its electrode offset.
//! - `[FRAME_BEFORE, 24 × (low: f32 LE, high: f32 LE)]` (193 bytes) behind
//!   those while any channel has compensation: each compensated channel's
//!   Filtered trace as it would be without it (`Shadow`), 0, 0 for the rest.
//! - `[FRAME_QUALITY, 24 × 5 × f32 LE]` (481 bytes) behind a STATE frame
//!   about once a second: per EXG channel its status (`QUALITY_*`), offset,
//!   raw spread and filtered spread in µV, and the mains share (-1 when the
//!   mains choice is off). See `Monitor`.
//! - `[FRAME_CONFIG, source, eeg filter, eeg region, emg mode, mains,
//!   smoothing, range, shown: u32 LE, wired: u32 LE, sensors off: u32 LE,
//!   5 × (low: u16 LE, high: u16 LE), 24 × 4 × (source, percent: i16 LE)]`
//!   (328 bytes: an index into each vocabulary, then the outputs the node
//!   shows, the ones that carry a wire and the sensors left out, as masks,
//!   then each of `BAND_GROUPS`' band in tenths of a hertz, `0, 0` for its
//!   own, then each EXG channel's four compensation slots, the filled ones
//!   first, an empty one `255, 0`) when a session starts and whenever its
//!   settings change.
//! - `[FRAME_IDLE]`: the page server's own heartbeat (galea_view.rs).
//!
//! ## One session
//!
//! A start REPLACES whatever runs (the old one sends `s`, then its own END
//! with `END_REPLACED`). Stop and configure name the session they mean, so a
//! late message about an old session cannot touch its successor; a stop that
//! arrives before its own start is remembered for `EARLY_STOP_TTL`. A page
//! load in the main window, the main window closing and the app exiting all
//! stop the session. A session whose page went has no id any more: the new
//! page numbers its sessions from 1 again, and must not be able to name it.
//! A start that arrives within `RELOAD_GUARD` of a page load came from the
//! page that just went, and is answered with END alone.
//!
//! ## Device sequence (BrainFlow's, in its order)
//!
//! `d` (defaults) → ack, `~6` (250 Hz) → ack, `F4444444` three times (its
//! clock handshake: an answer is waited for but not required, since nothing
//! here uses device time), `b` (start). An ack is the first datagram whose
//! length is not a multiple of 114: `A` accepts, `I` refuses, anything else
//! is taken as accepted. `s` stops, and is said again (three times at most)
//! while data still arrives: one lost datagram must not leave the headset
//! streaming. One departure from BrainFlow, on a path where it gives up: a
//! headset found already streaming (25 packet datagrams before any ack) is
//! stopped the same way and asked again.
//!
//! Discovery is SSDP: an M-SEARCH for `urn:schemas-upnp-org:device:Basic:1`
//! to 239.255.255.250:1900 (and, on Windows, to BrainFlow's 192.168.137.255,
//! the Mobile Hotspot broadcast), sent twice. Other devices answer that
//! search target too, so a reply is only a candidate, and the first candidate
//! that answers `d` with `A` on port 2390 is the headset. `std` cannot choose
//! the interface a multicast datagram leaves by, so on a machine with several
//! networks the search may miss; the typed address is the way round.
//!
//! The socket is non-blocking and polled; every wait is an `Instant`
//! deadline that also watches the stop flag. Nothing relies on `SO_RCVTIMEO`.
//!
//! ## Signal processing
//!
//! Causal and stateful per channel (`Pipeline`, no I/O): mains notch, band
//! filters (hand-written biquads, no FFT), RLS blink removal on F1/F2 (which
//! stops learning during an artefact), band power as the smoothed mean
//! square of five band-passed copies, a 150 ms RMS envelope for EMG, a peak
//! detector for the pulse, a running 5th–95th percentile normaliser, and a
//! 1€ filter last. The comments at each stage give its constants. Three things are ASSUMED, unverifiable without a
//! headset: EXG channel 4 is the horizontal EOG and 5 the vertical; the
//! sample counter wraps at 256 (so the every-fifth-packet auxiliary data
//! doubles up once per wrap, and the second of such a pair is skipped); and
//! raw PPG counts need no absolute floor to tell a pulse from noise.

use std::f64::consts::{FRAC_1_SQRT_2, PI};
use std::io::ErrorKind;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::ipc::{Channel, InvokeResponseBody};

use crate::galea_view::Hub;

/// One line on the terminal of a DEBUG build (`tauri dev`): the step a
/// session is at and how that step ended. Without a headset at hand it is the
/// only way to learn WHICH step a real one stops at. The app's own words and
/// plain numbers (a count, a length, one byte as hex) — never text the device
/// sent, and never an address. A release build compiles it away, and so does
/// the test build, whose fake devices would fill the output. Each line leads
/// with the seconds since the run's first line, so the time between two
/// attempts can be read.
macro_rules! trace {
    ($($arg:tt)*) => {
        if cfg!(all(debug_assertions, not(test))) {
            eprintln!("[galea {:7.1}s] {}", trace_clock(), format_args!($($arg)*));
        }
    };
}

/// Seconds since this run's first trace line.
fn trace_clock() -> f64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64()
}
use tauri::webview::PageLoadEvent;
use tauri::Manager;

// ---------------------------------------------------------------------------
// The contract with the frontend (its contract test pins these by text)
// ---------------------------------------------------------------------------

/// The only webview these commands answer.
pub(crate) const MAIN_WEBVIEW: &str = "main";
/// The refusal for any other caller.
pub(crate) const FORBIDDEN: &str = "E_FORBIDDEN";
/// The session thread could not be created (the one other rejection).
pub(crate) const FAILED: &str = "E_FAILED";

/// The headset's UDP port. Fixed: no caller can name another.
const DEVICE_PORT: u16 = 2390;
/// One sample on the wire.
const PACKET_BYTES: usize = 114;
/// The most samples one datagram may carry.
const MAX_PACKETS_PER_DATAGRAM: usize = 25;

pub(crate) const FRAME_STATE: u8 = 1;
const FRAME_VALUES: u8 = 2;
pub(crate) const FRAME_END: u8 = 3;
const FRAME_SIGNALS: u8 = 4;
const FRAME_QUALITY: u8 = 5;
const FRAME_RAW: u8 = 6;
pub(crate) const FRAME_CONFIG: u8 = 7;
pub(crate) const FRAME_IDLE: u8 = 8;
const FRAME_SETTING: u8 = 9;
const FRAME_BEFORE: u8 = 10;

const STATE_SEARCHING: u8 = 1;
const STATE_CONNECTING: u8 = 2;
const STATE_STREAMING: u8 = 3;
const STATE_SILENT: u8 = 4;

const END_STOPPED: u8 = 0;
const END_BAD_ADDRESS: u8 = 1;
const END_NOT_FOUND: u8 = 2;
const END_NOT_READY: u8 = 3;
const END_SOCKET: u8 = 4;
const END_REPLACED: u8 = 5;

/// The values of a VALUES frame, in order.
#[rustfmt::skip]
const OUTPUTS: [&str; 22] = ["delta", "theta", "alpha", "beta", "gamma", "engagement", "emg", "emg1", "emg2", "emg3", "emg4", "emg5", "emg6", "blink", "eog_h", "eog_v", "eda_level", "eda_response", "hr", "beat", "beat_phase", "motion"];

// Every vocabulary's FIRST entry is its default; an unknown string decodes to
// it, never to an error.
const SOURCES: [&str; 2] = ["galea", "simulated"];
const EEG_FILTERS: [&str; 2] = ["band-blink", "band"];
const EEG_REGIONS: [&str; 5] = ["all", "frontal", "central", "parietal", "occipital"];
const EMG_MODES: [&str; 2] = ["envelope", "onoff"];
const MAINS: [&str; 3] = ["50", "60", "off"];
const SMOOTHINGS: [&str; 4] = ["off", "light", "medium", "heavy"];
const RANGES: [&str; 2] = ["unit", "raw"];

/// The settings the signal page may ask to change, in the order of a CONFIG
/// frame's bytes after the source, each with the size of its vocabulary: EEG
/// filter, EEG region, EMG mode, mains, smoothing, range. A SETTING frame
/// names one by its index here. The source and the address are not among
/// them, and never will be.
#[rustfmt::skip]
pub(crate) const SETTING_SIZES: [u8; 6] = [EEG_FILTERS.len() as u8, EEG_REGIONS.len() as u8, EMG_MODES.len() as u8, MAINS.len() as u8, SMOOTHINGS.len() as u8, RANGES.len() as u8];

/// The first byte of a page request that is not one of the six settings
/// (whose first byte is the setting's place, below 6): show exactly the
/// output sockets whose bits are set (bit i is `OUTPUTS[i]`), three bytes
/// little-end first. The webview keeps a wired socket shown whatever it says.
pub(crate) const ASK_SOCKETS: u8 = 16;
/// The first byte of a page request for the sensors the outputs are made
/// from: leave out exactly the sensors whose bits are set (bit i is trace i,
/// `TRACE_COUNT`'s order), four bytes little-end first. A document setting,
/// saved with the shader (owner, 2026-12-13, "B shader").
pub(crate) const ASK_SENSORS: u8 = 17;
/// The first byte of a page request for one group's frequency band: the
/// group's place in `BAND_GROUPS`, then the band's lower and its upper edge
/// in tenths of a hertz, two bytes each, little-end first. `0, 0` is the
/// group's own band again. A document setting, saved with the shader (owner,
/// 2026-12-13, "C yes").
pub(crate) const ASK_BAND: u8 = 18;
/// The first byte of a page request for compensation (owner, 2026-12-13, "C
/// yes"): the channels it is for (a mask over the EXG channels, four bytes
/// little-end first, only `COMP_TARGET_MASK`'s), then how many rows follow (at
/// most `COMP_MAX_ROWS`), then each row: its source's place in the compensation
/// sources (`COMP_SOURCE_COUNT`: the 24 EXG channels, then `COMP_AVG`) and its
/// weight in whole percent, two bytes little-end first, signed, never 0. The
/// rows' sources come in rising order, so none twice. Every channel in the mask
/// gets exactly those rows, but a row whose source is that channel itself; no
/// rows clears them. A document setting, saved with the shader.
pub(crate) const ASK_COMP: u8 = 19;
/// The longest request the page may make, in bytes: a compensation of
/// `COMP_MAX_ROWS` rows.
pub(crate) const MAX_ASK_BYTES: usize = 6 + 3 * COMP_MAX_ROWS;

/// Compensation: x'[k] = x[k] + Σ (percent / 100) · x[source], every sample,
/// before any filter, always from the packet's own values — so the order of
/// rows does not matter, a source that is compensated itself mixes in as the
/// packet carried it, and nothing can loop. The channels it may change: the 18
/// EXG channels an output is made from (X1–X6 feed none).
pub(crate) const COMP_TARGET_MASK: u32 = SENSOR_MASK & ((1 << EXG_COUNT) - 1);
/// The rows one channel may have.
pub(crate) const COMP_MAX_ROWS: usize = 4;
/// The largest weight, in percent either way.
pub(crate) const COMP_MAX_PERCENT: i16 = 200;
/// The sources: the 24 EXG channels as the packet carries them (X1–X6 too: an
/// extra electrode may be a reference), then the mean of the EEG channels the
/// outputs are made from.
pub(crate) const COMP_AVG: u8 = EXG_COUNT as u8;
pub(crate) const COMP_SOURCE_COUNT: u8 = COMP_AVG + 1;

/// The groups whose band the page may set, in the order a band request and
/// the CONFIG frame name them. Head motion has no filter, and X1–X6 feed no
/// output, so a band for them would be saved with a shader and change nothing.
#[rustfmt::skip]
pub(crate) const BAND_GROUPS: [&str; 5] = ["eeg", "emg", "eog", "eda", "pulse"];
const BAND_EEG: usize = 0;
const BAND_EMG: usize = 1;
const BAND_EOG: usize = 2;
const BAND_EDA: usize = 3;
const BAND_PULSE: usize = 4;
/// Each group's own band, in tenths of a hertz; a lower edge of 0 is no
/// high-pass. What the stream ran before bands could be chosen, exactly.
pub(crate) const BAND_PRESETS: [[u16; 2]; BAND_GROUPS.len()] =
    [[10, 400], [200, 1200], [0, 100], [0, 30], [5, 40]];
/// The highest upper edge of each group, in tenths: a little below half the
/// rate its samples come at (250 a second; EDA and the pulse 50).
pub(crate) const BAND_TOPS: [u16; BAND_GROUPS.len()] = [1200, 1200, 1200, 200, 200];
/// A band is at least this wide, in tenths.
pub(crate) const BAND_MIN_WIDTH: u16 = 10;
// Every top is below half the rate its group's samples come at (in tenths
// of a hertz, five times the rate).
const _: () = assert!(
    BAND_TOPS[BAND_EEG] < (FS * 5.0) as u16
        && BAND_TOPS[BAND_EMG] < (FS * 5.0) as u16
        && BAND_TOPS[BAND_EOG] < (FS * 5.0) as u16
        && BAND_TOPS[BAND_EDA] < (AUX_FS * 5.0) as u16
        && BAND_TOPS[BAND_PULSE] < (AUX_FS * 5.0) as u16
);

/// Whether `[low, high]` (tenths of a hertz) is a band group `group` may run
/// under: inside its range and at least 1 Hz wide. `0, 0` (the group's own
/// band) is a valid REQUEST, checked by `valid_ask`, never a band.
fn valid_band(group: usize, [low, high]: [u16; 2]) -> bool {
    BAND_TOPS.get(group).is_some_and(|top| high <= *top)
        && low
            .checked_add(BAND_MIN_WIDTH)
            .is_some_and(|least| least <= high)
}

const OUTPUT_COUNT: usize = OUTPUTS.len();
/// Every output's bit.
const OUTPUT_MASK: u32 = (1 << OUTPUT_COUNT) - 1;
/// Every sensor an output is made from: every trace but X1–X6, which feed
/// none and so cannot be left out either.
const SENSOR_MASK: u32 = ((1 << TRACE_COUNT) - 1) & !(0x3f << EXTRA_FIRST_CHANNEL);

/// Whether `ask` is a request the signal page may make: whole, and naming
/// only places that exist. Its one reader is `Hub::ask`; the webview reads
/// the same bytes again (`decodeGaleaAsk`), and both are run over
/// `src-tauri/tests/galea-asks.json`.
pub(crate) fn valid_ask(ask: &[u8]) -> bool {
    match *ask {
        [field, value] => SETTING_SIZES
            .get(usize::from(field))
            .is_some_and(|size| value < *size),
        [ASK_SOCKETS, a, b, c] => u32::from_le_bytes([a, b, c, 0]) <= OUTPUT_MASK,
        [ASK_SENSORS, a, b, c, d] => u32::from_le_bytes([a, b, c, d]) & !SENSOR_MASK == 0,
        [ASK_BAND, group, a, b, c, d] => {
            let band = [u16::from_le_bytes([a, b]), u16::from_le_bytes([c, d])];
            let group = usize::from(group);
            group < BAND_GROUPS.len() && (band == [0, 0] || valid_band(group, band))
        }
        [ASK_COMP, a, b, c, d, n, ref rows @ ..] => {
            let targets = u32::from_le_bytes([a, b, c, d]);
            targets != 0
                && targets & !COMP_TARGET_MASK == 0
                && usize::from(n) <= COMP_MAX_ROWS
                && rows.len() == 3 * usize::from(n)
                && valid_comp_rows(rows)
        }
        _ => false,
    }
}

/// A compensation request's rows (three bytes each: source, weight as an
/// i16 little-end first): every source in range and above the one before it,
/// every weight a whole percent, not 0, at most `COMP_MAX_PERCENT` either way.
fn valid_comp_rows(rows: &[u8]) -> bool {
    let mut last: Option<u8> = None;
    rows.chunks_exact(3).all(|row| {
        let source = row[0];
        let percent = i16::from_le_bytes([row[1], row[2]]);
        let rising = last.map_or(true, |before| source > before);
        last = Some(source);
        rising && source < COMP_SOURCE_COUNT && valid_percent(percent)
    })
}

fn valid_percent(percent: i16) -> bool {
    percent != 0 && (-COMP_MAX_PERCENT..=COMP_MAX_PERCENT).contains(&percent)
}
const VALUES_FRAME_BYTES: usize = 1 + OUTPUT_COUNT * 4;

/// The EXG channels of one packet.
const EXG_COUNT: usize = 24;
/// The traces of a SIGNALS frame, in order: the 24 EXG channels as the packet
/// carries them, then the pulse wave, the skin conductance and the head's
/// rotation rate.
const TRACE_COUNT: usize = 27;
const TRACE_PPG: usize = 24;
const TRACE_EDA: usize = 25;
const TRACE_GYRO: usize = 26;
const SIGNALS_FRAME_BYTES: usize = 1 + TRACE_COUNT * 2 * 4;
const RAW_FRAME_BYTES: usize = 1 + EXG_COUNT * 2 * 4;
const CONFIG_FRAME_BYTES: usize =
    2 + SETTING_SIZES.len() + 3 * 4 + BAND_GROUPS.len() * 4 + EXG_COUNT * COMP_MAX_ROWS * 3;
/// A BEFORE frame: per EXG channel the low and the high of its Filtered trace
/// WITHOUT its compensation (0, 0 for a channel with none).
const BEFORE_FRAME_BYTES: usize = 1 + EXG_COUNT * 2 * 4;
/// The numbers a QUALITY frame holds per EXG channel: status, offset, raw
/// spread, filtered spread, mains share.
const QUALITY_FIELDS: usize = 5;
const QUALITY_FRAME_BYTES: usize = 1 + EXG_COUNT * QUALITY_FIELDS * 4;
// The page reads its stream frame by frame, each by its tag's fixed size.
const _: () = assert!(SIGNALS_FRAME_BYTES < 1024 && QUALITY_FRAME_BYTES < 1024);

/// A channel's status in a QUALITY frame (sent as a number, like the rest).
const QUALITY_OK: u8 = 0;
const QUALITY_MAINS: u8 = 1;
const QUALITY_NOISY: u8 = 2;
const QUALITY_FLAT: u8 = 3;
const QUALITY_RAILED: u8 = 4;

// Indices into `OUTPUTS` (a test holds them to the names).
const OUT_BAND0: usize = 0;
const OUT_ENGAGEMENT: usize = 5;
const OUT_EMG: usize = 6;
const OUT_EMG1: usize = 7;
const OUT_BLINK: usize = 13;
const OUT_EOG_H: usize = 14;
const OUT_EOG_V: usize = 15;
const OUT_EDA_LEVEL: usize = 16;
const OUT_EDA_RESPONSE: usize = 17;
const OUT_HR: usize = 18;
const OUT_BEAT: usize = 19;
const OUT_BEAT_PHASE: usize = 20;
const OUT_MOTION: usize = 21;

fn index_of(vocabulary: &[&str], text: &str) -> usize {
    vocabulary.iter().position(|v| *v == text).unwrap_or(0)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Source {
    Galea,
    Simulated,
}

impl Source {
    fn decode(text: &str) -> Self {
        match index_of(&SOURCES, text) {
            1 => Source::Simulated,
            _ => Source::Galea,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EegFilter {
    BandBlink,
    Band,
}

impl EegFilter {
    fn decode(text: &str) -> Self {
        match index_of(&EEG_FILTERS, text) {
            1 => EegFilter::Band,
            _ => EegFilter::BandBlink,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EegRegion {
    All,
    Frontal,
    Central,
    Parietal,
    Occipital,
}

impl EegRegion {
    fn decode(text: &str) -> Self {
        match index_of(&EEG_REGIONS, text) {
            1 => EegRegion::Frontal,
            2 => EegRegion::Central,
            3 => EegRegion::Parietal,
            4 => EegRegion::Occipital,
            _ => EegRegion::All,
        }
    }

    /// The region's channels, as indices into the ten named sites
    /// (F1 F2 C3 C4 P3 P4 O1 O2 Cz Pz).
    fn channels(self) -> &'static [usize] {
        match self {
            EegRegion::All => &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
            EegRegion::Frontal => &[0, 1],
            EegRegion::Central => &[2, 3, 8],
            EegRegion::Parietal => &[4, 5, 9],
            EegRegion::Occipital => &[6, 7],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EmgMode {
    Envelope,
    OnOff,
}

impl EmgMode {
    fn decode(text: &str) -> Self {
        match index_of(&EMG_MODES, text) {
            1 => EmgMode::OnOff,
            _ => EmgMode::Envelope,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mains {
    Hz50,
    Hz60,
    Off,
}

impl Mains {
    fn decode(text: &str) -> Self {
        match index_of(&MAINS, text) {
            1 => Mains::Hz60,
            2 => Mains::Off,
            _ => Mains::Hz50,
        }
    }

    fn hz(self) -> Option<f64> {
        match self {
            Mains::Hz50 => Some(50.0),
            Mains::Hz60 => Some(60.0),
            Mains::Off => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Smoothing {
    Off,
    Light,
    Medium,
    Heavy,
}

impl Smoothing {
    fn decode(text: &str) -> Self {
        match index_of(&SMOOTHINGS, text) {
            1 => Smoothing::Light,
            2 => Smoothing::Medium,
            3 => Smoothing::Heavy,
            _ => Smoothing::Off,
        }
    }

    /// The 1€ filter's (minimum cutoff in Hz, beta), or none for a bypass.
    /// Tuned for the 0–1 range; in raw units the speed term follows the unit.
    fn preset(self) -> Option<(f64, f64)> {
        match self {
            Smoothing::Off => None,
            Smoothing::Light => Some((5.0, 0.8)),
            Smoothing::Medium => Some((2.0, 0.4)),
            Smoothing::Heavy => Some((0.7, 0.15)),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Range {
    Unit,
    Raw,
}

impl Range {
    fn decode(text: &str) -> Self {
        match index_of(&RANGES, text) {
            1 => Range::Raw,
            _ => Range::Unit,
        }
    }
}

/// The settings as the webview sends them: one vocabulary string each, two
/// output masks the signal page shows, and the sensors left out.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigArgs {
    #[serde(default)]
    eeg_filter: String,
    #[serde(default)]
    eeg_region: String,
    #[serde(default)]
    emg_mode: String,
    #[serde(default)]
    mains: String,
    #[serde(default)]
    smoothing: String,
    #[serde(default)]
    range: String,
    #[serde(default)]
    shown: u32,
    #[serde(default)]
    wired: u32,
    #[serde(default)]
    sensors_off: u32,
    #[serde(default)]
    bands: [[u16; 2]; BAND_GROUPS.len()],
    /// The compensation rows: `[channel, source, percent]` each, as
    /// `readGaleaCompensation` reads them off the node (`decode_comp`).
    #[serde(default)]
    compensation: Vec<[i32; 3]>,
}

/// One compensation row of a channel: a share of `source` (a place among the
/// compensation sources) in whole percent. `NO_ROW` is an empty slot.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CompRow {
    source: u8,
    percent: i16,
}

const NO_ROW: CompRow = CompRow {
    source: u8::MAX,
    percent: 0,
};

/// Every EXG channel's compensation rows, the filled slots first, by source.
type Comp = [[CompRow; COMP_MAX_ROWS]; EXG_COUNT];

/// The rows the webview sent, read strictly: each a channel of
/// `COMP_TARGET_MASK`, a source other than that channel, a weight
/// `valid_percent` takes; in rising order of channel, then source (so none
/// twice); at most `COMP_MAX_ROWS` a channel. Anything else is no compensation
/// at all, as the webview reads a stored one (`readGaleaCompensation`): never
/// part of a table, which would mix with weights nobody chose.
fn decode_comp(rows: &[[i32; 3]]) -> Comp {
    let mut comp = [[NO_ROW; COMP_MAX_ROWS]; EXG_COUNT];
    let mut filled = [0usize; EXG_COUNT];
    let mut last: Option<(i32, i32)> = None;
    for &[target, source, percent] in rows {
        let ok = (0..EXG_COUNT as i32).contains(&target)
            && COMP_TARGET_MASK & (1 << target) != 0
            && (0..i32::from(COMP_SOURCE_COUNT)).contains(&source)
            && source != target
            && i16::try_from(percent).is_ok_and(valid_percent)
            && last.map_or(true, |before| (target, source) > before);
        if !ok {
            return [[NO_ROW; COMP_MAX_ROWS]; EXG_COUNT];
        }
        last = Some((target, source));
        let k = target as usize;
        if filled[k] == COMP_MAX_ROWS {
            return [[NO_ROW; COMP_MAX_ROWS]; EXG_COUNT];
        }
        comp[k][filled[k]] = CompRow {
            source: source as u8,
            percent: percent as i16,
        };
        filled[k] += 1;
    }
    comp
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Config {
    eeg_filter: EegFilter,
    eeg_region: EegRegion,
    emg_mode: EmgMode,
    mains: Mains,
    smoothing: Smoothing,
    range: Range,
    /// The outputs the node shows, and those that carry a wire: for the
    /// signal page's ticks alone. Nothing in the stream reads them.
    shown: u32,
    wired: u32,
    /// The sensors the outputs are NOT made from (bit i is trace i): a left
    /// out EEG electrode leaves the band averages, a left out sensor's own
    /// outputs read 0, and a left out EOG channel leaves the blink removal
    /// too. Its health is still measured. None by default.
    sensors_off: u32,
    /// Each of `BAND_GROUPS`' band, in tenths of a hertz, or `[0, 0]`: the
    /// group's own (`BAND_PRESETS`). Never a band that is not valid, nor the
    /// group's own band spelt out.
    bands: [[u16; 2]; BAND_GROUPS.len()],
    /// Each EXG channel's compensation rows (`decode_comp`); none by default.
    comp: Comp,
}

impl Config {
    fn decode(args: &ConfigArgs) -> Self {
        Config {
            eeg_filter: EegFilter::decode(&args.eeg_filter),
            eeg_region: EegRegion::decode(&args.eeg_region),
            emg_mode: EmgMode::decode(&args.emg_mode),
            mains: Mains::decode(&args.mains),
            smoothing: Smoothing::decode(&args.smoothing),
            range: Range::decode(&args.range),
            shown: args.shown & OUTPUT_MASK,
            wired: args.wired & OUTPUT_MASK,
            sensors_off: args.sensors_off & SENSOR_MASK,
            // A band that is not valid for its group is the group's own, as
            // the webview reads a stored one (`readGaleaBand`).
            bands: std::array::from_fn(|group| {
                let band = args.bands[group];
                if band != BAND_PRESETS[group] && valid_band(group, band) {
                    band
                } else {
                    [0, 0]
                }
            }),
            comp: decode_comp(&args.compensation),
        }
    }

    /// Whether any channel has compensation.
    fn compensates(&self) -> bool {
        self.comp.iter().any(|rows| rows[0] != NO_ROW)
    }

    /// The packet's EXG values with the compensation mixed in: what every
    /// output's filters are fed. Always from `exg` itself, never from a value
    /// already mixed. The EEG mean is over the EEG channels the outputs are
    /// made from (0 with none).
    fn mix(&self, exg: &[f64; EXG_COUNT]) -> [f64; EXG_COUNT] {
        let mut fed = *exg;
        if !self.compensates() {
            return fed;
        }
        let (sum, count) = (EEG_FIRST_CHANNEL..EEG_FIRST_CHANNEL + EEG_COUNT)
            .filter(|&k| self.uses(k))
            .fold((0.0, 0usize), |(sum, count), k| (sum + exg[k], count + 1));
        let mean = if count == 0 { 0.0 } else { sum / count as f64 };
        for (k, rows) in self.comp.iter().enumerate() {
            for row in rows.iter().take_while(|row| **row != NO_ROW) {
                let source = if row.source == COMP_AVG {
                    mean
                } else {
                    exg[usize::from(row.source)]
                };
                fed[k] += f64::from(row.percent) / 100.0 * source;
            }
        }
        fed
    }

    /// Group `group`'s band in force, in hertz: (lower edge, upper edge).
    fn band_hz(self, group: usize) -> (f64, f64) {
        let [low, high] = match self.bands[group] {
            [0, 0] => BAND_PRESETS[group],
            band => band,
        };
        (f64::from(low) / 10.0, f64::from(high) / 10.0)
    }

    /// Whether the outputs are made from trace `trace`.
    fn uses(self, trace: usize) -> bool {
        self.sensors_off & (1 << trace) == 0
    }

    /// The six settings as indices into their vocabularies, in
    /// `SETTING_SIZES` order: every enum lists its variants in its
    /// vocabulary's order (a test holds them to it).
    fn indices(self) -> [u8; SETTING_SIZES.len()] {
        [
            self.eeg_filter as u8,
            self.eeg_region as u8,
            self.emg_mode as u8,
            self.mains as u8,
            self.smoothing as u8,
            self.range as u8,
        ]
    }
}

impl Default for Config {
    fn default() -> Self {
        Config::decode(&ConfigArgs::default())
    }
}

// ---------------------------------------------------------------------------
// The destination
// ---------------------------------------------------------------------------

/// Exactly four decimal octets, ASCII digits only, no leading zero, nothing
/// before, between or after: `std`'s parser is not used, so no platform's
/// idea of `10.1`, `0x0a.0.0.1` or `010.0.0.1` can ever be an address here.
fn parse_dotted_quad(text: &str) -> Option<Ipv4Addr> {
    let bytes = text.as_bytes();
    if bytes.is_empty() || bytes.len() > 15 {
        return None;
    }
    let mut octets = [0u8; 4];
    let mut index = 0usize;
    let mut digits = 0usize;
    let mut value = 0u16;
    for &b in bytes {
        match b {
            b'0'..=b'9' => {
                if digits == 1 && value == 0 {
                    return None;
                }
                digits += 1;
                value = value * 10 + u16::from(b - b'0');
                if digits > 3 || value > 255 {
                    return None;
                }
            }
            b'.' => {
                if digits == 0 || index == 3 {
                    return None;
                }
                octets[index] = value as u8;
                index += 1;
                digits = 0;
                value = 0;
            }
            _ => return None,
        }
    }
    if digits == 0 || index != 3 {
        return None;
    }
    octets[3] = value as u8;
    Some(Ipv4Addr::from(octets))
}

/// RFC 1918 and link-local: the only networks a headset can be on.
fn is_private(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 10
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 169 && b == 254)
}

/// The ONE gate an address passes before a socket is opened to it.
fn parse_device_ip(text: &str) -> Option<Ipv4Addr> {
    parse_dotted_quad(text).filter(|ip| is_private(*ip))
}

// ---------------------------------------------------------------------------
// The packet
// ---------------------------------------------------------------------------

/// BrainFlow's default amplifier gain per EXG channel (`GaleaGainTracker`).
#[rustfmt::skip]
const GAINS: [f64; 24] = [
    4.0, 4.0, 4.0, 4.0, 4.0, 4.0, 4.0, 4.0,
    12.0, 12.0, 12.0, 12.0, 12.0, 12.0, 12.0, 12.0, 12.0, 12.0,
    4.0, 4.0, 4.0, 4.0,
    12.0, 12.0,
];

/// EXG channel roles (BrainFlow's board table). X1–X6, channels 18–23, are
/// auxiliary inputs in its table and feed no output here.
const EMG_CHANNELS: [usize; 6] = [0, 1, 2, 3, 6, 7];
/// ASSUMED horizontal; no source says which of the two is which.
const EOG_H_CHANNEL: usize = 4;
/// ASSUMED vertical (the blink detector reads it).
const EOG_V_CHANNEL: usize = 5;
const EOG_CHANNELS: [usize; 2] = [EOG_H_CHANNEL, EOG_V_CHANNEL];
/// F1 F2 C3 C4 P3 P4 O1 O2 Cz Pz.
const EEG_FIRST_CHANNEL: usize = 8;
const EEG_COUNT: usize = 10;
/// X1–X6.
const EXTRA_FIRST_CHANNEL: usize = 18;

/// The data every fifth packet carries (50 Hz). The fields no output reads
/// are parsed all the same: the layout is one fact, and a test holds it.
#[derive(Clone, Debug, PartialEq)]
struct Aux {
    #[allow(dead_code)]
    eda_volts: f32,
    /// Skin conductance in µS. NOT validated here: the formula has a pole.
    eda_us: f64,
    battery: u8,
    #[allow(dead_code)]
    temperature_c: f64,
    #[allow(dead_code)]
    ppg_red: i32,
    ppg_ir: i32,
    #[allow(dead_code)]
    accel_g: [f64; 3],
    gyro_dps: [f64; 3],
    #[allow(dead_code)]
    magnetometer: [f64; 3],
}

/// One sample.
#[derive(Clone, Debug, PartialEq)]
struct Packet {
    #[allow(dead_code)]
    counter: u8,
    /// Microvolts, at the default gains.
    exg_uv: [f64; 24],
    /// Device time; no output reads it.
    #[allow(dead_code)]
    timestamp_us: u64,
    aux: Option<Aux>,
}

/// 24-bit signed, most significant byte first.
fn be24(b: &[u8]) -> i32 {
    let raw = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
    ((raw << 8) as i32) >> 8
}

fn le_i16(b: &[u8]) -> f64 {
    f64::from(i16::from_le_bytes([b[0], b[1]]))
}

/// BrainFlow's 13- and 15-bit little-endian casts: the sign is read off the
/// high byte alone (`> limit`), then the prefix fills the top bits.
fn le_short_signed(b: &[u8], limit: u8, prefix: u32) -> f64 {
    let raw = (u32::from(b[1]) << 8) | u32::from(b[0]);
    let value = if b[1] > limit {
        (prefix | raw) as i32
    } else {
        raw as i32
    };
    f64::from(value)
}

const EDA_COEFFICIENT_1: f64 = 3_724_389.832_78;
const EDA_COEFFICIENT_2: f64 = 1_652_406.914_47;

fn eda_microsiemens(volts: f32) -> f64 {
    1_000_000.0 / (EDA_COEFFICIENT_1 * f64::from(volts) - EDA_COEFFICIENT_2)
}

/// Microvolts per count on EXG channel `k`.
fn exg_scale(k: usize) -> f64 {
    4.5 / 8_388_607.0 / GAINS[k] * 1_000_000.0
}

/// Parse one 114-byte packet. Every field is at a fixed offset, so no input
/// can make this read outside `b`.
fn parse_packet(b: &[u8; PACKET_BYTES]) -> Packet {
    let counter = b[0];
    let mut exg_uv = [0.0; 24];
    for (k, value) in exg_uv.iter_mut().enumerate() {
        *value = exg_scale(k) * f64::from(be24(&b[5 + 3 * k..8 + 3 * k]));
    }
    let timestamp_us = u64::from_le_bytes([b[88], b[89], b[90], b[91], b[92], b[93], b[94], b[95]]);
    let aux = (counter % 5 == 0).then(|| {
        let eda_volts = f32::from_le_bytes([b[1], b[2], b[3], b[4]]);
        let accel = 8.0 / 65_535.0;
        let gyro = 1000.0 / 65_535.0;
        Aux {
            eda_volts,
            eda_us: eda_microsiemens(eda_volts),
            battery: b[77],
            temperature_c: f64::from(u16::from_le_bytes([b[78], b[79]])) / 100.0,
            ppg_red: i32::from_le_bytes([b[80], b[81], b[82], b[83]]),
            ppg_ir: i32::from_le_bytes([b[84], b[85], b[86], b[87]]),
            accel_g: [
                accel * le_i16(&b[96..98]),
                accel * le_i16(&b[98..100]),
                accel * le_i16(&b[100..102]),
            ],
            gyro_dps: [
                gyro * le_i16(&b[102..104]),
                gyro * le_i16(&b[104..106]),
                gyro * le_i16(&b[106..108]),
            ],
            magnetometer: [
                2.6 / 8191.0 * le_short_signed(&b[108..110], 0x0F, 0xFFFF_E000),
                2.6 / 8191.0 * le_short_signed(&b[110..112], 0x0F, 0xFFFF_E000),
                5.0 / 32_767.0 * le_short_signed(&b[112..114], 0x3F, 0xFFFF_8000),
            ],
        }
    });
    Packet {
        counter,
        exg_uv,
        timestamp_us,
        aux,
    }
}

/// How many packets a datagram of this length holds: 1–25 whole packets, or
/// it is not data (an ack, a clock answer, anything else) and is ignored.
fn packet_count(len: usize) -> Option<usize> {
    if len == 0 || len % PACKET_BYTES != 0 {
        return None;
    }
    let n = len / PACKET_BYTES;
    (n <= MAX_PACKETS_PER_DATAGRAM).then_some(n)
}

fn parse_datagram(bytes: &[u8]) -> Option<Vec<Packet>> {
    let n = packet_count(bytes.len())?;
    let mut packets = Vec::with_capacity(n);
    for chunk in bytes.chunks_exact(PACKET_BYTES) {
        let fixed: &[u8; PACKET_BYTES] = chunk.try_into().ok()?;
        packets.push(parse_packet(fixed));
    }
    Some(packets)
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/// EXG sample rate (the `~6` command).
const FS: f64 = 250.0;
/// Auxiliary sample rate: every fifth packet.
const AUX_FS: f64 = 50.0;

/// A second-order section, transposed direct form II (RBJ cookbook designs).
#[derive(Clone, Copy, Debug)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    const IDENTITY: Biquad = Biquad {
        b0: 1.0,
        b1: 0.0,
        b2: 0.0,
        a1: 0.0,
        a2: 0.0,
        z1: 0.0,
        z2: 0.0,
    };

    fn from_parts(b: [f64; 3], a: [f64; 3]) -> Self {
        Biquad {
            b0: b[0] / a[0],
            b1: b[1] / a[0],
            b2: b[2] / a[0],
            a1: a[1] / a[0],
            a2: a[2] / a[0],
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn lowpass(fs: f64, f0: f64, q: f64) -> Self {
        let w0 = 2.0 * PI * f0 / fs;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        Biquad::from_parts(
            [(1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0],
            [1.0 + alpha, -2.0 * cos, 1.0 - alpha],
        )
    }

    fn highpass(fs: f64, f0: f64, q: f64) -> Self {
        let w0 = 2.0 * PI * f0 / fs;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        Biquad::from_parts(
            [(1.0 + cos) / 2.0, -(1.0 + cos), (1.0 + cos) / 2.0],
            [1.0 + alpha, -2.0 * cos, 1.0 - alpha],
        )
    }

    fn notch(fs: f64, f0: f64, q: f64) -> Self {
        let w0 = 2.0 * PI * f0 / fs;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        Biquad::from_parts(
            [1.0, -2.0 * cos, 1.0],
            [1.0 + alpha, -2.0 * cos, 1.0 - alpha],
        )
    }

    /// A narrow band about `f0` that passes `f0` itself unchanged.
    fn bandpass(fs: f64, f0: f64, q: f64) -> Self {
        let w0 = 2.0 * PI * f0 / fs;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        Biquad::from_parts([alpha, 0.0, -alpha], [1.0 + alpha, -2.0 * cos, 1.0 - alpha])
    }

    fn step(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        if y.is_finite() && self.z1.is_finite() && self.z2.is_finite() {
            y
        } else {
            // A poisoned state would stay poisoned for good.
            self.z1 = 0.0;
            self.z2 = 0.0;
            0.0
        }
    }

    /// Set the state a constant input `x` would have settled to, and return
    /// the settled output. An electrode offset of tens of millivolts would
    /// otherwise ring through a 1 Hz high-pass for seconds.
    fn prime(&mut self, x: f64) -> f64 {
        let x = if x.is_finite() { x } else { 0.0 };
        let gain = (self.b0 + self.b1 + self.b2) / (1.0 + self.a1 + self.a2);
        let y = if gain.is_finite() { gain * x } else { 0.0 };
        self.z1 = y - self.b0 * x;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/// Run `x` through sections in order.
fn run_chain(sections: &mut [Biquad], x: f64) -> f64 {
    sections.iter_mut().fold(x, |v, s| s.step(v))
}

/// Settle sections, in order, on a constant input.
fn prime_chain(sections: &mut [Biquad], x: f64) -> f64 {
    sections.iter_mut().fold(x, |v, s| s.prime(v))
}

/// The Q of each second-order section of a Butterworth filter of order 2·N.
fn butterworth_qs<const N: usize>() -> [f64; N] {
    std::array::from_fn(|k| 1.0 / (2.0 * ((2 * k + 1) as f64 * PI / (4 * N) as f64).cos()))
}

fn butterworth_highpass<const N: usize>(fs: f64, f0: f64) -> [Biquad; N] {
    butterworth_qs::<N>().map(|q| Biquad::highpass(fs, f0, q))
}

fn butterworth_lowpass<const N: usize>(fs: f64, f0: f64) -> [Biquad; N] {
    butterworth_qs::<N>().map(|q| Biquad::lowpass(fs, f0, q))
}

const NOTCH_Q: f64 = 30.0;

fn mains_notch(mains: Mains, harmonic: f64) -> Biquad {
    match mains.hz() {
        Some(hz) => Biquad::notch(FS, hz * harmonic, NOTCH_Q),
        None => Biquad::IDENTITY,
    }
}

/// A second-order Butterworth high-pass at `low` Hz, or nothing when `low`
/// is 0: a band chosen with no lower edge.
fn high_pass_or_none(fs: f64, low: f64) -> Biquad {
    if low > 0.0 {
        let [high] = butterworth_highpass::<1>(fs, low);
        high
    } else {
        Biquad::IDENTITY
    }
}

/// The EEG band (1–40 Hz unless chosen): a second-order Butterworth
/// high-pass and a fourth-order Butterworth low-pass.
fn eeg_band(low: f64, high: f64) -> [Biquad; 3] {
    let [low_a, low_b] = butterworth_lowpass::<2>(FS, high);
    [high_pass_or_none(FS, low), low_a, low_b]
}

/// The EOG outputs' and the skin conductance's filter (a 10 Hz and a 3 Hz
/// low-pass unless chosen): a second-order high-pass when the band has a
/// lower edge, and a second-order low-pass.
fn low_band(fs: f64, low: f64, high: f64) -> [Biquad; 2] {
    [
        high_pass_or_none(fs, low),
        Biquad::lowpass(fs, high, FRAC_1_SQRT_2),
    ]
}

/// One band of the band-power bank: SIXTH-order Butterworth on each side.
/// Second-order sides let a 10 Hz rhythm put more power into theta and beta
/// together than into alpha (its relative alpha came to 0.47; here 0.9).
fn power_band(low: f64, high: f64) -> [Biquad; 6] {
    let [a, b, c] = butterworth_highpass::<3>(FS, low);
    let [d, e, f] = butterworth_lowpass::<3>(FS, high);
    [a, b, c, d, e, f]
}

/// A second-order high-pass (none when `low` is 0) and a second-order
/// low-pass, both Butterworth.
fn band_pair(fs: f64, low: f64, high: f64) -> [Biquad; 2] {
    let [low_pass] = butterworth_lowpass::<1>(fs, high);
    [high_pass_or_none(fs, low), low_pass]
}

/// delta, theta, alpha, beta, gamma, in Hz. Gamma ends where the EEG band does.
const BANDS: [(f64, f64); 5] = [
    (1.0, 4.0),
    (4.0, 8.0),
    (8.0, 13.0),
    (13.0, 30.0),
    (30.0, 40.0),
];

/// The step of a one-pole smoother with time constant `tau` seconds.
fn pole(fs: f64, tau: f64) -> f64 {
    1.0 - (-1.0 / (fs * tau)).exp()
}

fn clamp01(x: f64) -> f64 {
    if x.is_finite() {
        x.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

// ---------------------------------------------------------------------------
// The adaptive normaliser
// ---------------------------------------------------------------------------

/// The rate the normaliser is fed at.
const TRACK_HZ: usize = 10;
/// About 60 s of it.
const TRACK_LEN: usize = 60 * TRACK_HZ;
/// Nothing is normalised before 2 s of data exist.
const TRACK_WARMUP: usize = 2 * TRACK_HZ;

/// A robust running range: the 5th and 95th percentile of the last ~60 s,
/// recomputed once a second. `floor` is the least range it will stretch to
/// full scale, so rest noise is not blown up into a signal.
#[derive(Clone, Debug)]
struct Adaptive {
    ring: Vec<f64>,
    head: usize,
    since: usize,
    low: f64,
    high: f64,
    ready: bool,
    floor: f64,
}

impl Adaptive {
    fn new(floor: f64) -> Self {
        Adaptive {
            ring: Vec::with_capacity(TRACK_LEN),
            head: 0,
            since: 0,
            low: 0.0,
            high: 0.0,
            ready: false,
            floor,
        }
    }

    fn push(&mut self, x: f64) {
        if !x.is_finite() {
            return;
        }
        if self.ring.len() < TRACK_LEN {
            self.ring.push(x);
        } else {
            self.ring[self.head] = x;
            self.head = (self.head + 1) % TRACK_LEN;
        }
        self.since += 1;
        if self.ring.len() >= TRACK_WARMUP && (!self.ready || self.since >= TRACK_HZ) {
            let mut sorted = self.ring.clone();
            sorted.sort_by(f64::total_cmp);
            self.low = percentile(&sorted, 0.05);
            self.high = percentile(&sorted, 0.95);
            self.ready = true;
            self.since = 0;
        }
    }

    fn span(&self) -> f64 {
        (self.high - self.low).max(self.floor)
    }

    fn mid(&self) -> f64 {
        (self.low + self.high) / 2.0
    }

    /// 5th percentile → 0, 95th (or the floor above the 5th) → 1, clamped.
    fn unit(&self, x: f64) -> f64 {
        if self.ready {
            clamp01((x - self.low) / self.span())
        } else {
            0.0
        }
    }

    /// The middle of the range → 0.5.
    fn centred(&self, x: f64) -> f64 {
        if self.ready {
            clamp01((x - self.mid()) / self.span() + 0.5)
        } else {
            0.5
        }
    }
}

/// Linear interpolation between the two nearest ranks.
fn percentile(sorted: &[f64], q: f64) -> f64 {
    let Some(last) = sorted.len().checked_sub(1) else {
        return 0.0;
    };
    let position = q * last as f64;
    let below = (position.floor() as usize).min(last);
    let above = (below + 1).min(last);
    sorted[below] + (sorted[above] - sorted[below]) * (position - below as f64)
}

// Least ranges the normalisers stretch to full scale.
const EMG_FLOOR_UV: f64 = 5.0;
const EOG_FLOOR_UV: f64 = 40.0;
const EDA_LEVEL_FLOOR_US: f64 = 0.2;
const EDA_RESPONSE_FLOOR_US: f64 = 0.05;

// Fixed ranges.
const HR_MIN_BPM: f64 = 40.0;
const HR_MAX_BPM: f64 = 180.0;
const MOTION_FULL_DPS: f64 = 250.0;

fn hr_unit(bpm: f64) -> f64 {
    clamp01((bpm - HR_MIN_BPM) / (HR_MAX_BPM - HR_MIN_BPM))
}

fn motion_unit(dps: f64) -> f64 {
    clamp01(dps / MOTION_FULL_DPS)
}

// ---------------------------------------------------------------------------
// The 1€ filter (Casiez, Roussel and Vogel 2012)
// ---------------------------------------------------------------------------

const ONE_EURO_D_CUTOFF: f64 = 1.0;

fn smoothing_alpha(cutoff: f64, dt: f64) -> f64 {
    let tau = 1.0 / (2.0 * PI * cutoff);
    1.0 / (1.0 + tau / dt)
}

#[derive(Clone, Copy, Debug, Default)]
struct OneEuro {
    x: f64,
    dx: f64,
    primed: bool,
}

impl OneEuro {
    fn step(&mut self, x: f64, dt: f64, preset: Option<(f64, f64)>) -> f64 {
        let fresh = !self.primed || !self.x.is_finite() || !self.dx.is_finite();
        let Some((min_cutoff, beta)) = preset.filter(|_| !fresh) else {
            // A bypass still follows the value, so switching smoothing on
            // later starts from where the output is.
            self.x = x;
            self.dx = 0.0;
            self.primed = true;
            return x;
        };
        let rate = (x - self.x) / dt;
        self.dx += smoothing_alpha(ONE_EURO_D_CUTOFF, dt) * (rate - self.dx);
        let cutoff = min_cutoff + beta * self.dx.abs();
        self.x += smoothing_alpha(cutoff, dt) * (x - self.x);
        self.x
    }
}

// ---------------------------------------------------------------------------
// The pipeline's stages
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
struct EegChannel {
    notch: Biquad,
    band: [Biquad; 3],
    bands: [[Biquad; 6]; 5],
    /// Smoothed mean square per band, µV².
    power: [f64; 5],
}

impl EegChannel {
    fn new(mains: Mains, (low, high): (f64, f64)) -> Self {
        EegChannel {
            notch: mains_notch(mains, 1.0),
            band: eeg_band(low, high),
            bands: BANDS.map(|(low, high)| power_band(low, high)),
            power: [0.0; 5],
        }
    }
}

/// Recursive least squares, the reference-channel method for ocular
/// artefacts (He, Wilson and Russell 2004): a frontal channel is the primary
/// input, the two EOG channels the references, and what the filter cannot
/// predict from them is the cleaned EEG.
const RLS_TAPS: usize = 3;
const RLS_WEIGHTS: usize = 2 * RLS_TAPS;
const RLS_LAMBDA: f64 = 0.9999;
const RLS_SIGMA: f64 = 0.01;
/// A band-passed sample beyond this many µV, on the channel or on either
/// reference, is an artefact (an electrode pop, an amplifier at its rail)
/// and the filter must not learn from it: with a forgetting factor this
/// close to one, two seconds of rail would own the weights for minutes.
const RLS_LIMIT_UV: f64 = 1000.0;
/// After an artefact the filter waits this long (2 s: the band's 1 Hz
/// high-pass has rung out) before it cleans and learns again.
const RLS_HOLD_SAMPLES: u32 = 500;

#[derive(Clone, Copy, Debug)]
struct Rls {
    w: [f64; RLS_WEIGHTS],
    p: [[f64; RLS_WEIGHTS]; RLS_WEIGHTS],
    /// Samples still to wait after the last artefact.
    hold: u32,
}

impl Rls {
    fn new() -> Self {
        let mut p = [[0.0; RLS_WEIGHTS]; RLS_WEIGHTS];
        for (i, row) in p.iter_mut().enumerate() {
            row[i] = 1.0 / RLS_SIGMA;
        }
        Rls {
            w: [0.0; RLS_WEIGHTS],
            p,
            hold: 0,
        }
    }

    /// One sample: returns the primary input minus what the references
    /// predict of it, and adapts. During an artefact and the wait after it
    /// the primary input is returned as it came and nothing is learned.
    fn step(&mut self, primary: f64, u: &[f64; RLS_WEIGHTS]) -> f64 {
        let dot = |a: &[f64; RLS_WEIGHTS], b: &[f64; RLS_WEIGHTS]| -> f64 {
            a.iter().zip(b).map(|(x, y)| x * y).sum()
        };
        // Written so that a value that is no number is not calm either.
        let calm = primary.abs() <= RLS_LIMIT_UV && u.iter().all(|v| v.abs() <= RLS_LIMIT_UV);
        if !calm {
            self.hold = RLS_HOLD_SAMPLES;
        }
        if self.hold > 0 {
            if calm {
                self.hold -= 1;
            }
            return if primary.is_finite() { primary } else { 0.0 };
        }
        let pu = self.p.map(|row| dot(&row, u));
        let denominator = RLS_LAMBDA + dot(u, &pu);
        let error = primary - dot(&self.w, u);
        if denominator.is_finite() && denominator > 0.0 {
            for ((w, row), pu_i) in self.w.iter_mut().zip(self.p.iter_mut()).zip(pu) {
                let gain = pu_i / denominator;
                *w += gain * error;
                // P is symmetric, so uᵀP is (Pu)ᵀ.
                for (value, pu_j) in row.iter_mut().zip(pu) {
                    *value = (*value - gain * pu_j) / RLS_LAMBDA;
                }
            }
        }
        let trace: f64 = self.p.iter().enumerate().map(|(i, row)| row[i]).sum();
        let sound = self.w.iter().all(|w| w.is_finite()) && trace.is_finite() && error.is_finite();
        if !sound {
            *self = Rls::new();
            return primary;
        }
        // With silent references P grows by 1/λ a sample; start it over
        // (the weights stay) long before it can overflow.
        if trace > 1e9 {
            self.p = Rls::new().p;
        }
        error
    }
}

#[derive(Clone, Debug)]
struct EogChannel {
    notch: Biquad,
    /// The EEG band, for the RLS reference.
    reference: [Biquad; 3],
    /// The EOG band (a 10 Hz low-pass unless chosen), for the outputs.
    filter: [Biquad; 2],
    value: f64,
    tracker: Adaptive,
}

impl EogChannel {
    fn new(mains: Mains, (eeg_low, eeg_high): (f64, f64), (low, high): (f64, f64)) -> Self {
        EogChannel {
            notch: mains_notch(mains, 1.0),
            reference: eeg_band(eeg_low, eeg_high),
            filter: low_band(FS, low, high),
            value: 0.0,
            tracker: Adaptive::new(EOG_FLOOR_UV),
        }
    }
}

/// 150 ms of 250 Hz samples.
const RMS_SAMPLES: usize = 38;

/// The double-threshold switch (amplitude AND duration) of the on-off mode,
/// after Kontunen et al. 2018. The constants are THIS implementation's, not
/// the paper's: on above half the running range for 30 ms, off below a
/// quarter of it for 60 ms.
const ONOFF_ON_LEVEL: f64 = 0.5;
const ONOFF_OFF_LEVEL: f64 = 0.25;
const ONOFF_ON_SAMPLES: u32 = 8;
const ONOFF_OFF_SAMPLES: u32 = 15;

#[derive(Clone, Debug)]
struct EmgChannel {
    notch: [Biquad; 2],
    band: [Biquad; 2],
    /// The last band-passed sample, µV (the signal monitor draws it).
    filtered: f64,
    squares: [f64; RMS_SAMPLES],
    head: usize,
    sum: f64,
    envelope: f64,
    tracker: Adaptive,
    on: bool,
    above: u32,
    below: u32,
}

impl EmgChannel {
    fn new(mains: Mains, (low, high): (f64, f64)) -> Self {
        EmgChannel {
            notch: [mains_notch(mains, 1.0), mains_notch(mains, 2.0)],
            band: band_pair(FS, low, high),
            filtered: 0.0,
            squares: [0.0; RMS_SAMPLES],
            head: 0,
            sum: 0.0,
            envelope: 0.0,
            tracker: Adaptive::new(EMG_FLOOR_UV),
            on: false,
            above: 0,
            below: 0,
        }
    }

    fn push(&mut self, uv: f64) {
        let x = run_chain(&mut self.band, run_chain(&mut self.notch, uv));
        self.filtered = x;
        let square = x * x;
        self.sum += square - self.squares[self.head];
        self.squares[self.head] = square;
        self.head += 1;
        if self.head == RMS_SAMPLES {
            self.head = 0;
            // Re-add once a lap: a running sum drifts.
            self.sum = self.squares.iter().sum();
        }
        self.envelope = (self.sum.max(0.0) / RMS_SAMPLES as f64).sqrt();
        if !self.envelope.is_finite() {
            self.squares = [0.0; RMS_SAMPLES];
            self.sum = 0.0;
            self.envelope = 0.0;
        }
        self.switch();
    }

    fn switch(&mut self) {
        if !self.tracker.ready {
            self.on = false;
            self.above = 0;
            self.below = 0;
            return;
        }
        let level = (self.envelope - self.tracker.low) / self.tracker.span();
        if self.on {
            self.below = if level < ONOFF_OFF_LEVEL {
                self.below + 1
            } else {
                0
            };
            if self.below >= ONOFF_OFF_SAMPLES {
                self.on = false;
                self.above = 0;
            }
        } else {
            self.above = if level > ONOFF_ON_LEVEL {
                self.above + 1
            } else {
                0
            };
            if self.above >= ONOFF_ON_SAMPLES {
                self.on = true;
                self.below = 0;
            }
        }
    }
}

/// How long an event output (blink, beat) takes to fall to 1/e.
const PULSE_TAU_S: f64 = 0.15;

fn pulse_value(fired_at: Option<f64>, now: f64) -> f64 {
    match fired_at {
        Some(at) if now >= at => (-(now - at) / PULSE_TAU_S).exp(),
        Some(_) => 1.0,
        None => 0.0,
    }
}

/// A blink is a fast deflection of the vertical EOG from its slow baseline,
/// larger than `BLINK_K` times the spread the channel shows at rest. A jump
/// of gaze up or down passes the same test once.
const BLINK_K: f64 = 4.0;
const BLINK_SPREAD_FLOOR_UV: f64 = 10.0;
const BLINK_REFRACTORY_S: f64 = 0.25;
/// The baseline holds still during a deflection, for at most this long (a
/// change of gaze is a step, and the baseline has to follow it in the end).
const BLINK_FREEZE_SAMPLES: u32 = 500;

#[derive(Clone, Copy, Debug, Default)]
struct Blink {
    baseline: f64,
    spread: f64,
    primed: bool,
    armed: bool,
    frozen: u32,
    last_fire: Option<f64>,
}

impl Blink {
    fn push(&mut self, x: f64, t: f64) {
        if !x.is_finite() {
            return;
        }
        if !self.primed {
            self.baseline = x;
            self.primed = true;
            self.armed = true;
            self.frozen = 0;
            return;
        }
        let deflection = (x - self.baseline).abs();
        let threshold = BLINK_K * self.spread.max(BLINK_SPREAD_FLOOR_UV);
        let busy = deflection > threshold / 2.0;
        if busy && self.frozen < BLINK_FREEZE_SAMPLES {
            self.frozen += 1;
        } else {
            self.baseline += pole(FS, 1.0) * (x - self.baseline);
            if !busy {
                self.frozen = 0;
                self.spread += pole(FS, 10.0) * (deflection - self.spread);
            }
        }
        if deflection > threshold {
            let rested = self
                .last_fire
                .map_or(true, |at| t - at >= BLINK_REFRACTORY_S);
            if self.armed && rested {
                self.last_fire = Some(t);
                self.armed = false;
            }
        } else if !busy {
            self.armed = true;
        }
    }
}

#[derive(Clone, Debug)]
struct Eda {
    /// The EDA band: a 3 Hz low-pass unless chosen.
    filter: [Biquad; 2],
    primed: bool,
    level: f64,
    baseline: f64,
    response: f64,
    level_tracker: Adaptive,
    response_tracker: Adaptive,
}

impl Eda {
    fn new((low, high): (f64, f64)) -> Self {
        Eda {
            filter: low_band(AUX_FS, low, high),
            primed: false,
            level: 0.0,
            baseline: 0.0,
            response: 0.0,
            level_tracker: Adaptive::new(EDA_LEVEL_FLOOR_US),
            response_tracker: Adaptive::new(EDA_RESPONSE_FLOOR_US),
        }
    }

    /// `us` is used only when it is a believable conductance; the formula's
    /// pole gives infinities and negatives, and the last good level holds.
    fn push(&mut self, us: f64, track: bool) {
        if us.is_finite() && us > 0.0 && us < 1000.0 {
            if self.primed {
                self.level = run_chain(&mut self.filter, us);
            } else {
                self.level = prime_chain(&mut self.filter, us);
                self.baseline = self.level;
                self.primed = true;
            }
            self.baseline += pole(AUX_FS, 10.0) * (self.level - self.baseline);
            self.response = (self.level - self.baseline).max(0.0);
        }
        if track && self.primed {
            self.level_tracker.push(self.level);
            self.response_tracker.push(self.response);
        }
    }
}

/// A heartbeat's interval must fall in 40–180 beats a minute.
const BEAT_MIN_S: f64 = 60.0 / 180.0;
const BEAT_MAX_S: f64 = 60.0 / 40.0;
/// No beat for this long and the pulse is lost.
const BEAT_LOST_S: f64 = 3.0;

/// The pulse, from the infrared PPG channel: band-pass 0.5–4 Hz, then local
/// maxima above 40 % of a decaying peak envelope. Raw PPG counts dip at each
/// systole, so a "beat" here sits on the band-passed wave's crest, a fixed
/// fraction of a beat away from the systole; intervals do not care.
#[derive(Clone, Debug)]
struct Pulse {
    band: [Biquad; 2],
    primed: bool,
    y: [f64; 3],
    t: [f64; 3],
    seen: u8,
    envelope: f64,
    last_peak: Option<f64>,
    fired_at: Option<f64>,
    intervals: [f64; 4],
    count: usize,
    head: usize,
}

impl Pulse {
    fn new((low, high): (f64, f64)) -> Self {
        Pulse {
            band: band_pair(AUX_FS, low, high),
            primed: false,
            y: [0.0; 3],
            t: [0.0; 3],
            seen: 0,
            envelope: 0.0,
            last_peak: None,
            fired_at: None,
            intervals: [0.0; 4],
            count: 0,
            head: 0,
        }
    }

    fn push(&mut self, counts: f64, t: f64) {
        if !counts.is_finite() {
            return;
        }
        let y = if self.primed {
            run_chain(&mut self.band, counts)
        } else {
            self.primed = true;
            prime_chain(&mut self.band, counts)
        };
        self.y = [self.y[1], self.y[2], y];
        self.t = [self.t[1], self.t[2], t];
        self.seen = self.seen.saturating_add(1);
        self.envelope = y.abs().max(self.envelope * (1.0 - pole(AUX_FS, 2.0)));
        if self.seen < 3 {
            return;
        }
        let [before, peak, after] = self.y;
        let crest = peak > before && peak >= after && peak > 0.0 && peak > 0.4 * self.envelope;
        if !crest {
            return;
        }
        // The parabola through the three samples puts the crest between them.
        let curve = before - 2.0 * peak + after;
        let offset = if curve < 0.0 {
            (0.5 * (before - after) / curve).clamp(-0.5, 0.5)
        } else {
            0.0
        };
        let at = self.t[1] + offset * (self.t[2] - self.t[1]);
        if let Some(last) = self.last_peak {
            let interval = at - last;
            if interval < BEAT_MIN_S {
                return;
            }
            if interval <= BEAT_MAX_S {
                self.intervals[self.head] = interval;
                self.head = (self.head + 1) % self.intervals.len();
                self.count = (self.count + 1).min(self.intervals.len());
            } else if interval > BEAT_LOST_S {
                self.count = 0;
                self.head = 0;
            }
        }
        self.last_peak = Some(at);
        self.fired_at = Some(t);
    }

    /// The median of the last four intervals, in seconds.
    fn interval(&self, now: f64) -> Option<f64> {
        let last = self.last_peak?;
        if self.count == 0 || now - last > BEAT_LOST_S {
            return None;
        }
        let mut sorted = self.intervals;
        let live = &mut sorted[..self.count];
        live.sort_by(f64::total_cmp);
        let middle = self.count / 2;
        Some(if self.count % 2 == 0 {
            (live[middle - 1] + live[middle]) / 2.0
        } else {
            live[middle]
        })
    }
}

// ---------------------------------------------------------------------------
// The signal monitor
// ---------------------------------------------------------------------------

/// The amplifier's full scale on EXG channel `k`, in microvolts.
fn rail_uv(k: usize) -> f64 {
    4.5 / GAINS[k] * 1_000_000.0
}

/// A channel whose mean sits beyond this share of the full scale is railed:
/// usually an electrode with no skin contact.
const RAILED_SHARE: f64 = 0.9;
/// A channel that moves less than this in a block is flat: switched off.
const FLAT_SPAN_UV: f64 = 0.5;
/// An EEG channel whose filtered spread is above this is noisy.
const NOISY_EEG_UV: f64 = 150.0;
/// Mains hum is a channel's status once it is more than this share of what
/// the channel carries above `BODY_HZ`.
const HUM_SHARE: f64 = 0.5;
/// The width of the band about the mains frequency that counts as hum.
const HUM_BAND_HZ: f64 = 4.0;
const BODY_HZ: f64 = 2.0;
/// The EOG traces, and every RAW trace, are drawn without their electrode
/// offset.
const EOG_VIEW_HZ: f64 = 0.3;
/// The fewest samples a QUALITY frame is made from (half a second).
const QUALITY_MIN_SAMPLES: u32 = 125;

/// One EXG channel's sums over the block a QUALITY frame reports.
#[derive(Clone, Copy, Debug, Default)]
struct Health {
    count: u32,
    /// The block's first raw and filtered sample. The sums are kept about
    /// them: an electrode offset of 300 mV would otherwise eat the digits of
    /// a 10 µV spread.
    raw_base: f64,
    filtered_base: f64,
    raw_sum: f64,
    raw_squares: f64,
    raw_low: f64,
    raw_high: f64,
    filtered_sum: f64,
    filtered_squares: f64,
    body_squares: f64,
    hum_squares: f64,
}

impl Health {
    fn push(&mut self, raw: f64, filtered: f64, body: f64, hum: f64) {
        if self.count == 0 {
            self.raw_base = raw;
            self.filtered_base = filtered;
            self.raw_low = raw;
            self.raw_high = raw;
        }
        self.count += 1;
        let r = raw - self.raw_base;
        let f = filtered - self.filtered_base;
        self.raw_sum += r;
        self.raw_squares += r * r;
        self.raw_low = self.raw_low.min(raw);
        self.raw_high = self.raw_high.max(raw);
        self.filtered_sum += f;
        self.filtered_squares += f * f;
        self.body_squares += body * body;
        self.hum_squares += hum * hum;
    }

    /// `[status, offset µV, raw spread µV, filtered spread µV, mains share]`.
    /// The share is -1 when no mains frequency is chosen. The rules are the
    /// usual ones for a dry-electrode headset, in this order: railed, flat,
    /// noisy (EEG only), mains (never the EOG pair, whose band ends at
    /// 10 Hz), else ok.
    fn report(&self, k: usize, hum_measured: bool) -> [f32; QUALITY_FIELDS] {
        let n = f64::from(self.count.max(1));
        let spread = |sum: f64, squares: f64| (squares / n - (sum / n).powi(2)).max(0.0).sqrt();
        let offset = self.raw_base + self.raw_sum / n;
        let raw_spread = spread(self.raw_sum, self.raw_squares);
        let filtered_spread = spread(self.filtered_sum, self.filtered_squares);
        let share = if !hum_measured {
            -1.0
        } else if self.body_squares > 1e-9 {
            (self.hum_squares / self.body_squares).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let is_eeg = (EEG_FIRST_CHANNEL..EEG_FIRST_CHANNEL + EEG_COUNT).contains(&k);
        let status = if offset.abs() > RAILED_SHARE * rail_uv(k) {
            QUALITY_RAILED
        } else if self.raw_high - self.raw_low < FLAT_SPAN_UV {
            QUALITY_FLAT
        } else if is_eeg && filtered_spread > NOISY_EEG_UV {
            QUALITY_NOISY
        } else if share > HUM_SHARE && !EOG_CHANNELS.contains(&k) {
            QUALITY_MAINS
        } else {
            QUALITY_OK
        };
        [
            f32::from(status),
            offset as f32,
            raw_spread as f32,
            filtered_spread as f32,
            share as f32,
        ]
    }
}

/// A compensated channel's Filtered trace as it would be WITHOUT its
/// compensation: the grey "before" line of the signal page's details. The
/// same designs as the outputs' own filters for the channel's group, fed the
/// packet's value, then the trace's own view filter (EOG's offset removal).
/// For F1 and F2 under blink removal the pipeline takes off what the blink
/// filter took off that sample as well, so the two lines differ by the
/// compensation alone.
#[derive(Clone, Copy, Debug)]
struct Shadow {
    notch: [Biquad; 2],
    chain: [Biquad; 3],
    view: Biquad,
}

impl Shadow {
    /// Channel `k`'s shadow under `config`, or none: a channel with no
    /// compensation, or one no output is made from.
    fn new(config: Config, k: usize) -> Option<Self> {
        if config.comp[k][0] == NO_ROW {
            return None;
        }
        let notch = mains_notch(config.mains, 1.0);
        let pad = Biquad::IDENTITY;
        if EMG_CHANNELS.contains(&k) {
            let (low, high) = config.band_hz(BAND_EMG);
            let [a, b] = band_pair(FS, low, high);
            Some(Shadow {
                notch: [notch, mains_notch(config.mains, 2.0)],
                chain: [a, b, pad],
                view: pad,
            })
        } else if EOG_CHANNELS.contains(&k) {
            let (low, high) = config.band_hz(BAND_EOG);
            let [a, b] = low_band(FS, low, high);
            Some(Shadow {
                notch: [notch, pad],
                chain: [a, b, pad],
                view: Biquad::highpass(FS, EOG_VIEW_HZ, FRAC_1_SQRT_2),
            })
        } else if (EEG_FIRST_CHANNEL..EEG_FIRST_CHANNEL + EEG_COUNT).contains(&k) {
            let (low, high) = config.band_hz(BAND_EEG);
            Some(Shadow {
                notch: [notch, pad],
                chain: eeg_band(low, high),
                view: pad,
            })
        } else {
            None
        }
    }

    fn prime(&mut self, x: f64) {
        let y = prime_chain(&mut self.chain, prime_chain(&mut self.notch, x));
        self.view.prime(y);
    }

    fn step(&mut self, x: f64) -> f64 {
        let y = run_chain(&mut self.chain, run_chain(&mut self.notch, x));
        self.view.step(y)
    }
}

/// What the signal page draws. It exists only while a page is watching
/// (`Pipeline::watch`), reads what the pipeline computes anyway and feeds
/// nothing back: no output moves because someone is watching.
#[derive(Clone, Debug)]
struct Monitor {
    /// False when the mains choice is "off": there is no hum band to measure.
    hum_measured: bool,
    /// True until the first sample after a start or a break in the stream.
    fresh: bool,
    eog_fresh: [bool; 2],
    /// Per trace: the smallest and the largest value since the last SIGNALS
    /// frame, and the last value.
    low: [f64; TRACE_COUNT],
    high: [f64; TRACE_COUNT],
    last: [f64; TRACE_COUNT],
    /// Per EXG channel the same of the RAW trace: the packet's value through
    /// `raw_view`, which takes the electrode offset (hundreds of millivolts
    /// on a dry electrode) and nothing else.
    raw_low: [f64; EXG_COUNT],
    raw_high: [f64; EXG_COUNT],
    raw_last: [f64; EXG_COUNT],
    raw_view: [Biquad; EXG_COUNT],
    /// X1–X6 feed no output, so nothing else filters them: the mains notches
    /// and the EMG band.
    extra: [[Biquad; 4]; 6],
    /// The EOG outputs keep their offset; their traces lose it here.
    eog_view: [Biquad; 2],
    /// Per EXG channel: what it carries above `BODY_HZ`, and the hum in that.
    body: [Biquad; EXG_COUNT],
    hum: [Biquad; EXG_COUNT],
    health: [Health; EXG_COUNT],
    /// Per compensated EXG channel its trace without the compensation, and
    /// that trace's range since the last BEFORE frame, as `low`/`high` keep
    /// the Filtered one's.
    shadow: [Option<Shadow>; EXG_COUNT],
    before_low: [f64; EXG_COUNT],
    before_high: [f64; EXG_COUNT],
    before_last: [f64; EXG_COUNT],
}

impl Monitor {
    fn new(config: Config) -> Self {
        let mains = config.mains;
        let [high, low] = band_pair(FS, 20.0, 120.0);
        let hum = match mains.hz() {
            Some(hz) => Biquad::bandpass(FS, hz, hz / HUM_BAND_HZ),
            None => Biquad::IDENTITY,
        };
        Monitor {
            hum_measured: mains.hz().is_some(),
            fresh: true,
            eog_fresh: [true; 2],
            low: [f64::INFINITY; TRACE_COUNT],
            high: [f64::NEG_INFINITY; TRACE_COUNT],
            last: [0.0; TRACE_COUNT],
            raw_low: [f64::INFINITY; EXG_COUNT],
            raw_high: [f64::NEG_INFINITY; EXG_COUNT],
            raw_last: [0.0; EXG_COUNT],
            raw_view: [Biquad::highpass(FS, EOG_VIEW_HZ, FRAC_1_SQRT_2); EXG_COUNT],
            extra: [[mains_notch(mains, 1.0), mains_notch(mains, 2.0), high, low]; 6],
            eog_view: [Biquad::highpass(FS, EOG_VIEW_HZ, FRAC_1_SQRT_2); 2],
            body: [Biquad::highpass(FS, BODY_HZ, FRAC_1_SQRT_2); EXG_COUNT],
            hum: [hum; EXG_COUNT],
            health: [Health::default(); EXG_COUNT],
            shadow: std::array::from_fn(|k| Shadow::new(config, k)),
            before_low: [f64::INFINITY; EXG_COUNT],
            before_high: [f64::NEG_INFINITY; EXG_COUNT],
            before_last: [0.0; EXG_COUNT],
        }
    }

    /// The compensation or a band changed: each compensated channel's shadow
    /// is made again, settled on its last value. (The blink removal is taken
    /// off per sample, so a change of it needs nothing here.)
    fn shadows(&mut self, config: Config, raw: &[f64; EXG_COUNT]) {
        for (k, shadow) in self.shadow.iter_mut().enumerate() {
            *shadow = Shadow::new(config, k);
            if let Some(shadow) = shadow {
                shadow.prime(raw[k]);
            }
        }
    }

    /// Channel `k`'s shadow, one sample on: none without compensation.
    fn shadow_step(&mut self, k: usize, raw: f64) -> Option<f64> {
        self.shadow[k].as_mut().map(|shadow| shadow.step(raw))
    }

    fn track_before(&mut self, k: usize, value: f64) {
        let value = if value.is_finite() { value } else { 0.0 };
        self.before_low[k] = self.before_low[k].min(value);
        self.before_high[k] = self.before_high[k].max(value);
        self.before_last[k] = value;
    }

    /// The BEFORE numbers, as `take_signals` makes the SIGNALS ones, or
    /// nothing while no channel is compensated.
    fn take_before(&mut self) -> Option<[f32; EXG_COUNT * 2]> {
        if self.shadow.iter().all(Option::is_none) {
            return None;
        }
        let mut out = [0.0f32; EXG_COUNT * 2];
        for k in 0..EXG_COUNT {
            if self.shadow[k].is_none() {
                continue;
            }
            let (low, high) = if self.before_low[k] <= self.before_high[k] {
                (self.before_low[k], self.before_high[k])
            } else {
                (self.before_last[k], self.before_last[k])
            };
            out[2 * k] = low as f32;
            out[2 * k + 1] = high as f32;
            self.before_low[k] = f64::INFINITY;
            self.before_high[k] = f64::NEG_INFINITY;
        }
        Some(out)
    }

    /// Settle the monitor's own filters on one sample, as `Pipeline::settle`
    /// settles the outputs'.
    fn settle(&mut self, exg: &[f64; EXG_COUNT]) {
        for (chain, raw) in self.extra.iter_mut().zip(&exg[EXTRA_FIRST_CHANNEL..]) {
            prime_chain(chain, *raw);
        }
        for (k, raw) in exg.iter().enumerate() {
            self.body[k].prime(*raw);
            self.hum[k].prime(*raw);
            self.raw_view[k].prime(*raw);
            if let Some(shadow) = &mut self.shadow[k] {
                shadow.prime(*raw);
            }
        }
        self.eog_fresh = [true; 2];
        self.fresh = false;
    }

    fn track(&mut self, trace: usize, value: f64) {
        let value = if value.is_finite() { value } else { 0.0 };
        self.low[trace] = self.low[trace].min(value);
        self.high[trace] = self.high[trace].max(value);
        self.last[trace] = value;
    }

    /// One EXG sample: as the packet carried it, and as its group's filter
    /// left it.
    fn exg(&mut self, k: usize, raw: f64, filtered: f64) {
        let filtered = if filtered.is_finite() { filtered } else { 0.0 };
        self.track(k, filtered);
        let view = self.raw_view[k].step(raw);
        let view = if view.is_finite() { view } else { 0.0 };
        self.raw_low[k] = self.raw_low[k].min(view);
        self.raw_high[k] = self.raw_high[k].max(view);
        self.raw_last[k] = view;
        let body = self.body[k].step(raw);
        let hum = if self.hum_measured {
            self.hum[k].step(raw)
        } else {
            0.0
        };
        self.health[k].push(raw, filtered, body, hum);
    }

    /// An EOG sample: `value` is the outputs' 10 Hz low-pass, offset and all.
    fn eog(&mut self, i: usize, k: usize, raw: f64, value: f64) {
        let view = if self.eog_fresh[i] {
            self.eog_fresh[i] = false;
            self.eog_view[i].prime(value)
        } else {
            self.eog_view[i].step(value)
        };
        self.exg(k, raw, view);
    }

    fn extras(&mut self, exg: &[f64; EXG_COUNT]) {
        let mut filtered = [0.0; 6];
        for ((chain, out), raw) in self
            .extra
            .iter_mut()
            .zip(&mut filtered)
            .zip(&exg[EXTRA_FIRST_CHANNEL..])
        {
            *out = run_chain(chain, *raw);
        }
        for (j, value) in filtered.into_iter().enumerate() {
            let k = EXTRA_FIRST_CHANNEL + j;
            self.exg(k, exg[k], value);
        }
    }

    fn aux(&mut self, pulse: f64, eda_us: f64, gyro_dps: f64) {
        self.track(TRACE_PPG, pulse);
        self.track(TRACE_EDA, eda_us);
        self.track(TRACE_GYRO, gyro_dps);
    }

    /// The SIGNALS numbers (per trace its low, then its high) and a fresh
    /// start for the next frame. A trace with no sample since the last frame
    /// holds its last value.
    fn take_signals(&mut self) -> [f32; TRACE_COUNT * 2] {
        let mut out = [0.0f32; TRACE_COUNT * 2];
        for trace in 0..TRACE_COUNT {
            let (low, high) = if self.low[trace] <= self.high[trace] {
                (self.low[trace], self.high[trace])
            } else {
                (self.last[trace], self.last[trace])
            };
            out[2 * trace] = low as f32;
            out[2 * trace + 1] = high as f32;
            self.low[trace] = f64::INFINITY;
            self.high[trace] = f64::NEG_INFINITY;
        }
        out
    }

    /// The RAW numbers, as `take_signals` makes the SIGNALS ones.
    fn take_raw(&mut self) -> [f32; EXG_COUNT * 2] {
        let mut out = [0.0f32; EXG_COUNT * 2];
        for k in 0..EXG_COUNT {
            let (low, high) = if self.raw_low[k] <= self.raw_high[k] {
                (self.raw_low[k], self.raw_high[k])
            } else {
                (self.raw_last[k], self.raw_last[k])
            };
            out[2 * k] = low as f32;
            out[2 * k + 1] = high as f32;
            self.raw_low[k] = f64::INFINITY;
            self.raw_high[k] = f64::NEG_INFINITY;
        }
        out
    }

    /// The QUALITY numbers for the block since the last call, or nothing
    /// while the block is too short to judge a channel by.
    fn take_quality(&mut self) -> Option<[f32; EXG_COUNT * QUALITY_FIELDS]> {
        if self.health[0].count < QUALITY_MIN_SAMPLES {
            return None;
        }
        let hum_measured = self.hum_measured;
        let mut out = [0.0f32; EXG_COUNT * QUALITY_FIELDS];
        for (k, health) in self.health.iter_mut().enumerate() {
            out[k * QUALITY_FIELDS..][..QUALITY_FIELDS]
                .copy_from_slice(&health.report(k, hum_measured));
            *health = Health::default();
        }
        Some(out)
    }
}

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

/// Packets in, 22 numbers out. No I/O and no clock of its own: time is the
/// count of samples pushed, so a test drives minutes of signal in a moment.
struct Pipeline {
    config: Config,
    samples: u64,
    primed: bool,
    /// The last packet's EXG values as it carried them, and as the outputs'
    /// filters were fed them: with the compensation mixed in (`Config::mix`).
    last_raw: [f64; 24],
    last_fed: [f64; 24],
    eeg: [EegChannel; EEG_COUNT],
    rls: [Rls; 2],
    /// The two references' last `RLS_TAPS` samples, newest first.
    reference: [[f64; RLS_TAPS]; 2],
    eog: [EogChannel; 2],
    blink: Blink,
    emg: [EmgChannel; 6],
    eda: Eda,
    pulse: Pulse,
    motion_dps: f64,
    battery: Option<u8>,
    last_aux: Option<u64>,
    aux_seen: u64,
    smooth: [OneEuro; OUTPUT_COUNT],
    last_output: Option<f64>,
    /// The signal page's tap; `None` while no page is watching.
    monitor: Option<Box<Monitor>>,
}

impl Pipeline {
    fn new(config: Config) -> Self {
        Pipeline {
            config,
            samples: 0,
            primed: false,
            last_raw: [0.0; 24],
            last_fed: [0.0; 24],
            eeg: [EegChannel::new(config.mains, config.band_hz(BAND_EEG)); EEG_COUNT],
            rls: [Rls::new(); 2],
            reference: [[0.0; RLS_TAPS]; 2],
            eog: std::array::from_fn(|_| {
                EogChannel::new(
                    config.mains,
                    config.band_hz(BAND_EEG),
                    config.band_hz(BAND_EOG),
                )
            }),
            blink: Blink::default(),
            emg: std::array::from_fn(|_| EmgChannel::new(config.mains, config.band_hz(BAND_EMG))),
            eda: Eda::new(config.band_hz(BAND_EDA)),
            pulse: Pulse::new(config.band_hz(BAND_PULSE)),
            motion_dps: 0.0,
            battery: None,
            last_aux: None,
            aux_seen: 0,
            smooth: [OneEuro::default(); OUTPUT_COUNT],
            last_output: None,
            monitor: None,
        }
    }

    /// A signal page began or stopped watching: the monitor is made, or
    /// dropped. Nothing else changes — no output reads it.
    fn watch(&mut self, watched: bool) {
        if watched != self.monitor.is_some() {
            self.monitor = watched.then(|| Box::new(Monitor::new(self.config)));
        }
    }

    /// Seconds of signal pushed so far.
    fn time(&self) -> f64 {
        self.samples as f64 / FS
    }

    /// Apply new settings. Only a change of mains, of a band or of what a
    /// channel is fed (its compensation, or the EEG mean one mixes in)
    /// touches filter state: the filters are redesigned or fed anew and
    /// settled on the last sample, as it reaches them under the NEW settings;
    /// everything else is read where the outputs are made. A signal monitor
    /// is made again when the mains moves (its hum band is designed for one),
    /// and its before-compensation traces when anything they copy changes.
    fn set_config(&mut self, config: Config) {
        let fed = config.mix(&self.last_raw);
        self.set_bands(config, &fed);
        self.set_comp(config, &fed);
        if config.mains != self.config.mains && self.monitor.is_some() {
            self.monitor = Some(Box::new(Monitor::new(config)));
        } else if let Some(monitor) = &mut self.monitor {
            if config.comp != self.config.comp || config.bands != self.config.bands {
                monitor.shadows(config, &self.last_raw);
            }
        }
        if config.mains != self.config.mains {
            for (i, channel) in self.eeg.iter_mut().enumerate() {
                channel.notch = mains_notch(config.mains, 1.0);
                channel.notch.prime(fed[EEG_FIRST_CHANNEL + i]);
            }
            for (channel, k) in self.eog.iter_mut().zip(EOG_CHANNELS) {
                channel.notch = mains_notch(config.mains, 1.0);
                channel.notch.prime(fed[k]);
            }
            for (channel, k) in self.emg.iter_mut().zip(EMG_CHANNELS) {
                channel.notch = [
                    mains_notch(config.mains, 1.0),
                    mains_notch(config.mains, 2.0),
                ];
                prime_chain(&mut channel.notch, fed[k]);
            }
        }
        self.last_fed = fed;
        self.config = config;
    }

    /// A channel now fed something else — its compensation changed, or the
    /// EEG mean it mixes in, when the sensors used changed — is settled on
    /// what it is fed now, so no step rings through its filters; one whose
    /// ROWS changed also learns its running range afresh (the old one was of
    /// another signal), as a band change does. The blink removal's recent
    /// references are cleared when an EOG channel is fed anew; its learnt
    /// weights stay.
    fn set_comp(&mut self, config: Config, fed: &[f64; EXG_COUNT]) {
        for (k, &x) in fed.iter().enumerate() {
            let rows_changed = config.comp[k] != self.config.comp[k];
            if !rows_changed && x.to_bits() == self.last_fed[k].to_bits() {
                continue;
            }
            self.settle_channel(k, x);
            if let Some(i) = EOG_CHANNELS.iter().position(|&e| e == k) {
                self.reference[i] = [0.0; RLS_TAPS];
                if rows_changed {
                    self.eog[i].tracker = Adaptive::new(EOG_FLOOR_UV);
                    if k == EOG_V_CHANNEL {
                        self.blink.primed = false;
                    }
                }
            } else if let Some(i) = EMG_CHANNELS.iter().position(|&e| e == k) {
                if rows_changed {
                    self.emg[i].tracker = Adaptive::new(EMG_FLOOR_UV);
                }
            }
        }
    }

    /// A group whose band changed gets its filters designed again, settled
    /// on the last sample as if it had always been that value (a notch
    /// passes a constant unchanged), and its running range starts afresh:
    /// the old one was learnt from another signal. Before the first sample
    /// `settle` does the settling.
    fn set_bands(&mut self, config: Config, fed: &[f64; EXG_COUNT]) {
        let changed = |group: usize| config.bands[group] != self.config.bands[group];
        if changed(BAND_EEG) {
            let (low, high) = config.band_hz(BAND_EEG);
            for (i, channel) in self.eeg.iter_mut().enumerate() {
                channel.band = eeg_band(low, high);
                let x = prime_chain(&mut channel.band, fed[EEG_FIRST_CHANNEL + i]);
                for bank in &mut channel.bands {
                    prime_chain(bank, x);
                }
            }
            // The blink filter's references go through the EEG band too.
            for (channel, k) in self.eog.iter_mut().zip(EOG_CHANNELS) {
                channel.reference = eeg_band(low, high);
                prime_chain(&mut channel.reference, fed[k]);
            }
            self.reference = [[0.0; RLS_TAPS]; 2];
        }
        if changed(BAND_EMG) {
            let (low, high) = config.band_hz(BAND_EMG);
            for (channel, k) in self.emg.iter_mut().zip(EMG_CHANNELS) {
                channel.band = band_pair(FS, low, high);
                prime_chain(&mut channel.band, fed[k]);
                channel.tracker = Adaptive::new(EMG_FLOOR_UV);
            }
        }
        if changed(BAND_EOG) {
            let (low, high) = config.band_hz(BAND_EOG);
            for (channel, k) in self.eog.iter_mut().zip(EOG_CHANNELS) {
                channel.filter = low_band(FS, low, high);
                channel.value = prime_chain(&mut channel.filter, fed[k]);
                channel.tracker = Adaptive::new(EOG_FLOOR_UV);
            }
            self.blink.primed = false;
        }
        if changed(BAND_EDA) {
            // Settled on the next sample, as at the start.
            self.eda = Eda::new(config.band_hz(BAND_EDA));
        }
        if changed(BAND_PULSE) {
            // The beats so far were found in another wave.
            self.pulse = Pulse::new(config.band_hz(BAND_PULSE));
        }
    }

    /// The stream broke off and is back: settle on the next sample as on the
    /// first, and time the pulse afresh (the gap is not on this clock). The
    /// running ranges and the band powers stay.
    fn rejoin(&mut self) {
        self.primed = false;
        self.blink.primed = false;
        self.eda.primed = false;
        self.pulse = Pulse::new(self.config.band_hz(BAND_PULSE));
        self.last_aux = None;
        if self.monitor.is_some() {
            self.monitor = Some(Box::new(Monitor::new(self.config)));
        }
    }

    /// Settle every EXG chain on one sample, as if it had always been that
    /// value: electrode offsets are large and the high-passes slow.
    fn settle(&mut self, exg: &[f64; 24]) {
        for (k, x) in exg.iter().enumerate() {
            self.settle_channel(k, *x);
        }
        self.reference = [[0.0; RLS_TAPS]; 2];
        self.primed = true;
    }

    /// Settle EXG channel `k`'s chains on `x` (X1–X6 have none here).
    fn settle_channel(&mut self, k: usize, x: f64) {
        if let Some(channel) = k
            .checked_sub(EEG_FIRST_CHANNEL)
            .and_then(|i| self.eeg.get_mut(i))
        {
            let x = channel.notch.prime(x);
            let band = prime_chain(&mut channel.band, x);
            for bank in &mut channel.bands {
                prime_chain(bank, band);
            }
        } else if let Some(i) = EOG_CHANNELS.iter().position(|&e| e == k) {
            let channel = &mut self.eog[i];
            let x = channel.notch.prime(x);
            prime_chain(&mut channel.reference, x);
            channel.value = prime_chain(&mut channel.filter, x);
        } else if let Some(i) = EMG_CHANNELS.iter().position(|&e| e == k) {
            let channel = &mut self.emg[i];
            let x = prime_chain(&mut channel.notch, x);
            prime_chain(&mut channel.band, x);
        }
    }

    fn push_packet(&mut self, packet: &Packet) {
        let t = self.time();
        let mut raw = packet.exg_uv;
        for value in &mut raw {
            if !value.is_finite() {
                *value = 0.0;
            }
        }
        // What the outputs' filters are fed: the compensation mixed in. The
        // Raw traces and the channel health read the packet as it came.
        let exg = self.config.mix(&raw);
        if !self.primed {
            self.settle(&exg);
        }
        self.last_raw = raw;
        self.last_fed = exg;
        if let Some(monitor) = &mut self.monitor {
            if monitor.fresh {
                monitor.settle(&raw);
            }
        }
        let track = self.samples % (FS as u64 / TRACK_HZ as u64) == 0;

        // EOG first: its band-passed copies are the blink filter's references.
        for (i, k) in EOG_CHANNELS.into_iter().enumerate() {
            let channel = &mut self.eog[i];
            let x = channel.notch.step(exg[k]);
            let reference = run_chain(&mut channel.reference, x);
            self.reference[i] = [reference, self.reference[i][0], self.reference[i][1]];
            channel.value = run_chain(&mut channel.filter, x);
            if track {
                channel.tracker.push(channel.value);
            }
            if let Some(monitor) = &mut self.monitor {
                monitor.eog(i, k, raw[k], channel.value);
                if let Some(before) = monitor.shadow_step(k, raw[k]) {
                    monitor.track_before(k, before);
                }
            }
        }
        self.blink.push(self.eog[1].value, t);

        // A left-out EOG channel is no reference: its taps stay 0 (the filter
        // starts P over while a reference is silent, so this cannot overflow).
        let mut u = [0.0; RLS_WEIGHTS];
        if self.config.uses(EOG_H_CHANNEL) {
            u[..RLS_TAPS].copy_from_slice(&self.reference[0]);
        }
        if self.config.uses(EOG_V_CHANNEL) {
            u[RLS_TAPS..].copy_from_slice(&self.reference[1]);
        }
        let smooth = pole(FS, 1.0);
        let blink_removed = self.config.eeg_filter == EegFilter::BandBlink;
        for (i, channel) in self.eeg.iter_mut().enumerate() {
            let x = channel.notch.step(exg[EEG_FIRST_CHANNEL + i]);
            let band = run_chain(&mut channel.band, x);
            // F1 and F2 only. The filter always adapts, so switching it in
            // has no cold start. `removed` is what it took off, which the
            // before-compensation trace takes off too.
            let (signal, removed) = match self.rls.get_mut(i) {
                Some(rls) => {
                    let cleaned = rls.step(band, &u);
                    if blink_removed {
                        (cleaned, band - cleaned)
                    } else {
                        (band, 0.0)
                    }
                }
                None => (band, 0.0),
            };
            if let Some(monitor) = &mut self.monitor {
                let k = EEG_FIRST_CHANNEL + i;
                monitor.exg(k, raw[k], signal);
                if let Some(before) = monitor.shadow_step(k, raw[k]) {
                    monitor.track_before(k, before - removed);
                }
            }
            for (power, bank) in channel.power.iter_mut().zip(channel.bands.iter_mut()) {
                let y = run_chain(bank, signal);
                *power += smooth * (y * y - *power);
                if !power.is_finite() {
                    *power = 0.0;
                }
            }
        }

        for (channel, k) in self.emg.iter_mut().zip(EMG_CHANNELS) {
            channel.push(exg[k]);
            if track {
                channel.tracker.push(channel.envelope);
            }
            if let Some(monitor) = &mut self.monitor {
                monitor.exg(k, raw[k], channel.filtered);
                if let Some(before) = monitor.shadow_step(k, raw[k]) {
                    monitor.track_before(k, before);
                }
            }
        }
        if let Some(monitor) = &mut self.monitor {
            monitor.extras(&raw);
        }

        if let Some(aux) = &packet.aux {
            // The counter is a byte, and 256 is no multiple of 5: counters 255
            // and 0 both carry auxiliary data, one packet apart. The second
            // is skipped so these 50 Hz filters see an even rate.
            let spaced = self.last_aux.map_or(true, |last| self.samples - last >= 3);
            if spaced {
                self.last_aux = Some(self.samples);
                self.push_aux(aux, t);
            }
        }
        self.samples += 1;
    }

    fn push_aux(&mut self, aux: &Aux, t: f64) {
        let track = self.aux_seen % (AUX_FS as u64 / TRACK_HZ as u64) == 0;
        self.aux_seen += 1;
        self.battery = Some(aux.battery.min(100));
        self.eda.push(aux.eda_us, track);
        self.pulse.push(f64::from(aux.ppg_ir), t);
        let [x, y, z] = aux.gyro_dps;
        let magnitude = (x * x + y * y + z * z).sqrt();
        if magnitude.is_finite() {
            self.motion_dps = magnitude;
        }
        if let Some(monitor) = &mut self.monitor {
            monitor.aux(self.pulse.y[2], self.eda.level, self.motion_dps);
        }
    }

    /// The 22 outputs at `now` (seconds on `time()`'s clock; the caller may
    /// run a little ahead of the last sample so pulses decay between packets).
    fn outputs(&mut self, now: f64) -> [f32; OUTPUT_COUNT] {
        let unit = self.config.range == Range::Unit;
        let mut out = [0.0f64; OUTPUT_COUNT];

        // The band powers average over the region's electrodes that are used;
        // with none, every band reads 0.
        let config = self.config;
        let used = |channel: &&usize| config.uses(EEG_FIRST_CHANNEL + **channel);
        let region = self.config.eeg_region.channels();
        let count = region.iter().filter(used).count();
        let mut power = [0.0; 5];
        for &channel in region.iter().filter(used) {
            for (sum, value) in power.iter_mut().zip(self.eeg[channel].power) {
                *sum += value / count as f64;
            }
        }
        let total: f64 = power.iter().sum();
        for (band, value) in power.iter().enumerate() {
            out[OUT_BAND0 + band] = if !unit {
                *value
            } else if total > 1e-12 {
                value / total
            } else {
                0.0
            };
        }
        // Engagement: beta over alpha plus theta (Pope, Bogart and Bartolome
        // 1995), squashed into 0–1 for the unit range.
        let slow = power[1] + power[2];
        let ratio = if slow > 1e-12 { power[3] / slow } else { 0.0 };
        out[OUT_ENGAGEMENT] = if unit { ratio / (1.0 + ratio) } else { ratio };

        let mut strongest = 0.0f64;
        for (i, channel) in self.emg.iter().enumerate() {
            if !config.uses(EMG_CHANNELS[i]) {
                continue;
            }
            let value = match self.config.emg_mode {
                EmgMode::OnOff => f64::from(u8::from(channel.on)),
                EmgMode::Envelope if unit => channel.tracker.unit(channel.envelope),
                EmgMode::Envelope => channel.envelope,
            };
            out[OUT_EMG1 + i] = value;
            strongest = strongest.max(value);
        }
        out[OUT_EMG] = strongest;

        if config.uses(EOG_V_CHANNEL) {
            out[OUT_BLINK] = pulse_value(self.blink.last_fire, now);
        }
        for ((slot, channel), k) in [OUT_EOG_H, OUT_EOG_V]
            .into_iter()
            .zip(&self.eog)
            .zip(EOG_CHANNELS)
        {
            out[slot] = if !config.uses(k) {
                0.0
            } else if unit {
                channel.tracker.centred(channel.value)
            } else if channel.tracker.ready {
                channel.value - channel.tracker.mid()
            } else {
                0.0
            };
        }

        out[OUT_EDA_LEVEL] = if !config.uses(TRACE_EDA) {
            0.0
        } else if unit {
            self.eda.level_tracker.unit(self.eda.level)
        } else {
            self.eda.level
        };
        out[OUT_EDA_RESPONSE] = if !config.uses(TRACE_EDA) {
            0.0
        } else if unit {
            self.eda.response_tracker.unit(self.eda.response)
        } else {
            self.eda.response
        };

        let pulse_used = config.uses(TRACE_PPG);
        if let Some(interval) = self.pulse.interval(now).filter(|_| pulse_used) {
            let bpm = 60.0 / interval;
            out[OUT_HR] = if unit { hr_unit(bpm) } else { bpm };
            if let Some(last) = self.pulse.last_peak {
                out[OUT_BEAT_PHASE] = ((now - last) / interval).clamp(0.0, 1.0);
            }
        }
        let pulse_live = self
            .pulse
            .last_peak
            .is_some_and(|last| now - last <= BEAT_LOST_S);
        if pulse_live && pulse_used {
            out[OUT_BEAT] = pulse_value(self.pulse.fired_at, now);
        }

        out[OUT_MOTION] = if !config.uses(TRACE_GYRO) {
            0.0
        } else if unit {
            motion_unit(self.motion_dps)
        } else {
            self.motion_dps
        };

        // Smoothing last. The three event outputs keep their edges: a
        // smoothed ramp would be dragged back across its own wrap.
        let dt = self
            .last_output
            .map_or(1.0 / 60.0, |last| (now - last).clamp(0.001, 0.5));
        self.last_output = Some(now);
        let preset = self.config.smoothing.preset();
        let mut values = [0.0f32; OUTPUT_COUNT];
        for (i, value) in out.iter().enumerate() {
            let mut v = if value.is_finite() { *value } else { 0.0 };
            if unit {
                v = clamp01(v);
            }
            if !matches!(i, OUT_BLINK | OUT_BEAT | OUT_BEAT_PHASE) {
                v = self.smooth[i].step(v, dt, preset);
            }
            if unit {
                v = clamp01(v);
            }
            let narrow = v as f32;
            values[i] = if narrow.is_finite() { narrow } else { 0.0 };
        }
        values
    }
}

// ---------------------------------------------------------------------------
// The simulated source
// ---------------------------------------------------------------------------

/// A deterministic headset: every packet is a function of its index and a
/// fixed-seed generator, and is REAL wire bytes, so the parser and the
/// pipeline above run exactly as they do on a device.
struct Simulator {
    n: u64,
    seed: u32,
}

const SIMULATED_BATTERY: u8 = 87;
const SIMULATED_BPM: f64 = 72.0;
/// The amplitude of the 50 Hz hum, in microvolts, on a channel whose electrode
/// sits well and on one that picks the mains up.
///
/// The simulated headset is WORN WELL, with one example of each trouble the
/// signal window can name and that costs no output its signal: the last EEG
/// channel (Pz) and the last EMG channel (EMG 6) hum, so the notch has
/// something to take out; X5 is switched off; X6 has no contact. Every other
/// channel reads OK. (No channel is "noisy": that would spoil an EEG output.)
const SIMULATED_HUM_UV: f64 = 0.5;
const SIMULATED_LOUD_HUM_UV: f64 = 60.0;
/// X1–X6 in order: the simulated X5 and X6.
const SIMULATED_FLAT_CHANNEL: usize = EXTRA_FIRST_CHANNEL + 4;
const SIMULATED_RAILED_CHANNEL: usize = EXTRA_FIRST_CHANNEL + 5;

impl Simulator {
    fn new() -> Self {
        Simulator {
            n: 0,
            seed: 0x2545_F491,
        }
    }

    /// Uniform in -1..1 (a linear congruential generator; no clock, no crate).
    fn noise(&mut self) -> f64 {
        self.seed = self
            .seed
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        f64::from(self.seed >> 8) / f64::from(1u32 << 23) - 1.0
    }

    fn exg(&mut self, t: f64) -> [f64; 24] {
        let wave = |hz: f64, phase: f64| (2.0 * PI * hz * t + phase).sin();
        // A blink every 4 s on the vertical EOG, leaking into the frontal EEG.
        let since_blink = t % 4.0 - 0.2;
        let blink = 180.0 * (-(since_blink / 0.07).powi(2)).exp();
        // A slow left-right gaze on the horizontal EOG.
        let gaze = if (t / 3.0) as u64 % 2 == 0 {
            60.0
        } else {
            -60.0
        };
        // A muscle burst of 0.6 s every 3 s, each on the next EMG channel.
        let burst = (t / 3.0) as usize % EMG_CHANNELS.len();
        let bursting = t % 3.0 < 0.6;
        let hum = wave(50.0, 0.3);
        let mains = SIMULATED_HUM_UV * hum;
        let loud_mains = SIMULATED_LOUD_HUM_UV * hum;

        let mut uv = [0.0; 24];
        for (i, k) in EMG_CHANNELS.into_iter().enumerate() {
            let amplitude = if bursting && i == burst { 60.0 } else { 2.0 };
            let mains = if i == EMG_CHANNELS.len() - 1 {
                loud_mains
            } else {
                mains
            };
            uv[k] = 300.0 * (i as f64 + 1.0) + amplitude * self.noise() + mains;
        }
        uv[EOG_H_CHANNEL] = -1500.0 + gaze + 3.0 * self.noise() + mains;
        uv[EOG_V_CHANNEL] = 2200.0 + blink + 3.0 * self.noise() + mains;
        for (i, value) in uv[EEG_FIRST_CHANNEL..][..EEG_COUNT].iter_mut().enumerate() {
            let phase = i as f64 * 0.4;
            // Alpha is the strongest rhythm, most of all over the back.
            let back = if (4..8).contains(&i) { 1.4 } else { 1.0 };
            let alpha = 10.0 * back * (0.7 + 0.3 * wave(0.1, 0.0)) * wave(10.0, phase);
            let rest = 3.0 * wave(2.0, phase)
                + 2.5 * wave(6.0, phase)
                + 2.0 * wave(20.0, phase)
                + wave(35.0, phase);
            let ocular = match i {
                0 => 0.25 * blink + 0.1 * gaze,
                1 => 0.25 * blink - 0.1 * gaze,
                _ => 0.0,
            };
            let offset = 2000.0 * (i as f64 - 4.5);
            let mains = if i == EEG_COUNT - 1 {
                loud_mains
            } else {
                mains
            };
            *value = offset + alpha + rest + ocular + 2.0 * self.noise() + mains;
        }
        for value in &mut uv[EXTRA_FIRST_CHANNEL..] {
            *value = self.noise();
        }
        uv[SIMULATED_FLAT_CHANNEL] = 0.0;
        uv[SIMULATED_RAILED_CHANNEL] = 0.95 * rail_uv(SIMULATED_RAILED_CHANNEL);
        uv
    }

    fn packet(&mut self) -> [u8; PACKET_BYTES] {
        let t = self.n as f64 / FS;
        let counter = (self.n % 256) as u8;
        let exg = self.exg(t);
        let mut b = [0u8; PACKET_BYTES];
        b[0] = counter;
        for (k, uv) in exg.iter().enumerate() {
            let raw = (uv / exg_scale(k)).round().clamp(-8_388_607.0, 8_388_607.0) as i32;
            b[5 + 3 * k..8 + 3 * k].copy_from_slice(&raw.to_be_bytes()[1..]);
        }
        b[88..96].copy_from_slice(&(self.n * 4000).to_le_bytes());
        if counter % 5 == 0 {
            // Skin conductance: a tonic level and a response every 15 s.
            let since = t % 15.0 - 1.0;
            let response = if since > 0.0 {
                0.6 * (-since / 4.0).exp() * (1.0 - (-since / 0.7).exp())
            } else {
                0.0
            };
            let us = 4.0 + 0.2 * (2.0 * PI * t / 120.0).sin() + response;
            let volts = (1_000_000.0 / us + EDA_COEFFICIENT_2) / EDA_COEFFICIENT_1;
            b[1..5].copy_from_slice(&(volts as f32).to_le_bytes());
            b[77] = SIMULATED_BATTERY;
            b[78..80].copy_from_slice(&3312u16.to_le_bytes());
            let beat = 2.0 * PI * SIMULATED_BPM / 60.0 * t;
            let pulse = beat.sin() + 0.3 * (2.0 * beat + 0.5).sin();
            let red = (60_000.0 + 500.0 * pulse + 5.0 * self.noise()) as i32;
            let infrared = (100_000.0 + 800.0 * pulse + 5.0 * self.noise()) as i32;
            b[80..84].copy_from_slice(&red.to_le_bytes());
            b[84..88].copy_from_slice(&infrared.to_le_bytes());
            let count =
                |value: f64, full: f64| ((value * 65_535.0 / full).round() as i16).to_le_bytes();
            b[96..98].copy_from_slice(&count(0.0, 8.0));
            b[98..100].copy_from_slice(&count(0.0, 8.0));
            b[100..102].copy_from_slice(&count(1.0, 8.0));
            b[102..104].copy_from_slice(&count(20.0 * (2.0 * PI * 0.3 * t).sin(), 1000.0));
            b[104..106].copy_from_slice(&count(10.0 * (2.0 * PI * 0.2 * t + 1.0).sin(), 1000.0));
            b[106..108].copy_from_slice(&count(5.0, 1000.0));
        }
        self.n += 1;
        b
    }

    fn datagram(&mut self, packets: usize) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(packets * PACKET_BYTES);
        for _ in 0..packets {
            bytes.extend_from_slice(&self.packet());
        }
        bytes
    }
}

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

fn state_frame(state: u8, pps: f32, battery: f32) -> Vec<u8> {
    let mut frame = Vec::with_capacity(10);
    frame.push(FRAME_STATE);
    frame.push(state);
    frame.extend_from_slice(&pps.to_le_bytes());
    frame.extend_from_slice(&battery.to_le_bytes());
    frame
}

fn values_frame(values: &[f32; OUTPUT_COUNT]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(VALUES_FRAME_BYTES);
    frame.push(FRAME_VALUES);
    for value in values {
        let value = if value.is_finite() { *value } else { 0.0 };
        frame.extend_from_slice(&value.to_le_bytes());
    }
    frame
}

fn end_frame(reason: u8) -> Vec<u8> {
    vec![FRAME_END, reason]
}

/// A tag and `numbers` as f32 LE. What is no number crosses as 0.
fn numbers_frame(tag: u8, numbers: &[f32]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(1 + numbers.len() * 4);
    frame.push(tag);
    for value in numbers {
        let value = if value.is_finite() { *value } else { 0.0 };
        frame.extend_from_slice(&value.to_le_bytes());
    }
    frame
}

fn signals_frame(ranges: &[f32; TRACE_COUNT * 2]) -> Vec<u8> {
    let frame = numbers_frame(FRAME_SIGNALS, ranges);
    debug_assert_eq!(frame.len(), SIGNALS_FRAME_BYTES);
    frame
}

fn quality_frame(fields: &[f32; EXG_COUNT * QUALITY_FIELDS]) -> Vec<u8> {
    let frame = numbers_frame(FRAME_QUALITY, fields);
    debug_assert_eq!(frame.len(), QUALITY_FRAME_BYTES);
    frame
}

fn raw_frame(ranges: &[f32; EXG_COUNT * 2]) -> Vec<u8> {
    let frame = numbers_frame(FRAME_RAW, ranges);
    debug_assert_eq!(frame.len(), RAW_FRAME_BYTES);
    frame
}

fn before_frame(ranges: &[f32; EXG_COUNT * 2]) -> Vec<u8> {
    let frame = numbers_frame(FRAME_BEFORE, ranges);
    debug_assert_eq!(frame.len(), BEFORE_FRAME_BYTES);
    frame
}

/// The settings a session runs under, as the signal page shows them.
fn config_frame(source: Source, config: Config) -> Vec<u8> {
    let mut frame = Vec::with_capacity(CONFIG_FRAME_BYTES);
    frame.push(FRAME_CONFIG);
    frame.push(source as u8);
    frame.extend_from_slice(&config.indices());
    frame.extend_from_slice(&config.shown.to_le_bytes());
    frame.extend_from_slice(&config.wired.to_le_bytes());
    frame.extend_from_slice(&config.sensors_off.to_le_bytes());
    for [low, high] in config.bands {
        frame.extend_from_slice(&low.to_le_bytes());
        frame.extend_from_slice(&high.to_le_bytes());
    }
    for row in config.comp.iter().flatten() {
        frame.push(row.source);
        frame.extend_from_slice(&row.percent.to_le_bytes());
    }
    debug_assert_eq!(frame.len(), CONFIG_FRAME_BYTES);
    frame
}

/// The signal page's request, on its way to the webview: its bytes as
/// `valid_ask` passed them, behind the tag.
fn setting_frame(ask: &[u8]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(1 + MAX_ASK_BYTES);
    frame.push(FRAME_SETTING);
    frame.extend_from_slice(ask);
    frame
}

/// Where frames go: the webview's channel, or a test's list. False means the
/// receiver is gone.
type Sink = Box<dyn FnMut(Vec<u8>) -> bool + Send>;

/// A session's line to the signal page (galea_view.rs).
struct PageTap {
    hub: Arc<Hub>,
    /// This session's number at the hub, which passes on only the frames of
    /// the session begun last: a replaced one may still be ending.
    session: u64,
    source: Source,
    /// The settings the page was last told.
    told: Option<Config>,
}

struct Emitter {
    sink: Sink,
    /// False once the sink refused a frame: the webview is gone.
    alive: bool,
    /// `None` for a session that never ran (ended before its thread), and in
    /// the tests that watch the channel alone.
    tap: Option<PageTap>,
}

impl Emitter {
    /// To the webview, and to the signal page.
    fn send(&mut self, frame: Vec<u8>) {
        if let Some(tap) = &self.tap {
            tap.hub.publish(tap.session, &frame);
        }
        if self.alive && !(self.sink)(frame) {
            self.alive = false;
        }
    }

    /// To the signal page alone.
    fn show(&mut self, frame: Vec<u8>) {
        if let Some(tap) = &self.tap {
            tap.hub.publish(tap.session, &frame);
        }
    }

    /// Whether a signal page is open: only then is its monitor worth making.
    fn watched(&self) -> bool {
        self.tap.as_ref().is_some_and(|tap| tap.hub.watched())
    }

    /// Tell the signal page the settings, when they are not the ones it was
    /// told last.
    fn config(&mut self, config: Config) {
        if let Some(tap) = &mut self.tap {
            if tap.told != Some(config) {
                tap.told = Some(config);
                tap.hub
                    .publish(tap.session, &config_frame(tap.source, config));
            }
        }
    }

    /// Hand the webview what the signal page asked for: one SETTING frame
    /// each, on the channel alone. The webview decides (it holds the node);
    /// nothing here changes a setting.
    fn settings(&mut self) {
        let Some(tap) = &self.tap else {
            return;
        };
        for ask in tap.hub.take_asks(tap.session) {
            if self.alive && !(self.sink)(setting_frame(&ask)) {
                self.alive = false;
            }
        }
    }

    fn state(&mut self, state: u8, pps: f32, battery: Option<u8>) {
        self.send(state_frame(state, pps, battery.map_or(-1.0, f32::from)));
    }

    fn zeros(&mut self) {
        self.send(values_frame(&[0.0; OUTPUT_COUNT]));
    }
}

// ---------------------------------------------------------------------------
// The session
// ---------------------------------------------------------------------------

/// How long each wait may take.
#[derive(Clone, Copy, Debug)]
struct Timing {
    /// For one datagram while waiting for an ack (BrainFlow's socket timeout).
    ack: Duration,
    /// For the answer to one `F4444444`.
    clock: Duration,
    /// For the first data after `b`.
    first_data: Duration,
    /// Between data datagrams once streaming.
    silence: Duration,
    /// For the headset to fall quiet after `s`.
    drain: Duration,
    /// For discovery, replies and probes together.
    discover: Duration,
}

const TIMING: Timing = Timing {
    ack: Duration::from_secs(2),
    clock: Duration::from_secs(2),
    first_data: Duration::from_secs(3),
    silence: Duration::from_secs(2),
    drain: Duration::from_millis(300),
    discover: Duration::from_secs(5),
};

/// Sleep between polls of a non-blocking socket and of the stop flag.
const POLL: Duration = Duration::from_millis(2);
/// The VALUES frame rate.
const FRAME_INTERVAL: Duration = Duration::from_micros(16_667);
const STATE_INTERVAL: Duration = Duration::from_secs(1);
/// How far the output clock may run ahead of the last sample.
const MAX_LEAD_S: f64 = 0.25;
/// A pause in the data longer than this is a break: the filters settle anew.
const REJOIN_GAP: Duration = Duration::from_secs(1);
/// How long a stop waits for the session thread: it sent `s` within a poll
/// of the flag, and this covers every repeat of it (the last leaves after
/// two drains) though not the last drain itself.
const STOP_WAIT: Duration = Duration::from_millis(700);
/// A stop for a session that has not started yet is remembered this long.
const EARLY_STOP_TTL: Duration = Duration::from_secs(10);
/// A start this soon after a page load was sent by the page that went.
const RELOAD_GUARD: Duration = Duration::from_millis(250);
/// Larger than the largest legal datagram (2850 bytes), so an oversized one
/// is seen as oversized instead of being cut to a legal length.
const RECEIVE_BYTES: usize = 4096;
/// Datagrams read in one turn, so a flood cannot starve the stop flag.
const RECEIVE_BURST: usize = 64;
/// BrainFlow's bound on stream datagrams skipped while waiting for an ack.
const ACK_ATTEMPTS: usize = 25;
/// The most times one stop says `s`: UDP may lose the first.
const STOP_SENDS: usize = 3;
/// A drain ended quiet when no data arrived in this last stretch of it.
const QUIET_TAIL: Duration = Duration::from_millis(60);

/// What the commands and the session thread share.
struct Control {
    stop: AtomicBool,
    /// The END reason a stop asks for (`END_STOPPED` or `END_REPLACED`).
    reason: AtomicU8,
    config: Mutex<Config>,
    version: AtomicU32,
}

impl Control {
    fn new(config: Config) -> Self {
        Control {
            stop: AtomicBool::new(false),
            reason: AtomicU8::new(END_STOPPED),
            config: Mutex::new(config),
            version: AtomicU32::new(0),
        }
    }

    fn stopping(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
    }

    fn reason(&self) -> u8 {
        self.reason.load(Ordering::SeqCst)
    }

    fn config(&self) -> Config {
        *self.config.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn set_config(&self, config: Config) {
        *self.config.lock().unwrap_or_else(PoisonError::into_inner) = config;
        self.version.fetch_add(1, Ordering::SeqCst);
    }
}

/// From a discovery reply and the address it came from to the address to
/// probe, or nothing.
type Accept<'a> = &'a dyn Fn(&[u8], SocketAddr) -> Option<SocketAddr>;

/// A test's own `Accept`, sent to the session thread.
#[cfg(test)]
type AcceptBox = Box<dyn Fn(&[u8], SocketAddr) -> Option<SocketAddr> + Send>;

/// What a session reads from.
enum Job {
    Simulated,
    /// The address as the webview typed it; empty means discover.
    Device(String),
    /// Tests only: a fake device on loopback, with short waits.
    #[cfg(test)]
    Loopback(SocketAddr, Timing),
    /// Tests only: discovery against fake responders on loopback.
    #[cfg(test)]
    Search(Vec<SocketAddr>, AcceptBox, Timing),
}

impl Job {
    /// The source the signal page names: a fake device is a device.
    fn source(&self) -> Source {
        match self {
            Job::Simulated => Source::Simulated,
            _ => Source::Galea,
        }
    }
}

/// The pipeline plus the bookkeeping both sources share.
struct Stream {
    pipeline: Pipeline,
    version: u32,
    last_packet: Option<Instant>,
    counted: u32,
    counted_since: Instant,
    pps: f32,
    next_frame: Instant,
    next_state: Instant,
    /// The last VALUES sent and the STATE ticks so far: the trace's summary.
    last_values: [f32; OUTPUT_COUNT],
    state_ticks: u32,
}

/// How often the trace sums a stream up, in STATE ticks (seconds).
const TRACE_EVERY_TICKS: u32 = 5;

/// The outputs as `name=value` pairs, for the trace: the app's own numbers.
fn values_words(values: &[f32; OUTPUT_COUNT]) -> String {
    OUTPUTS
        .iter()
        .zip(values)
        .map(|(name, value)| format!("{name}={value:.3}"))
        .collect::<Vec<_>>()
        .join(" ")
}

impl Stream {
    fn new(control: &Control, now: Instant) -> Self {
        Stream {
            pipeline: Pipeline::new(control.config()),
            version: control.version.load(Ordering::SeqCst),
            last_packet: None,
            counted: 0,
            counted_since: now,
            pps: 0.0,
            next_frame: now,
            next_state: now + STATE_INTERVAL,
            last_values: [0.0; OUTPUT_COUNT],
            state_ticks: 0,
        }
    }

    /// Feed one datagram; false when it is not data.
    fn datagram(&mut self, bytes: &[u8], now: Instant) -> bool {
        let Some(packets) = parse_datagram(bytes) else {
            return false;
        };
        if self
            .last_packet
            .is_some_and(|at| now.saturating_duration_since(at) > REJOIN_GAP)
        {
            self.pipeline.rejoin();
        }
        for packet in &packets {
            self.pipeline.push_packet(packet);
        }
        self.counted += packets.len() as u32;
        self.last_packet = Some(now);
        true
    }

    /// Take the newest settings, follow the signal page (its monitor exists
    /// while one is open; what it asked for goes to the webview) and tell
    /// it the settings in force.
    fn sync(&mut self, control: &Control, emitter: &mut Emitter) {
        let version = control.version.load(Ordering::SeqCst);
        if version != self.version {
            self.version = version;
            self.pipeline.set_config(control.config());
        }
        self.pipeline.watch(emitter.watched());
        emitter.config(self.pipeline.config);
        emitter.settings();
    }

    /// Send what is due: a VALUES frame every `FRAME_INTERVAL` while
    /// `streaming`, a STATE frame every second — and, for an open signal
    /// page, a SIGNALS and a RAW frame behind each VALUES and a QUALITY
    /// frame behind each STATE.
    fn emit(&mut self, state: u8, streaming: bool, now: Instant, emitter: &mut Emitter) {
        if streaming && now >= self.next_frame {
            let lead = self.last_packet.map_or(0.0, |at| {
                now.saturating_duration_since(at)
                    .as_secs_f64()
                    .min(MAX_LEAD_S)
            });
            let values = self.pipeline.outputs(self.pipeline.time() + lead);
            emitter.send(values_frame(&values));
            self.last_values = values;
            if let Some(monitor) = &mut self.pipeline.monitor {
                emitter.show(signals_frame(&monitor.take_signals()));
                emitter.show(raw_frame(&monitor.take_raw()));
                if let Some(before) = monitor.take_before() {
                    emitter.show(before_frame(&before));
                }
            }
            // On time: keep the beat. Late: the next one is a whole interval
            // from now, not straight away.
            let next = self.next_frame + FRAME_INTERVAL;
            self.next_frame = if next > now {
                next
            } else {
                now + FRAME_INTERVAL
            };
        }
        if now >= self.next_state {
            let elapsed = now
                .saturating_duration_since(self.counted_since)
                .as_secs_f32();
            self.pps = if elapsed > 0.0 {
                self.counted as f32 / elapsed
            } else {
                0.0
            };
            self.counted = 0;
            self.counted_since = now;
            emitter.state(state, self.pps, self.pipeline.battery);
            if streaming {
                let quality = self
                    .pipeline
                    .monitor
                    .as_mut()
                    .and_then(|monitor| monitor.take_quality());
                if let Some(quality) = quality {
                    emitter.show(quality_frame(&quality));
                }
            }
            self.next_state = now + STATE_INTERVAL;
            self.state_ticks += 1;
            if streaming && self.state_ticks % TRACE_EVERY_TICKS == 0 {
                trace!(
                    "stream: {:.0} packets/s, battery {}",
                    self.pps,
                    self.pipeline
                        .battery
                        .map_or("unknown".to_string(), |b| b.to_string())
                );
                trace!("values: {}", values_words(&self.last_values));
            }
        }
    }
}

/// The session thread's whole life: run the source, then exactly one END.
fn run_session(job: Job, control: &Control, emitter: &mut Emitter) {
    emitter.config(control.config());
    let reason = match job {
        Job::Simulated => {
            trace!("start: the simulated source (no network is used)");
            simulated_session(control, emitter)
        }
        Job::Device(ip) if ip.is_empty() => {
            trace!("start: the headset, no address typed, so searching for it");
            let targets: Vec<SocketAddr> = SEARCH_TARGETS
                .iter()
                .map(|ip| SocketAddr::new(IpAddr::V4(*ip), SSDP_PORT))
                .collect();
            search_session(&targets, &headset_address, &TIMING, control, emitter)
        }
        Job::Device(ip) => match parse_device_ip(&ip) {
            Some(ip) => {
                let address = SocketAddr::new(IpAddr::V4(ip), DEVICE_PORT);
                device_session(Link::Address(address), &TIMING, control, emitter)
            }
            // Refused before any socket exists.
            None => END_BAD_ADDRESS,
        },
        #[cfg(test)]
        Job::Loopback(address, timing) => {
            device_session(Link::Address(address), &timing, control, emitter)
        }
        #[cfg(test)]
        Job::Search(targets, accept, timing) => {
            search_session(&targets, &*accept, &timing, control, emitter)
        }
    };
    trace!("end: {}", end_words(reason));
    emitter.send(end_frame(reason));
}

/// An END reason in the trace's words.
fn end_words(reason: u8) -> &'static str {
    match reason {
        END_STOPPED => "stopped by the app",
        END_BAD_ADDRESS => "bad address",
        END_NOT_FOUND => "no headset answered",
        END_NOT_READY => "the headset answered but did not finish the handshake",
        END_SOCKET => "the network could not be used",
        END_REPLACED => "replaced by a newer session",
        _ => "unknown",
    }
}

fn simulated_session(control: &Control, emitter: &mut Emitter) -> u8 {
    let mut simulator = Simulator::new();
    let mut stream = Stream::new(control, Instant::now());
    emitter.state(STATE_STREAMING, 0.0, None);
    // Five packets every 20 ms, as a headset batches them.
    let batch = Duration::from_millis(20);
    let mut due = Instant::now();
    while !control.stopping() && emitter.alive {
        let now = Instant::now();
        let mut budget = 50;
        while now >= due && budget > 0 {
            stream.datagram(&simulator.datagram(5), now);
            due += batch;
            budget -= 1;
        }
        if now > due {
            // The machine slept: do not replay the gap.
            due = now;
        }
        stream.sync(control, emitter);
        stream.emit(STATE_STREAMING, true, now, emitter);
        thread::sleep(POLL);
    }
    emitter.zeros();
    control.reason()
}

/// How a device session reaches its headset.
enum Link {
    Address(SocketAddr),
    /// Discovery's socket: `d` was already sent on it and acknowledged.
    Acked(UdpSocket),
}

fn open_device_socket(address: SocketAddr) -> Option<UdpSocket> {
    let opened = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).and_then(|socket| {
        socket.connect(address)?;
        socket.set_nonblocking(true)?;
        Ok(socket)
    });
    if let Err(e) = &opened {
        trace!("the socket could not be opened ({:?})", e.kind());
    }
    opened.ok()
}

/// Send one command. False only for an error that says the network itself
/// is out of reach.
fn send_command(socket: &UdpSocket, command: &[u8]) -> bool {
    for _ in 0..3 {
        match socket.send(command) {
            Ok(_) => return true,
            Err(e) => match e.kind() {
                // An ICMP "port unreachable" for an EARLIER datagram is
                // reported by the next call, which it uses up — THIS
                // datagram was not sent, so it is sent again.
                ErrorKind::ConnectionRefused | ErrorKind::ConnectionReset => {
                    trace!("an earlier command was refused: nothing listens on that port");
                }
                ErrorKind::WouldBlock => thread::sleep(POLL),
                kind => {
                    trace!("a command could not be sent ({kind:?})");
                    return false;
                }
            },
        }
    }
    // Refused every time: nobody listens there, and the wait for an answer
    // is what reports that.
    true
}

enum Wait {
    Datagram(usize),
    TimedOut,
    Stopped,
}

/// One datagram, before `deadline`, unless a stop comes first. Receive
/// errors (nothing yet, an ICMP refusal) all mean "nothing yet".
fn wait_datagram(
    socket: &UdpSocket,
    buffer: &mut [u8],
    deadline: Instant,
    control: &Control,
) -> Wait {
    loop {
        if control.stopping() {
            return Wait::Stopped;
        }
        if let Ok(n) = socket.recv(buffer) {
            return Wait::Datagram(n);
        }
        if Instant::now() >= deadline {
            return Wait::TimedOut;
        }
        thread::sleep(POLL);
    }
}

enum Ack {
    /// Acknowledged; the first byte of the answer.
    Answered(u8),
    Refused,
    /// Only packet datagrams came back: the headset is streaming already.
    Streaming,
    /// Not one datagram came back.
    TimedOut,
    Stopped,
    Socket,
}

/// How a command ended, in the trace's words. The one byte is printed as a
/// number, never as a character.
fn ack_words(ack: &Ack) -> String {
    match ack {
        Ack::Answered(first) => format!("answered (first byte 0x{first:02x})"),
        Ack::Refused => "answered: refused".to_string(),
        Ack::Streaming => "only stream data came back, no answer".to_string(),
        Ack::TimedOut => "nothing came back in time".to_string(),
        Ack::Stopped => "stopped by the app".to_string(),
        Ack::Socket => "could not be sent".to_string(),
    }
}

/// Send a command and read its ack, as BrainFlow's `config_board` does.
fn command(socket: &UdpSocket, bytes: &[u8], timing: &Timing, control: &Control) -> Ack {
    if !send_command(socket, bytes) {
        return Ack::Socket;
    }
    let mut buffer = [0u8; RECEIVE_BYTES];
    let mut heard = false;
    for _ in 0..ACK_ATTEMPTS {
        match wait_datagram(socket, &mut buffer, Instant::now() + timing.ack, control) {
            Wait::Stopped => return Ack::Stopped,
            // `TimedOut` means NOT ONE datagram came back. Silence after
            // stream data is a headset that is there and does not answer.
            Wait::TimedOut if heard => return Ack::Streaming,
            Wait::TimedOut => return Ack::TimedOut,
            // A leftover stream packet (or an empty datagram), not the ack.
            Wait::Datagram(n) if n % PACKET_BYTES == 0 => heard = true,
            Wait::Datagram(_) => {
                return match buffer[0] {
                    b'I' => Ack::Refused,
                    first => Ack::Answered(first),
                }
            }
        }
    }
    Ack::Streaming
}

/// Is a datagram of this length stream data (whole packets)?
fn is_stream_length(n: usize) -> bool {
    n != 0 && n % PACKET_BYTES == 0
}

/// Read and discard until `timing.drain` has passed. True when it ended
/// QUIET: no data datagram in its last `QUIET_TAIL`.
fn drain(socket: &UdpSocket, timing: &Timing) -> bool {
    let deadline = Instant::now() + timing.drain;
    let mut buffer = [0u8; RECEIVE_BYTES];
    let mut last_data: Option<Instant> = None;
    loop {
        let now = Instant::now();
        if now >= deadline {
            break;
        }
        match socket.recv(&mut buffer) {
            Ok(n) if is_stream_length(n) => last_data = Some(now),
            Ok(_) => {}
            Err(_) => thread::sleep(POLL),
        }
    }
    !last_data.is_some_and(|at| deadline.saturating_duration_since(at) < QUIET_TAIL)
}

/// After a first `s` (the caller's, sent before any wait): wait for the
/// headset to fall quiet, and say `s` again while data still arrives — a
/// lost stop would leave it streaming to nobody. `STOP_SENDS` in all.
fn confirm_stop(socket: &UdpSocket, timing: &Timing) {
    for _ in 1..STOP_SENDS {
        if drain(socket, timing) {
            return;
        }
        send_command(socket, b"s");
    }
    drain(socket, timing);
}

/// `d`, with one recovery BrainFlow does not attempt: a headset left
/// streaming by a session that never said `s` is stopped and asked again.
fn send_defaults(socket: &UdpSocket, timing: &Timing, control: &Control) -> Ack {
    let first = command(socket, b"d", timing, control);
    settle_defaults(socket, first, timing, control)
}

/// The recovery half of `send_defaults`, given how the first `d` ended.
fn settle_defaults(socket: &UdpSocket, first: Ack, timing: &Timing, control: &Control) -> Ack {
    match first {
        Ack::Streaming => {
            trace!("d: it is streaming already, so stop it and ask again");
            if !send_command(socket, b"s") {
                return Ack::Socket;
            }
            confirm_stop(socket, timing);
            command(socket, b"d", timing, control)
        }
        other => other,
    }
}

/// Why a handshake step ended the session, if it did.
fn failure(ack: &Ack, control: &Control) -> Option<u8> {
    match ack {
        Ack::Answered(_) => None,
        Ack::Stopped => Some(control.reason()),
        Ack::Socket => Some(END_SOCKET),
        Ack::Refused | Ack::Streaming | Ack::TimedOut => Some(END_NOT_READY),
    }
}

fn device_session(link: Link, timing: &Timing, control: &Control, emitter: &mut Emitter) -> u8 {
    emitter.state(STATE_CONNECTING, 0.0, None);
    let socket = match link {
        Link::Acked(socket) => socket,
        Link::Address(address) => {
            trace!("start: the headset, at the typed address");
            let Some(socket) = open_device_socket(address) else {
                return END_SOCKET;
            };
            let first = command(&socket, b"d", timing, control);
            trace!("d (defaults): {}", ack_words(&first));
            // Not one datagram from a TYPED address: nobody answered there.
            // That is "no headset found" — "answered but not ready" would
            // be untrue, and it sends the user to wait instead of to check
            // the address, the network and the Local Network permission.
            if matches!(first, Ack::TimedOut) {
                return END_NOT_FOUND;
            }
            let streaming = matches!(first, Ack::Streaming);
            let ack = settle_defaults(&socket, first, timing, control);
            if streaming {
                trace!("d (defaults), asked again: {}", ack_words(&ack));
            }
            if let Some(reason) = failure(&ack, control) {
                return reason;
            }
            socket
        }
    };
    // Nothing streams yet, so a stop up to here needs no `s`.
    let rate = command(&socket, b"~6", timing, control);
    trace!("~6 (250 Hz): {}", ack_words(&rate));
    if let Some(reason) = failure(&rate, control) {
        return reason;
    }
    // BrainFlow's clock handshake, three times before every start. Its
    // answer is waited for and ignored: nothing here uses device time, and
    // no headset was at hand to show the step can be left out.
    let mut buffer = [0u8; RECEIVE_BYTES];
    for _ in 0..3 {
        if !send_command(&socket, b"F4444444") {
            return END_SOCKET;
        }
        let deadline = Instant::now() + timing.clock;
        match wait_datagram(&socket, &mut buffer, deadline, control) {
            Wait::Stopped => return control.reason(),
            Wait::Datagram(n) => trace!("clock: answered ({n} bytes)"),
            Wait::TimedOut => trace!("clock: no answer (it is not needed)"),
        }
    }
    if !send_command(&socket, b"b") {
        return END_SOCKET;
    }
    trace!("b (start): sent, waiting for data");

    let started = Instant::now();
    let mut stream = Stream::new(control, started);
    let mut state = STATE_CONNECTING;
    while !control.stopping() && emitter.alive {
        let now = Instant::now();
        let mut fresh = false;
        for _ in 0..RECEIVE_BURST {
            match socket.recv(&mut buffer) {
                Ok(n) => fresh |= stream.datagram(&buffer[..n], now),
                Err(_) => break,
            }
        }
        if fresh && state != STATE_STREAMING {
            trace!("data is arriving");
            state = STATE_STREAMING;
            emitter.state(state, stream.pps, stream.pipeline.battery);
        }
        let quiet = match stream.last_packet {
            Some(at) => now.saturating_duration_since(at) >= timing.silence,
            None => now.saturating_duration_since(started) >= timing.first_data,
        };
        if quiet && state != STATE_SILENT {
            trace!("no data is arriving");
            state = STATE_SILENT;
            emitter.zeros();
            emitter.state(state, 0.0, stream.pipeline.battery);
        }
        stream.sync(control, emitter);
        stream.emit(state, state == STATE_STREAMING, now, emitter);
        thread::sleep(POLL);
    }
    // `s` first: it is the one thing that must happen whatever follows.
    send_command(&socket, b"s");
    emitter.zeros();
    confirm_stop(&socket, timing);
    control.reason()
}

// ---------------------------------------------------------------------------
// Discovery (SSDP)
// ---------------------------------------------------------------------------

const SSDP_PORT: u16 = 1900;
const SSDP_GROUP: Ipv4Addr = Ipv4Addr::new(239, 255, 255, 250);
/// Where the search goes. Windows adds BrainFlow's target there: the Mobile
/// Hotspot network's broadcast address.
#[cfg(windows)]
const SEARCH_TARGETS: &[Ipv4Addr] = &[SSDP_GROUP, Ipv4Addr::new(192, 168, 137, 255)];
#[cfg(not(windows))]
const SEARCH_TARGETS: &[Ipv4Addr] = &[SSDP_GROUP];
/// How much of a reply is looked at.
const SSDP_REPLY_BYTES: usize = 1024;
/// The search is sent this many times, this far apart (one lost datagram
/// should not cost the whole search).
const SEARCH_ROUNDS: u32 = 2;
const SEARCH_REPEAT: Duration = Duration::from_millis(1500);
/// The most replies discovery will probe.
const MAX_CANDIDATES: usize = 16;

/// The search request, spelled as BrainFlow spells it.
fn search_request(target: SocketAddr) -> String {
    format!(
        "M-SEARCH * HTTP/1.1\r\nHost: {target}\r\nMAN: ssdp:discover\r\nST: urn:schemas-upnp-org:device:Basic:1\r\nMX: 3\r\n\r\n\r\n"
    )
}

/// The dotted quad after `LOCATION: http://` (case-sensitive, as BrainFlow
/// matches it), as the reply spells it. Bounded and hand-written.
fn location_host(reply: &[u8]) -> Option<&str> {
    const MARK: &[u8] = b"LOCATION: http://";
    let reply = &reply[..reply.len().min(SSDP_REPLY_BYTES)];
    let start = reply.windows(MARK.len()).position(|w| w == MARK)? + MARK.len();
    let rest = &reply[start..];
    let end = rest
        .iter()
        .position(|b| !(b.is_ascii_digit() || *b == b'.'))
        .unwrap_or(rest.len());
    // Longer than any address: not one, whatever its first 15 bytes say.
    if end > 15 {
        return None;
    }
    // ASCII digits and dots only, so this cannot fail.
    std::str::from_utf8(&rest[..end]).ok()
}

/// Is this reply a headset candidate? Its LOCATION must be a private
/// address AND the address the reply came from: a reply may not point the
/// app at a third machine.
fn discovery_candidate(reply: &[u8], from: SocketAddr) -> Option<Ipv4Addr> {
    let ip = parse_device_ip(location_host(reply)?)?;
    (from.ip() == IpAddr::V4(ip)).then_some(ip)
}

/// Production's `Accept`: the candidate, at the headset's fixed port.
fn headset_address(reply: &[u8], from: SocketAddr) -> Option<SocketAddr> {
    discovery_candidate(reply, from).map(|ip| SocketAddr::new(IpAddr::V4(ip), DEVICE_PORT))
}

/// The most private addresses of this machine the search is sent from.
const MAX_SEARCH_ADDRESSES: usize = 8;

/// This machine's private IPv4 addresses, each once, the default route's
/// first, `MAX_SEARCH_ADDRESSES` at most.
fn private_addresses() -> Vec<Ipv4Addr> {
    let mut found: Vec<Ipv4Addr> = Vec::new();
    let mut add = |ip: IpAddr| {
        if let IpAddr::V4(ip) = ip {
            if is_private(ip) && !found.contains(&ip) && found.len() < MAX_SEARCH_ADDRESSES {
                found.push(ip);
            }
        }
    };
    if let Ok(lan) = local_ip_address::local_ip() {
        add(lan);
    }
    if let Ok(interfaces) = local_ip_address::list_afinet_netifas() {
        for (_, ip) in interfaces {
            add(ip);
        }
    }
    found
}

/// Sockets to search from: the default route's, and one bound to EVERY
/// private address this machine has. A search sent from an unbound socket
/// leaves on the default route's network alone, and a headset is often on
/// ANOTHER one: MEASURED 2026-12-11 on the first real headset, which was its
/// own Wi-Fi network while the internet came through a second interface —
/// every request left on the internet side (200 of 200 packets) and the
/// search found nothing. A socket bound to an interface's address sends on
/// that interface (200 of 200, macOS; no IP_MULTICAST_IF needed).
fn search_sockets() -> Vec<UdpSocket> {
    let mut locals = vec![Ipv4Addr::UNSPECIFIED];
    locals.extend(private_addresses());
    let mut sockets = Vec::new();
    for local in locals {
        let Ok(socket) = UdpSocket::bind((local, 0)) else {
            continue;
        };
        if socket.set_nonblocking(true).is_err() {
            continue;
        }
        // Needed for the Windows broadcast target; harmless elsewhere.
        let _ = socket.set_broadcast(true);
        sockets.push(socket);
    }
    sockets
}

/// Find the headset: the first candidate that answers `d` with `A`. Returns
/// its socket with that `d` already acknowledged.
fn discover(
    targets: &[SocketAddr],
    accept: Accept,
    timing: &Timing,
    control: &Control,
    emitter: &mut Emitter,
) -> Result<UdpSocket, u8> {
    emitter.state(STATE_SEARCHING, 0.0, None);
    let sockets = search_sockets();
    trace!("search: asking from {} socket(s)", sockets.len());
    let started = Instant::now();
    let deadline = started + timing.discover;
    let mut rounds = 0u32;
    let mut asked = false;
    let mut buffer = [0u8; RECEIVE_BYTES];
    let mut tried: Vec<SocketAddr> = Vec::new();
    loop {
        if control.stopping() || !emitter.alive {
            return Err(control.reason());
        }
        let now = Instant::now();
        if rounds < SEARCH_ROUNDS && now >= started + SEARCH_REPEAT * rounds {
            rounds += 1;
            for socket in &sockets {
                for target in targets {
                    let request = search_request(*target);
                    match socket.send_to(request.as_bytes(), target) {
                        Ok(_) => asked = true,
                        Err(e) => trace!("search: a request could not be sent ({:?})", e.kind()),
                    }
                }
            }
            if !asked {
                trace!("search: no request could be sent at all");
                return Err(END_SOCKET);
            }
            trace!("search: round {rounds} of {SEARCH_ROUNDS} sent");
        }
        for socket in &sockets {
            for _ in 0..RECEIVE_BURST {
                let Ok((n, from)) = socket.recv_from(&mut buffer) else {
                    break;
                };
                let Some(candidate) = accept(&buffer[..n], from) else {
                    trace!("search: a reply that cannot be a headset ({n} bytes)");
                    continue;
                };
                if tried.contains(&candidate) || tried.len() >= MAX_CANDIDATES {
                    continue;
                }
                tried.push(candidate);
                trace!(
                    "search: candidate {} could be a headset, asking it",
                    tried.len()
                );
                // The deadline holds for the probes too: no candidate is
                // probed once it has passed, and none may wait beyond it
                // (sixteen silent ones would otherwise add a wait each).
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(if control.stopping() {
                        control.reason()
                    } else {
                        END_NOT_FOUND
                    });
                }
                let Some(device) = open_device_socket(candidate) else {
                    continue;
                };
                let probe = Timing {
                    ack: timing.ack.min(left),
                    drain: timing.drain.min(left),
                    ..*timing
                };
                let ack = send_defaults(&device, &probe, control);
                trace!(
                    "search: d (defaults) to that candidate: {}",
                    ack_words(&ack)
                );
                match ack {
                    Ack::Answered(b'A') => return Ok(device),
                    Ack::Stopped => return Err(control.reason()),
                    _ => {}
                }
            }
        }
        if Instant::now() >= deadline {
            trace!("search: time is up, {} candidate(s) asked", tried.len());
            return Err(END_NOT_FOUND);
        }
        thread::sleep(POLL);
    }
}

fn search_session(
    targets: &[SocketAddr],
    accept: Accept,
    timing: &Timing,
    control: &Control,
    emitter: &mut Emitter,
) -> u8 {
    match discover(targets, accept, timing, control, emitter) {
        Ok(socket) => device_session(Link::Acked(socket), timing, control, emitter),
        Err(reason) => reason,
    }
}

// ---------------------------------------------------------------------------
// Managed state
// ---------------------------------------------------------------------------

/// Managed state (main.rs `.manage(galea::GaleaState::default())`).
#[derive(Default)]
pub struct GaleaState(Arc<Shared>);

impl GaleaState {
    /// Stop whatever runs and wait (at most `STOP_WAIT`) until its `s` is on
    /// the wire: the main window is closing or the app is exiting.
    pub fn shutdown(&self) {
        self.0.stop(None);
    }

    /// Where the signal page's server (galea_view.rs) reads the frames.
    pub(crate) fn hub(&self) -> Arc<Hub> {
        Arc::clone(&self.0.hub)
    }
}

#[derive(Default)]
struct Shared {
    slot: Mutex<Slot>,
    /// Every session's frames pass through it to the signal page.
    hub: Arc<Hub>,
}

#[derive(Default)]
struct Slot {
    running: Option<Running>,
    /// A stop that named a session not running (yet): the stop command can
    /// run before its start command's body does.
    early_stop: Option<(u32, Instant)>,
    /// When the main window last began loading a page.
    page_loaded: Option<Instant>,
}

struct Running {
    /// The id its page gave it; `None` once that page is gone, so nothing a
    /// LATER page says (its ids start over) can name this session.
    id: Option<u32>,
    control: Arc<Control>,
    /// Disconnects when the session thread ends.
    done: Receiver<()>,
    thread: JoinHandle<()>,
}

impl Running {
    /// Ask the session to end with `reason`.
    fn signal(&self, reason: u8) {
        // The first reason asked for is the one reported.
        if !self.control.stopping() {
            self.control.reason.store(reason, Ordering::SeqCst);
        }
        self.control.stop.store(true, Ordering::SeqCst);
    }

    /// Ask, then wait for the thread at most `STOP_WAIT`. The thread sends
    /// `s` within a poll of the flag; the rest of the wait is its drain.
    fn finish(self, reason: u8) {
        self.signal(reason);
        // Nothing is ever sent: this ends on the timeout or when the thread
        // drops its sender.
        if let Err(mpsc::RecvTimeoutError::Disconnected) = self.done.recv_timeout(STOP_WAIT) {
            let _ = self.thread.join();
        }
    }
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, Slot> {
        // The slot holds plain data; a panic elsewhere cannot leave it torn.
        self.slot.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Start session `id`, replacing whatever runs. False when the session
    /// thread could not be created.
    fn start(&self, id: u32, job: Job, config: Config, sink: Sink) -> bool {
        let mut slot = self.lock();
        if let Some(old) = slot.running.take() {
            old.finish(END_REPLACED);
        }
        let mut emitter = Emitter {
            sink,
            alive: true,
            tap: None,
        };
        let stopped_early = slot
            .early_stop
            .take()
            .is_some_and(|(early, at)| early == id && at.elapsed() <= EARLY_STOP_TTL);
        let page_went = slot
            .page_loaded
            .is_some_and(|at| at.elapsed() < RELOAD_GUARD);
        if stopped_early || page_went {
            // Over before it began: no thread, no socket, one END.
            emitter.send(end_frame(END_STOPPED));
            return true;
        }
        // From here the signal page follows this session, and what the
        // replaced one still says is no longer passed on.
        emitter.tap = Some(PageTap {
            session: self.hub.begin(),
            hub: Arc::clone(&self.hub),
            source: job.source(),
            told: None,
        });
        let control = Arc::new(Control::new(config));
        let (sender, done) = mpsc::channel::<()>();
        let shared = Arc::clone(&control);
        let spawned = thread::Builder::new()
            .name("galea-session".into())
            .spawn(move || {
                run_session(job, &shared, &mut emitter);
                drop(sender);
            });
        match spawned {
            Ok(thread) => {
                slot.running = Some(Running {
                    id: Some(id),
                    control,
                    done,
                    thread,
                });
                true
            }
            Err(_) => false,
        }
    }

    /// Stop session `id` (or whatever runs, for `None`) and wait for its
    /// thread as `finish` does. The slot stays locked meanwhile, so a start
    /// cannot begin talking to the headset before this stop's `s` has left.
    fn stop(&self, id: Option<u32>) {
        let mut slot = self.lock();
        let matches = match (&slot.running, id) {
            // An orphan (`id: None`) matches no id: the stop is for a start
            // that has not run yet, and is remembered below.
            (Some(running), Some(id)) => running.id == Some(id),
            (Some(_), None) => true,
            (None, _) => false,
        };
        if !matches {
            if let Some(id) = id {
                slot.early_stop = Some((id, Instant::now()));
            }
            return;
        }
        if let Some(running) = slot.running.take() {
            running.finish(END_STOPPED);
        }
    }

    /// New settings for session `id`, if that is the one running.
    fn configure(&self, id: u32, config: Config) {
        let slot = self.lock();
        if let Some(running) = &slot.running {
            if running.id == Some(id) {
                running.control.set_config(config);
            }
        }
    }

    /// The page that armed the session is gone. Only signals: the session
    /// thread sends `s` on its own, and the main thread is not held up. The
    /// session stays in the slot (the next start or the shutdown joins it)
    /// but loses its id: the new page counts its sessions from 1 again, and
    /// a stop of ITS session 1 that overtakes the start must be remembered,
    /// not spent on this one.
    fn page_gone(&self) {
        let mut slot = self.lock();
        if let Some(running) = &mut slot.running {
            running.signal(END_STOPPED);
            running.id = None;
        }
        slot.early_stop = None;
        slot.page_loaded = Some(Instant::now());
    }
}

/// A plugin with one hook: when the MAIN window starts loading a page (a
/// reload), stop the session its old page armed — that page is gone and
/// nothing else would ever stop it. A plugin, not the builder's own
/// `on_page_load`, which keeps only the last hook set (llm.rs has one too).
pub fn page_load_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("galea-bridge")
        .on_page_load(|webview, payload| {
            if webview.label() == MAIN_WEBVIEW && payload.event() == PageLoadEvent::Started {
                if let Some(state) = webview.try_state::<GaleaState>() {
                    state.0.page_gone();
                }
            }
        })
        .build()
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Start session `session`: connect to the headset at `ip` (empty: find it),
/// or run the simulated source. Resolves once the session thread exists;
/// everything after that arrives as frames on `on_event`, ending with END.
/// The webview calls this from the arm light's click and nowhere else.
#[tauri::command]
pub async fn galea_start(
    webview: tauri::Webview,
    state: tauri::State<'_, GaleaState>,
    session: u32,
    source: String,
    ip: String,
    config: ConfigArgs,
    on_event: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    if webview.label() != MAIN_WEBVIEW {
        return Err(FORBIDDEN.to_string());
    }
    let shared = Arc::clone(&state.0);
    let job = match Source::decode(&source) {
        Source::Simulated => Job::Simulated,
        Source::Galea => Job::Device(ip),
    };
    let config = Config::decode(&config);
    // Replacing a running session waits for its `s`: off the async workers.
    let started = tauri::async_runtime::spawn_blocking(move || {
        let sink: Sink =
            Box::new(move |bytes| on_event.send(InvokeResponseBody::Raw(bytes)).is_ok());
        shared.start(session, job, config, sink)
    })
    .await
    .unwrap_or(false);
    if started {
        Ok(())
    } else {
        Err(FAILED.to_string())
    }
}

/// New settings for session `session` if it is the one running; otherwise
/// nothing. It never starts a session.
#[tauri::command]
pub async fn galea_configure(
    webview: tauri::Webview,
    state: tauri::State<'_, GaleaState>,
    session: u32,
    config: ConfigArgs,
) -> Result<(), String> {
    if webview.label() != MAIN_WEBVIEW {
        return Err(FORBIDDEN.to_string());
    }
    let shared = Arc::clone(&state.0);
    let config = Config::decode(&config);
    let _ = tauri::async_runtime::spawn_blocking(move || shared.configure(session, config)).await;
    Ok(())
}

/// Stop session `session` if it is the one running (the headset is sent `s`
/// before this resolves). A stop that overtakes its own start is remembered.
#[tauri::command]
pub async fn galea_stop(
    webview: tauri::Webview,
    state: tauri::State<'_, GaleaState>,
    session: u32,
) -> Result<(), String> {
    if webview.label() != MAIN_WEBVIEW {
        return Err(FORBIDDEN.to_string());
    }
    let shared = Arc::clone(&state.0);
    let _ = tauri::async_runtime::spawn_blocking(move || shared.stop(Some(session))).await;
    Ok(())
}

// ---------------------------------------------------------------------------
// Tests: the simulated source and a fake device on loopback, never a headset
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::RecvTimeoutError;

    // ---- helpers: signals --------------------------------------------------

    fn close(actual: f64, expected: f64, tolerance: f64) {
        assert!(
            (actual - expected).abs() <= tolerance,
            "{actual} is not within {tolerance} of {expected}"
        );
    }

    fn config(edit: impl FnOnce(&mut Config)) -> Config {
        let mut config = Config::default();
        edit(&mut config);
        config
    }

    fn tone(hz: f64, t: f64) -> f64 {
        (2.0 * PI * hz * t).sin()
    }

    /// A packet with these microvolts per EXG channel and no auxiliary data.
    fn exg_packet(uv: impl Fn(usize) -> f64) -> Packet {
        Packet {
            counter: 1,
            exg_uv: std::array::from_fn(uv),
            timestamp_us: 0,
            aux: None,
        }
    }

    fn aux(eda_us: f64, ppg_ir: f64, gyro_dps: [f64; 3]) -> Aux {
        Aux {
            eda_volts: 0.0,
            eda_us,
            battery: 50,
            temperature_c: 30.0,
            ppg_red: 0,
            ppg_ir: ppg_ir as i32,
            accel_g: [0.0, 0.0, 1.0],
            gyro_dps,
            magnetometer: [0.0; 3],
        }
    }

    /// A silent packet that carries `data` when it is every fifth one.
    fn aux_packet(n: u64, data: impl FnOnce() -> Aux) -> Packet {
        let mut packet = exg_packet(|_| 0.0);
        if n % 5 == 0 {
            packet.aux = Some(data());
        }
        packet
    }

    /// Push `seconds` of packets, each made from its sample index and time.
    fn drive(pipeline: &mut Pipeline, seconds: f64, mut make: impl FnMut(u64, f64) -> Packet) {
        for _ in 0..(seconds * FS).round() as u64 {
            let n = pipeline.samples;
            pipeline.push_packet(&make(n, n as f64 / FS));
        }
    }

    /// The steady gain of `sections` at `hz`: twenty seconds of a unit sine,
    /// measured over the second ten.
    fn gain(sections: &mut [Biquad], fs: f64, hz: f64) -> f64 {
        let total = (20.0 * fs) as usize;
        let mut sum = 0.0;
        for n in 0..total {
            let y = run_chain(sections, tone(hz, n as f64 / fs));
            if n >= total / 2 {
                sum += y * y;
            }
        }
        (2.0 * sum / (total - total / 2) as f64).sqrt()
    }

    fn is_eeg(k: usize) -> bool {
        (EEG_FIRST_CHANNEL..EEG_FIRST_CHANNEL + EEG_COUNT).contains(&k)
    }

    fn band(out: &[f32; OUTPUT_COUNT], index: usize) -> f64 {
        f64::from(out[OUT_BAND0 + index])
    }

    // ---- the contract ------------------------------------------------------

    #[test]
    fn the_contract_literals_are_the_ones_the_frontend_pins() {
        assert_eq!(MAIN_WEBVIEW, "main");
        assert_eq!(FORBIDDEN, "E_FORBIDDEN");
        assert_eq!(FAILED, "E_FAILED");
        assert_eq!(
            (DEVICE_PORT, PACKET_BYTES, MAX_PACKETS_PER_DATAGRAM),
            (2390, 114, 25)
        );
        assert_eq!(
            [
                FRAME_STATE,
                FRAME_VALUES,
                FRAME_END,
                FRAME_SIGNALS,
                FRAME_QUALITY
            ],
            [1, 2, 3, 4, 5]
        );
        assert_eq!(
            [
                STATE_SEARCHING,
                STATE_CONNECTING,
                STATE_STREAMING,
                STATE_SILENT
            ],
            [1, 2, 3, 4]
        );
        assert_eq!(
            [
                END_STOPPED,
                END_BAD_ADDRESS,
                END_NOT_FOUND,
                END_NOT_READY,
                END_SOCKET,
                END_REPLACED
            ],
            [0, 1, 2, 3, 4, 5]
        );
        assert_eq!((OUTPUT_COUNT, VALUES_FRAME_BYTES), (22, 89));
        assert_eq!((EXG_COUNT, TRACE_COUNT, QUALITY_FIELDS), (24, 27, 5));
        assert_eq!((SIGNALS_FRAME_BYTES, QUALITY_FRAME_BYTES), (217, 481));
        assert_eq!((TRACE_PPG, TRACE_EDA, TRACE_GYRO), (24, 25, 26));
        assert_eq!(
            [
                QUALITY_OK,
                QUALITY_MAINS,
                QUALITY_NOISY,
                QUALITY_FLAT,
                QUALITY_RAILED
            ],
            [0, 1, 2, 3, 4]
        );
        assert_eq!(
            [FRAME_RAW, FRAME_CONFIG, FRAME_IDLE, FRAME_SETTING],
            [6, 7, 8, 9]
        );
        assert_eq!(SETTING_SIZES, [2, 5, 2, 3, 4, 2]);
        assert_eq!(SOURCES, ["galea", "simulated"]);
        assert_eq!(EEG_FILTERS, ["band-blink", "band"]);
        assert_eq!(
            EEG_REGIONS,
            ["all", "frontal", "central", "parietal", "occipital"]
        );
        assert_eq!(EMG_MODES, ["envelope", "onoff"]);
        assert_eq!(MAINS, ["50", "60", "off"]);
        assert_eq!(SMOOTHINGS, ["off", "light", "medium", "heavy"]);
        assert_eq!(RANGES, ["unit", "raw"]);
    }

    #[test]
    fn the_output_indices_name_their_outputs() {
        assert_eq!(
            OUTPUTS.join(" "),
            "delta theta alpha beta gamma engagement emg emg1 emg2 emg3 emg4 emg5 emg6 \
             blink eog_h eog_v eda_level eda_response hr beat beat_phase motion"
        );
        let named = [
            (OUT_BAND0, "delta"),
            (OUT_BAND0 + BANDS.len() - 1, "gamma"),
            (OUT_ENGAGEMENT, "engagement"),
            (OUT_EMG, "emg"),
            (OUT_EMG1, "emg1"),
            (OUT_EMG1 + EMG_CHANNELS.len() - 1, "emg6"),
            (OUT_BLINK, "blink"),
            (OUT_EOG_H, "eog_h"),
            (OUT_EOG_V, "eog_v"),
            (OUT_EDA_LEVEL, "eda_level"),
            (OUT_EDA_RESPONSE, "eda_response"),
            (OUT_HR, "hr"),
            (OUT_BEAT, "beat"),
            (OUT_BEAT_PHASE, "beat_phase"),
            (OUT_MOTION, "motion"),
        ];
        for (index, name) in named {
            assert_eq!(OUTPUTS[index], name);
        }
    }

    #[test]
    fn every_vocabulary_decodes_its_words_and_falls_back_to_its_first() {
        assert_eq!(
            SOURCES.map(Source::decode),
            [Source::Galea, Source::Simulated]
        );
        assert_eq!(
            EEG_FILTERS.map(EegFilter::decode),
            [EegFilter::BandBlink, EegFilter::Band]
        );
        assert_eq!(
            EEG_REGIONS.map(EegRegion::decode),
            [
                EegRegion::All,
                EegRegion::Frontal,
                EegRegion::Central,
                EegRegion::Parietal,
                EegRegion::Occipital
            ]
        );
        assert_eq!(
            EMG_MODES.map(EmgMode::decode),
            [EmgMode::Envelope, EmgMode::OnOff]
        );
        assert_eq!(
            MAINS.map(Mains::decode),
            [Mains::Hz50, Mains::Hz60, Mains::Off]
        );
        assert_eq!(
            SMOOTHINGS.map(Smoothing::decode),
            [
                Smoothing::Off,
                Smoothing::Light,
                Smoothing::Medium,
                Smoothing::Heavy
            ]
        );
        assert_eq!(RANGES.map(Range::decode), [Range::Unit, Range::Raw]);
        // A CONFIG frame and a SETTING frame name a choice by its place in its
        // vocabulary: every enum lists its variants in that order.
        for (i, text) in SOURCES.into_iter().enumerate() {
            assert_eq!(Source::decode(text) as usize, i);
        }
        let places = |edit: &dyn Fn(&mut ConfigArgs, &str), vocabulary: &[&str], field: usize| {
            for (i, text) in vocabulary.iter().enumerate() {
                let mut args = ConfigArgs::default();
                edit(&mut args, text);
                let indices = Config::decode(&args).indices();
                for (other, index) in indices.into_iter().enumerate() {
                    let expected = if other == field { i } else { 0 };
                    assert_eq!(usize::from(index), expected, "{text} in field {field}");
                }
            }
            assert_eq!(usize::from(SETTING_SIZES[field]), vocabulary.len());
        };
        places(&|a, t| a.eeg_filter = t.into(), &EEG_FILTERS, 0);
        places(&|a, t| a.eeg_region = t.into(), &EEG_REGIONS, 1);
        places(&|a, t| a.emg_mode = t.into(), &EMG_MODES, 2);
        places(&|a, t| a.mains = t.into(), &MAINS, 3);
        places(&|a, t| a.smoothing = t.into(), &SMOOTHINGS, 4);
        places(&|a, t| a.range = t.into(), &RANGES, 5);
        // Anything else is the first entry, never an error and never a
        // near miss.
        for junk in [
            "",
            " ",
            "Simulated",
            "simulated ",
            "SIMULATED",
            "1",
            "raw\0",
            "__proto__",
        ] {
            assert_eq!(Source::decode(junk), Source::Galea, "{junk:?}");
            assert_eq!(EegFilter::decode(junk), EegFilter::BandBlink);
            assert_eq!(EegRegion::decode(junk), EegRegion::All);
            assert_eq!(EmgMode::decode(junk), EmgMode::Envelope);
            assert_eq!(Mains::decode(junk), Mains::Hz50);
            assert_eq!(Smoothing::decode(junk), Smoothing::Off);
            assert_eq!(Range::decode(junk), Range::Unit);
        }
        assert_eq!(
            [Mains::Hz50.hz(), Mains::Hz60.hz(), Mains::Off.hz()],
            [Some(50.0), Some(60.0), None]
        );
        assert_eq!(Smoothing::Off.preset(), None);
        assert_eq!(Smoothing::Light.preset(), Some((5.0, 0.8)));
        assert_eq!(Smoothing::Medium.preset(), Some((2.0, 0.4)));
        assert_eq!(Smoothing::Heavy.preset(), Some((0.7, 0.15)));
    }

    #[test]
    fn the_settings_arrive_as_camel_case_strings() {
        let args: ConfigArgs = serde_json::from_str(
            r#"{"eegFilter":"band","eegRegion":"occipital","emgMode":"onoff","mains":"60","smoothing":"heavy","range":"raw","shown":5,"wired":4294967295,"sensorsOff":4294967295,"bands":[[20,300],[0,1200],[0,5],[0,30],[0,201]],"compensation":[[8,5,-32],[8,10,10],[9,24,-100]]}"#,
        )
        .unwrap();
        assert_eq!(
            Config::decode(&args),
            Config {
                eeg_filter: EegFilter::Band,
                eeg_region: EegRegion::Occipital,
                emg_mode: EmgMode::OnOff,
                mains: Mains::Hz60,
                smoothing: Smoothing::Heavy,
                range: Range::Raw,
                shown: 5,
                // No bit past the last output survives.
                wired: OUTPUT_MASK,
                // Nor a sensor that feeds no output (X1–X6).
                sensors_off: SENSOR_MASK,
                // A band too narrow (EOG 0–0.5 Hz), a group's own band spelt
                // out (EDA) and one past the group's top (the pulse at
                // 20.1 Hz) are the group's own.
                bands: [[20, 300], [0, 1200], [0, 0], [0, 0], [0, 0]],
                // F1: −32 % EOG V and +10 % C3; F2: −100 % the EEG mean.
                comp: {
                    let mut comp = [[NO_ROW; COMP_MAX_ROWS]; EXG_COUNT];
                    comp[8][0] = CompRow {
                        source: 5,
                        percent: -32,
                    };
                    comp[8][1] = CompRow {
                        source: 10,
                        percent: 10,
                    };
                    comp[9][0] = CompRow {
                        source: COMP_AVG,
                        percent: -100,
                    };
                    comp
                },
            }
        );
        // A mask is a whole number that fits: anything else is no config.
        for text in [
            r#"{"shown":-1}"#,
            r#"{"shown":1.5}"#,
            r#"{"wired":4294967296}"#,
            r#"{"wired":"4"}"#,
            r#"{"sensorsOff":-1}"#,
            r#"{"sensorsOff":"f1"}"#,
            // Five bands of two whole numbers that fit, or no config.
            r#"{"bands":[[10,400]]}"#,
            r#"{"bands":[[0,0],[0,0],[0,0],[0,0],[0,0],[0,0]]}"#,
            r#"{"bands":[[0,0],[0,0],[0,0],[0,0],[-1,30]]}"#,
            r#"{"bands":[[0,0],[0,0],[0,0],[0,0],[0,65536]]}"#,
            r#"{"bands":[[0,0],[0,0],[0,0],[0,0],[0,2.5]]}"#,
            r#"{"bands":"1-40"}"#,
            // Rows of three whole numbers, or no config.
            r#"{"compensation":[[8,5]]}"#,
            r#"{"compensation":[[8,5,-32,0]]}"#,
            r#"{"compensation":[[8,5,1.5]]}"#,
            r#"{"compensation":[[8,5,"-32"]]}"#,
            r#"{"compensation":"f1:eog_v:-32"}"#,
        ] {
            assert!(serde_json::from_str::<ConfigArgs>(text).is_err(), "{text}");
        }
        let defaults = Config {
            eeg_filter: EegFilter::BandBlink,
            eeg_region: EegRegion::All,
            emg_mode: EmgMode::Envelope,
            mains: Mains::Hz50,
            smoothing: Smoothing::Off,
            range: Range::Unit,
            shown: 0,
            wired: 0,
            sensors_off: 0,
            bands: [[0, 0]; BAND_GROUPS.len()],
            comp: [[NO_ROW; COMP_MAX_ROWS]; EXG_COUNT],
        };
        assert_eq!(Config::default(), defaults);
        // A missing key, an unknown key (the retired `monitor` among them)
        // and another spelling of a key all leave the default.
        for text in [
            "{}",
            r#"{"eeg_filter":"band","Range":"raw","extra":1}"#,
            r#"{"mains":"55","smoothing":"Heavy"}"#,
            r#"{"monitor":"on"}"#,
            r#"{"monitor":true,"source":"simulated","ip":"10.0.0.1"}"#,
        ] {
            let args: ConfigArgs = serde_json::from_str(text).unwrap();
            assert_eq!(Config::decode(&args), defaults, "{text}");
        }
        // A value that is no string is refused outright.
        assert!(serde_json::from_str::<ConfigArgs>(r#"{"mains":50}"#).is_err());
        assert!(serde_json::from_str::<ConfigArgs>(r#"{"range":null}"#).is_err());
    }

    #[test]
    fn every_exg_channel_has_one_role_and_every_site_one_region() {
        let mut roles = [0u8; 24];
        for k in EMG_CHANNELS.into_iter().chain(EOG_CHANNELS) {
            roles[k] += 1;
        }
        for k in (0..24).filter(|k| is_eeg(*k)) {
            roles[k] += 1;
        }
        // X1–X6 feed nothing.
        assert_eq!(roles[..18], [1u8; 18]);
        assert_eq!(roles[18..], [0u8; 6]);
        assert_eq!(EOG_CHANNELS, [4, 5]);
        assert_eq!(EegRegion::All.channels().len(), EEG_COUNT);
        let mut sites = [0u8; EEG_COUNT];
        for region in [
            EegRegion::Frontal,
            EegRegion::Central,
            EegRegion::Parietal,
            EegRegion::Occipital,
        ] {
            for &site in region.channels() {
                sites[site] += 1;
            }
        }
        assert_eq!(sites, [1u8; EEG_COUNT]);
        // The blink filter cleans the two frontal sites, and they come first.
        assert_eq!(EegRegion::Frontal.channels(), [0, 1]);
    }

    // ---- the destination -----------------------------------------------------

    #[derive(Deserialize)]
    struct AddressCase {
        input: String,
        ok: bool,
    }

    #[derive(Deserialize)]
    struct AddressCases {
        cases: Vec<AddressCase>,
    }

    #[test]
    fn the_shared_address_cases_hold() {
        let text = include_str!("../tests/galea-addrs.json");
        // The frontend's mirror reads the same bytes: escapes, never raw
        // characters an editor could silently change.
        assert!(text.is_ascii());
        let file: AddressCases = serde_json::from_str(text).expect("galea-addrs.json");
        let mut accepted = 0;
        for case in &file.cases {
            let parsed = parse_device_ip(&case.input);
            assert_eq!(parsed.is_some(), case.ok, "{:?}", case.input);
            if let Some(ip) = parsed {
                accepted += 1;
                // What is accepted is canonical: std reads the same address
                // and writes the very same text back.
                assert_eq!(case.input.parse::<Ipv4Addr>(), Ok(ip));
                assert_eq!(ip.to_string(), case.input);
            }
        }
        assert!(accepted >= 10, "{accepted} accepted");
        assert!(file.cases.len() - accepted >= 50);
    }

    // ---- what the signal page may ask for --------------------------------------

    #[derive(Deserialize)]
    struct AskCase {
        bytes: Vec<u8>,
        ok: bool,
    }

    #[derive(Deserialize)]
    struct AskCases {
        cases: Vec<AskCase>,
    }

    #[test]
    fn the_shared_request_cases_hold() {
        let text = include_str!("../tests/galea-asks.json");
        assert!(text.is_ascii());
        let file: AskCases = serde_json::from_str(text).expect("galea-asks.json");
        for case in &file.cases {
            assert_eq!(valid_ask(&case.bytes), case.ok, "{:?}", case.bytes);
            // What passes fits the server's length rule.
            if case.ok {
                assert!((2..=MAX_ASK_BYTES).contains(&case.bytes.len()));
            }
        }
        assert!(file.cases.iter().filter(|c| c.ok).count() >= 10);
        assert!(file.cases.iter().filter(|c| !c.ok).count() >= 20);
        // Every setting and every choice of it passes; the next does not.
        for (field, size) in SETTING_SIZES.iter().enumerate() {
            for value in 0..=255u8 {
                assert_eq!(valid_ask(&[field as u8, value]), value < *size);
            }
        }
        // A first byte that is a setting's place never begins a longer request.
        assert!(usize::from(ASK_SOCKETS) >= SETTING_SIZES.len());
        assert!(usize::from(ASK_SENSORS) >= SETTING_SIZES.len());
        assert_ne!(ASK_SOCKETS, ASK_SENSORS);
        assert_eq!(OUTPUT_MASK, 0x3f_ffff);
        // Every trace but X1–X6: the EXG channels 0–17, then the pulse wave,
        // the skin conductance and the gyroscope.
        assert_eq!(SENSOR_MASK, 0x703_ffff);
        assert_eq!(SENSOR_MASK.count_ones(), 21);
        // A band: a group, then its two edges in tenths of a hertz.
        assert!(usize::from(ASK_BAND) >= SETTING_SIZES.len());
        assert_ne!(ASK_BAND, ASK_SOCKETS);
        assert_ne!(ASK_BAND, ASK_SENSORS);
        let band = |group: u8, low: u16, high: u16| {
            let [a, b] = low.to_le_bytes();
            let [c, d] = high.to_le_bytes();
            valid_ask(&[ASK_BAND, group, a, b, c, d])
        };
        for (group, (own, top)) in BAND_PRESETS.into_iter().zip(BAND_TOPS).enumerate() {
            let g = group as u8;
            // Its own band, by name or spelt out.
            assert!(band(g, 0, 0) && band(g, own[0], own[1]), "{group}");
            assert!(valid_band(group, own));
            // Up to the group's top, at least 1 Hz wide, 0 for no high-pass.
            assert!(band(g, 0, top) && band(g, 0, 10) && band(g, top - 10, top));
            assert!(!band(g, 0, top + 1) && !band(g, 0, 9) && !band(g, top - 9, top));
            assert!(!band(g, 20, 10) && !band(g, 0, u16::MAX) && !band(g, u16::MAX, u16::MAX));
        }
        assert!(!band(BAND_GROUPS.len() as u8, 0, 0));
        assert!(!band(255, 10, 400));
        assert_eq!(BAND_TOPS, [1200, 1200, 1200, 200, 200]);
    }

    #[test]
    fn only_private_and_link_local_addresses_pass() {
        for a in 0..=255u8 {
            for b in 0..=255u8 {
                let ip = Ipv4Addr::new(a, b, 1, 20);
                let expected = ip.is_private() || ip.is_link_local();
                assert_eq!(is_private(ip), expected, "{ip}");
                assert_eq!(parse_device_ip(&ip.to_string()), expected.then_some(ip));
            }
        }
        for edge in [
            "10.0.0.0",
            "10.255.255.255",
            "172.16.0.0",
            "172.31.255.255",
            "192.168.0.0",
            "192.168.255.255",
            "169.254.0.0",
            "169.254.255.255",
        ] {
            assert!(parse_device_ip(edge).is_some(), "{edge}");
        }
        for refused in [
            "127.0.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "239.255.255.250",
            "192.168.137.255.",
            "100.64.0.1",
            "9.255.255.255",
            "11.0.0.0",
            "172.15.255.255",
            "172.32.0.0",
            "192.167.255.255",
            "192.169.0.0",
            "169.253.255.255",
            "169.255.0.0",
            "8.8.8.8",
        ] {
            assert!(parse_device_ip(refused).is_none(), "{refused}");
        }
        // The parser on its own reads every octet value and nothing else.
        for octet in 0..=255u8 {
            let text = format!("{octet}.{octet}.{octet}.{octet}");
            assert_eq!(parse_dotted_quad(&text), Some(Ipv4Addr::from([octet; 4])));
        }
        for malformed in [
            "256.1.1.1",
            "1.1.1",
            "1.1.1.1.1",
            "01.1.1.1",
            "1..1.1",
            ".1.1.1",
            "1.1.1.",
            "1.1.1.1 ",
            "1,1,1,1",
            "+1.1.1.1",
            "1e1.1.1.1",
            "0x1.1.1.1",
            "1234.1.1.1",
        ] {
            assert_eq!(parse_dotted_quad(malformed), None, "{malformed}");
        }
    }

    // ---- the packet ----------------------------------------------------------

    #[test]
    fn a_packet_is_read_field_by_field() {
        let mut b = [0u8; PACKET_BYTES];
        b[0] = 10;
        b[1..5].copy_from_slice(&0.75f32.to_le_bytes());
        b[5..8].copy_from_slice(&[0x00, 0x00, 0x01]); // channel 0: one count
        b[8..11].copy_from_slice(&[0xFF, 0xFF, 0xFF]); // channel 1: minus one
        b[11..14].copy_from_slice(&[0x7F, 0xFF, 0xFF]); // channel 2: the most
        b[14..17].copy_from_slice(&[0x80, 0x00, 0x00]); // channel 3: the least
        b[29..32].copy_from_slice(&[0x00, 0x01, 0x00]); // channel 8: 256, gain 12
        b[74..77].copy_from_slice(&[0x00, 0x00, 0x02]); // channel 23, the last
        b[77] = 63;
        b[78..80].copy_from_slice(&3312u16.to_le_bytes());
        b[80..84].copy_from_slice(&60_001i32.to_le_bytes());
        b[84..88].copy_from_slice(&(-5i32).to_le_bytes());
        b[88..96].copy_from_slice(&0x0102_0304_0506_0708u64.to_le_bytes());
        b[96..98].copy_from_slice(&16_384i16.to_le_bytes());
        b[98..100].copy_from_slice(&(-16_384i16).to_le_bytes());
        b[100..102].copy_from_slice(&i16::MAX.to_le_bytes());
        b[102..104].copy_from_slice(&1000i16.to_le_bytes());
        b[104..106].copy_from_slice(&(-1000i16).to_le_bytes());
        b[106..108].copy_from_slice(&i16::MIN.to_le_bytes());
        b[108..110].copy_from_slice(&[0x34, 0x0F]); // 13 bits, positive
        b[110..112].copy_from_slice(&[0x00, 0x10]); // 13 bits, the sign bit
        b[112..114].copy_from_slice(&[0x00, 0x40]); // 15 bits, the sign bit

        let packet = parse_packet(&b);
        assert_eq!(packet.counter, 10);
        assert_eq!(packet.timestamp_us, 0x0102_0304_0506_0708);
        // 4.5 V over 2^23 - 1 counts, over the gain, in microvolts.
        let count4 = 4.5e6 / 8_388_607.0 / 4.0;
        let count12 = 4.5e6 / 8_388_607.0 / 12.0;
        close(count4, 0.134_11, 1e-5);
        close(packet.exg_uv[0], count4, 1e-12);
        close(packet.exg_uv[1], -count4, 1e-12);
        close(packet.exg_uv[2], 1_125_000.0, 1e-6);
        close(packet.exg_uv[3], -1_125_000.0 - count4, 1e-6);
        close(packet.exg_uv[8], 256.0 * count12, 1e-12);
        close(packet.exg_uv[23], 2.0 * count12, 1e-12);
        for k in [4, 5, 6, 7, 9, 17, 18, 22] {
            assert_eq!(packet.exg_uv[k], 0.0);
        }
        assert_eq!(GAINS.map(|g| g as u8)[..8], [4u8; 8]);
        assert_eq!(GAINS.map(|g| g as u8)[8..18], [12u8; 10]);
        assert_eq!(GAINS.map(|g| g as u8)[18..], [4, 4, 4, 4, 12, 12]);

        let aux = packet.aux.expect("every fifth packet carries the rest");
        assert_eq!(aux.eda_volts, 0.75);
        close(aux.eda_us, 0.8765, 1e-4);
        assert_eq!(aux.battery, 63);
        close(aux.temperature_c, 33.12, 1e-9);
        assert_eq!((aux.ppg_red, aux.ppg_ir), (60_001, -5));
        let g = 8.0 / 65_535.0;
        let dps = 1000.0 / 65_535.0;
        for (actual, expected) in aux.accel_g.into_iter().zip([16_384.0, -16_384.0, 32_767.0]) {
            close(actual, g * expected, 1e-9);
        }
        for (actual, expected) in aux.gyro_dps.into_iter().zip([1000.0, -1000.0, -32_768.0]) {
            close(actual, dps * expected, 1e-9);
        }
        close(aux.magnetometer[0], 2.6 / 8191.0 * 3892.0, 1e-9);
        close(aux.magnetometer[1], 2.6 / 8191.0 * -4096.0, 1e-9);
        close(aux.magnetometer[2], 5.0 / 32_767.0 * -16_384.0, 1e-9);
    }

    #[test]
    fn only_every_fifth_counter_carries_auxiliary_data() {
        for counter in 0..=255u8 {
            let mut b = [0xA5u8; PACKET_BYTES];
            b[0] = counter;
            let packet = parse_packet(&b);
            assert_eq!(packet.aux.is_some(), counter % 5 == 0, "{counter}");
            assert!(packet.exg_uv.iter().all(|v| v.is_finite()));
        }
        // The skin-conductance formula has a pole; the parser passes what it
        // gives on, and the pipeline is what refuses it.
        let at_pole = (EDA_COEFFICIENT_2 / EDA_COEFFICIENT_1) as f32;
        assert!(!(0.0..1000.0).contains(&eda_microsiemens(at_pole)));
        assert!(eda_microsiemens(0.0) < 0.0);
    }

    #[test]
    fn a_datagram_is_one_to_twenty_five_whole_packets() {
        for (bytes, packets) in [
            (0, None),
            (1, None),
            (113, None),
            (114, Some(1)),
            (115, None),
            (228, Some(2)),
            (25 * 114, Some(25)),
            (25 * 114 + 1, None),
            (26 * 114, None),
            (100 * 114, None),
        ] {
            assert_eq!(packet_count(bytes), packets, "{bytes} bytes");
            let parsed = parse_datagram(&vec![0u8; bytes]);
            assert_eq!(parsed.map(|p| p.len()), packets);
            assert_eq!(is_stream_length(bytes), bytes != 0 && bytes % 114 == 0);
        }
        // The packets of a datagram come out in order.
        let mut bytes = vec![0u8; 3 * PACKET_BYTES];
        for (i, packet) in bytes.chunks_exact_mut(PACKET_BYTES).enumerate() {
            packet[0] = 7 + i as u8;
        }
        let counters: Vec<u8> = parse_datagram(&bytes)
            .unwrap()
            .iter()
            .map(|p| p.counter)
            .collect();
        assert_eq!(counters, [7, 8, 9]);
    }

    // ---- filters ---------------------------------------------------------------

    #[test]
    fn the_butterworth_sections_have_the_textbook_qs() {
        close(butterworth_qs::<1>()[0], FRAC_1_SQRT_2, 1e-12);
        let [a, b] = butterworth_qs::<2>();
        close(a, 0.541_196_1, 1e-6);
        close(b, 1.306_563, 1e-6);
        let [a, b, c] = butterworth_qs::<3>();
        close(a, 0.517_638_1, 1e-6);
        close(b, FRAC_1_SQRT_2, 1e-9);
        close(c, 1.931_851_7, 1e-6);
    }

    #[test]
    fn the_mains_notch_removes_the_hum_and_little_else() {
        let mut fifty = [mains_notch(Mains::Hz50, 1.0)];
        assert!(gain(&mut fifty, FS, 50.0) < 0.02);
        assert!(gain(&mut fifty, FS, 10.0) > 0.98);
        assert!(gain(&mut fifty, FS, 45.0) > 0.95);
        assert!(gain(&mut fifty, FS, 55.0) > 0.95);
        let mut sixty = [mains_notch(Mains::Hz60, 1.0)];
        assert!(gain(&mut sixty, FS, 60.0) < 0.02);
        assert!(gain(&mut sixty, FS, 50.0) > 0.95);
        let mut off = [mains_notch(Mains::Off, 1.0)];
        for hz in [10.0, 50.0, 60.0] {
            close(gain(&mut off, FS, hz), 1.0, 1e-9);
        }
        // EMG takes the second harmonic out too.
        for (mains, hum) in [(Mains::Hz50, 50.0), (Mains::Hz60, 60.0)] {
            let mut notch = EmgChannel::new(mains, (20.0, 120.0)).notch;
            assert!(gain(&mut notch, FS, hum) < 0.02);
            assert!(gain(&mut notch, FS, 2.0 * hum) < 0.02);
            assert!(gain(&mut notch, FS, 80.0) > 0.95);
        }
    }

    #[test]
    fn the_eeg_band_passes_one_to_forty_hertz() {
        close(gain(&mut eeg_band(1.0, 40.0), FS, 10.0), 1.0, 0.03);
        close(gain(&mut eeg_band(1.0, 40.0), FS, 20.0), 1.0, 0.03);
        // Butterworth: 3 dB down at each edge.
        close(gain(&mut eeg_band(1.0, 40.0), FS, 1.0), FRAC_1_SQRT_2, 0.03);
        close(
            gain(&mut eeg_band(1.0, 40.0), FS, 40.0),
            FRAC_1_SQRT_2,
            0.03,
        );
        assert!(gain(&mut eeg_band(1.0, 40.0), FS, 0.1) < 0.02);
        assert!(gain(&mut eeg_band(1.0, 40.0), FS, 100.0) < 0.02);
    }

    #[test]
    fn each_power_band_keeps_its_own_rhythm_and_refuses_the_others() {
        let centres = [2.5, 6.0, 10.5, 21.5, 35.0];
        for (i, (low, high)) in BANDS.into_iter().enumerate() {
            for (j, hz) in centres.into_iter().enumerate() {
                let g = gain(&mut power_band(low, high), FS, hz);
                if i == j {
                    assert!(g > 0.8, "band {i} at its own {hz} Hz: {g}");
                } else {
                    assert!(g < 0.45, "band {i} at {hz} Hz: {g}");
                }
            }
        }
        assert_eq!(
            BANDS,
            [
                (1.0, 4.0),
                (4.0, 8.0),
                (8.0, 13.0),
                (13.0, 30.0),
                (30.0, 40.0)
            ]
        );
    }

    #[test]
    fn the_emg_and_pulse_bands_sit_where_their_signals_are() {
        let mut emg = EmgChannel::new(Mains::Off, (20.0, 120.0)).band;
        assert!(gain(&mut emg, FS, 70.0) > 0.95);
        assert!(gain(&mut emg, FS, 2.0) < 0.02);
        close(gain(&mut emg, FS, 20.0), FRAC_1_SQRT_2, 0.03);
        let mut pulse = Pulse::new((0.5, 4.0)).band;
        assert!(gain(&mut pulse, AUX_FS, 1.2) > 0.9);
        assert!(gain(&mut pulse, AUX_FS, 0.05) < 0.02);
        assert!(gain(&mut pulse, AUX_FS, 20.0) < 0.05);
    }

    #[test]
    fn a_primed_filter_starts_settled() {
        // An electrode offset of 30 mV: a cold high-pass rings for seconds.
        let mut cold = eeg_band(1.0, 40.0);
        let rung = (0..250).map(|_| run_chain(&mut cold, 30_000.0).abs());
        assert!(rung.fold(0.0, f64::max) > 1000.0);
        let mut primed = eeg_band(1.0, 40.0);
        assert!(prime_chain(&mut primed, 30_000.0).abs() < 1e-3);
        for _ in 0..500 {
            assert!(run_chain(&mut primed, 30_000.0).abs() < 1e-3);
        }
        // A low-pass settles on the value itself.
        let mut low = Biquad::lowpass(FS, 10.0, FRAC_1_SQRT_2);
        close(low.prime(123.0), 123.0, 1e-9);
        close(low.step(123.0), 123.0, 1e-9);
        // Priming on a value that is no number is priming on zero.
        let mut odd = Biquad::lowpass(FS, 10.0, FRAC_1_SQRT_2);
        assert_eq!(odd.prime(f64::NAN), 0.0);
        assert_eq!(odd.step(0.0), 0.0);
    }

    #[test]
    fn a_filter_recovers_from_a_sample_that_is_no_number() {
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let mut filter = Biquad::lowpass(FS, 10.0, FRAC_1_SQRT_2);
            filter.prime(5.0);
            assert_eq!(filter.step(bad), 0.0);
            assert_eq!((filter.z1, filter.z2), (0.0, 0.0));
            let mut last = 0.0;
            for _ in 0..500 {
                last = filter.step(5.0);
                assert!(last.is_finite());
            }
            close(last, 5.0, 1e-6);
        }
    }

    // ---- the running range -----------------------------------------------------

    #[test]
    fn the_running_range_is_the_5th_to_95th_percentile_of_the_last_minute() {
        let mut range = Adaptive::new(1.0);
        // Nothing is normalised before two seconds of data exist.
        for i in 0..TRACK_WARMUP - 1 {
            range.push(i as f64);
            assert!(!range.ready);
            assert_eq!((range.unit(5.0), range.centred(5.0)), (0.0, 0.5));
        }
        range.push(0.0);
        assert!(range.ready);

        let mut range = Adaptive::new(1.0);
        for i in 0..TRACK_LEN {
            range.push(i as f64);
        }
        close(range.low, 29.95, 1e-9);
        close(range.high, 569.05, 1e-9);
        close(range.unit(29.95), 0.0, 1e-12);
        assert_eq!(range.unit(-1e9), 0.0);
        close(range.unit(299.5), 0.5, 1e-12);
        close(range.unit(569.05), 1.0, 1e-12);
        assert_eq!(range.unit(1e9), 1.0);
        close(range.centred(299.5), 0.5, 1e-12);
        assert_eq!(range.centred(1e9), 1.0);
        assert_eq!(range.unit(f64::NAN), 0.0);
        // A minute later the old values are gone.
        for i in 0..TRACK_LEN {
            range.push(1000.0 + i as f64);
        }
        assert_eq!(range.ring.len(), TRACK_LEN);
        close(range.low, 1029.95, 1e-9);
        close(range.high, 1569.05, 1e-9);
        // What is no number is not data.
        let before = (range.low, range.high, range.head);
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            for _ in 0..50 {
                range.push(bad);
            }
        }
        assert_eq!((range.low, range.high, range.head), before);
    }

    #[test]
    fn the_running_range_never_stretches_rest_noise_to_full_scale() {
        let mut range = Adaptive::new(5.0);
        for i in 0..100 {
            range.push(2.0 + 0.1 * tone(0.31, f64::from(i)));
        }
        assert!(range.high - range.low < 0.25);
        assert_eq!(range.span(), 5.0);
        assert!(range.unit(2.1) < 0.05);
        close(range.centred(range.mid()), 0.5, 1e-12);

        assert_eq!(percentile(&[], 0.5), 0.0);
        assert_eq!(percentile(&[7.0], 0.95), 7.0);
        assert_eq!(percentile(&[0.0, 10.0], 0.5), 5.0);
        assert_eq!(percentile(&[0.0, 10.0, 20.0], 1.0), 20.0);
    }

    #[test]
    fn heart_rate_and_motion_have_fixed_ranges() {
        assert_eq!(
            [hr_unit(40.0), hr_unit(110.0), hr_unit(180.0)],
            [0.0, 0.5, 1.0]
        );
        assert_eq!(
            [hr_unit(0.0), hr_unit(400.0), hr_unit(f64::NAN)],
            [0.0, 1.0, 0.0]
        );
        assert_eq!(
            [motion_unit(0.0), motion_unit(125.0), motion_unit(250.0)],
            [0.0, 0.5, 1.0]
        );
        assert_eq!(
            [
                motion_unit(1e6),
                motion_unit(f64::INFINITY),
                motion_unit(-3.0)
            ],
            [1.0, 0.0, 0.0]
        );
    }

    // ---- the 1 euro filter -----------------------------------------------------

    #[test]
    fn the_one_euro_filter_lags_a_step_and_never_passes_it() {
        let dt = 1.0 / 60.0;
        // Off is the value itself.
        let mut off = OneEuro::default();
        for x in [0.0, 1.0, 0.3, -2.0] {
            assert_eq!(off.step(x, dt, None), x);
        }
        let mut after_100_ms = Vec::new();
        for smoothing in [Smoothing::Light, Smoothing::Medium, Smoothing::Heavy] {
            let preset = smoothing.preset();
            let mut filter = OneEuro::default();
            // The first value passes: there is nothing to smooth it against.
            assert_eq!(filter.step(0.0, dt, preset), 0.0);
            let mut last = 0.0;
            for n in 0..600 {
                let y = filter.step(1.0, dt, preset);
                assert!((last..=1.0).contains(&y), "{smoothing:?} overshot at {n}");
                last = y;
                if n == 5 {
                    after_100_ms.push(y);
                }
            }
            assert!(last > 0.999, "{smoothing:?} settled at {last}");
        }
        // Heavier is slower.
        assert!(after_100_ms[0] > after_100_ms[1] && after_100_ms[1] > after_100_ms[2]);
        assert!(after_100_ms[2] < 0.9);
        // Switching smoothing on starts from where the output is.
        let mut filter = OneEuro::default();
        filter.step(0.8, dt, None);
        close(filter.step(0.8, dt, Smoothing::Heavy.preset()), 0.8, 1e-12);
        // A poisoned state starts over on the next value.
        let mut filter = OneEuro {
            x: f64::NAN,
            dx: 0.0,
            primed: true,
        };
        assert_eq!(filter.step(0.25, dt, Smoothing::Heavy.preset()), 0.25);
    }

    // ---- band power ----------------------------------------------------------

    /// 20 µV of `hz` on every EEG channel, nothing elsewhere.
    fn eeg_tone(hz: f64) -> impl FnMut(u64, f64) -> Packet {
        move |_, t| exg_packet(|k| if is_eeg(k) { 20.0 * tone(hz, t) } else { 0.0 })
    }

    #[test]
    fn a_ten_hertz_rhythm_is_alpha() {
        let mut pipeline = Pipeline::new(config(|c| c.eeg_filter = EegFilter::Band));
        drive(&mut pipeline, 20.0, eeg_tone(10.0));
        let unit = pipeline.outputs(pipeline.time());
        assert!(band(&unit, 2) > 0.8, "relative alpha {}", band(&unit, 2));
        close((0..5).map(|i| band(&unit, i)).sum::<f64>(), 1.0, 1e-4);
        // Raw is the mean square in µV²: 200 for a 20 µV sine, less what the
        // band's own edges take.
        pipeline.set_config(config(|c| {
            c.eeg_filter = EegFilter::Band;
            c.range = Range::Raw;
        }));
        let raw = pipeline.outputs(pipeline.time());
        assert!((150.0..205.0).contains(&band(&raw, 2)), "{}", band(&raw, 2));
        // Engagement is beta over alpha plus theta: next to nothing here.
        assert!(unit[OUT_ENGAGEMENT] < 0.1);
        let ratio = band(&raw, 3) / (band(&raw, 2) + band(&raw, 1));
        close(f64::from(raw[OUT_ENGAGEMENT]), ratio, 1e-4);
        close(f64::from(unit[OUT_ENGAGEMENT]), ratio / (1.0 + ratio), 1e-4);
    }

    #[test]
    fn each_rhythm_lands_in_its_own_band() {
        for (index, hz) in [2.0, 6.0, 10.0, 20.0, 35.0].into_iter().enumerate() {
            let mut pipeline = Pipeline::new(config(|c| c.eeg_filter = EegFilter::Band));
            drive(&mut pipeline, 20.0, eeg_tone(hz));
            let out = pipeline.outputs(pipeline.time());
            assert!(band(&out, index) > 0.7, "{hz} Hz: {}", band(&out, index));
        }
        // No signal at all is no band at all, not a division by zero.
        let mut silent = Pipeline::new(Config::default());
        drive(&mut silent, 5.0, |_, _| exg_packet(|_| 0.0));
        let out = silent.outputs(silent.time());
        assert_eq!(out[OUT_BAND0..=OUT_ENGAGEMENT], [0.0f32; 6]);
    }

    #[test]
    fn the_region_chooses_which_sites_are_averaged() {
        // 20 Hz on the frontal pair, 10 Hz on the occipital pair.
        let mut pipeline = Pipeline::new(config(|c| c.eeg_filter = EegFilter::Band));
        drive(&mut pipeline, 20.0, |_, t| {
            exg_packet(|k| match k {
                8 | 9 => 20.0 * tone(20.0, t),
                14 | 15 => 20.0 * tone(10.0, t),
                _ => 0.0,
            })
        });
        let mut read = |region: EegRegion| {
            pipeline.set_config(config(|c| {
                c.eeg_filter = EegFilter::Band;
                c.eeg_region = region;
            }));
            pipeline.outputs(pipeline.time())
        };
        let frontal = read(EegRegion::Frontal);
        assert!(band(&frontal, 3) > 0.8);
        assert!(frontal[OUT_ENGAGEMENT] > 0.8);
        let occipital = read(EegRegion::Occipital);
        assert!(band(&occipital, 2) > 0.8);
        assert!(occipital[OUT_ENGAGEMENT] < 0.1);
        for quiet in [EegRegion::Central, EegRegion::Parietal] {
            assert_eq!(read(quiet)[OUT_BAND0..=OUT_ENGAGEMENT], [0.0f32; 6]);
        }
        let all = read(EegRegion::All);
        assert!(band(&all, 2) > 0.3 && band(&all, 3) > 0.3);
    }

    #[test]
    fn the_blink_filter_takes_blinks_out_of_the_frontal_channels() {
        // 10 µV of alpha on F1 and F2. A blink every 2 s on the vertical EOG
        // leaks into both at 30 %.
        // `railed`: those three amplifiers sit at their rail from 30 s to 32 s.
        let run = |filter: EegFilter, blinks: bool, railed: bool| {
            let mut pipeline = Pipeline::new(config(|c| {
                c.eeg_filter = filter;
                c.eeg_region = EegRegion::Frontal;
                c.range = Range::Raw;
            }));
            drive(&mut pipeline, 60.0, |_, t| {
                let since = t % 2.0 - 0.5;
                let blink = if blinks {
                    200.0 * (-(since / 0.07).powi(2)).exp()
                } else {
                    0.0
                };
                let rail = railed && (30.0..32.0).contains(&t);
                exg_packet(|k| match k {
                    EOG_V_CHANNEL | 8 | 9 if rail => 1.125e6,
                    EOG_V_CHANNEL => blink,
                    8 | 9 => 10.0 * tone(10.0, t) + 0.3 * blink,
                    _ => 0.0,
                })
            });
            pipeline.outputs(pipeline.time())
        };
        let pure = run(EegFilter::Band, false, false);
        let dirty = run(EegFilter::Band, true, false);
        let clean = run(EegFilter::BandBlink, true, false);
        // The blink is slow: it fills delta.
        assert!(band(&dirty, 0) > 20.0 * band(&pure, 0).max(0.05));
        assert!(
            band(&clean, 0) < 0.2 * band(&dirty, 0),
            "delta {} cleaned from {}",
            band(&clean, 0),
            band(&dirty, 0)
        );
        // And the rhythm that was there stays.
        close(band(&clean, 2), band(&pure, 2), 0.2 * band(&pure, 2));
        // With no blink the filter changes nothing to speak of.
        let idle = run(EegFilter::BandBlink, false, false);
        close(band(&idle, 2), band(&pure, 2), 0.05 * band(&pure, 2));
        // Two seconds of rail teach it nothing: half a minute later it
        // cleans as it did before.
        let railed = run(EegFilter::BandBlink, true, true);
        assert!(
            band(&railed, 0) < 0.2 * band(&dirty, 0),
            "delta {} after a rail, {} uncleaned",
            band(&railed, 0),
            band(&dirty, 0)
        );
        close(band(&railed, 2), band(&pure, 2), 0.2 * band(&pure, 2));
    }

    #[test]
    fn the_blink_filter_survives_what_no_filter_should_be_fed() {
        let mut rls = Rls::new();
        let u = [1.0, 0.5, 0.25, -1.0, -0.5, -0.25];
        for _ in 0..100 {
            assert!(rls.step(3.0, &u).is_finite());
        }
        // The references come to predict a constant.
        assert!(rls.step(3.0, &u).abs() < 1e-3);
        // An artefact teaches nothing and is passed on as it came: not a
        // number, a rail, on the channel or on a reference.
        let learned = rls.w;
        for bad in [f64::NAN, f64::INFINITY, 1.125e6, -1.125e6] {
            assert!(rls.step(bad, &u).is_finite());
            assert_eq!(rls.step(2.0, &[bad; RLS_WEIGHTS]), 2.0);
            assert_eq!(rls.w, learned);
            assert_eq!(rls.hold, RLS_HOLD_SAMPLES);
        }
        // It waits out the filters' ringing, the channel passed through...
        for _ in 0..RLS_HOLD_SAMPLES {
            assert_eq!(rls.step(3.0, &u), 3.0);
        }
        assert_eq!((rls.hold, rls.w), (0, learned));
        // ...then cleans and learns again.
        assert!(rls.step(3.0, &u).abs() < 1e-3);
        rls.step(4.0, &u);
        assert_ne!(rls.w, learned);
        // A blink of half a millivolt is no artefact.
        assert_eq!(RLS_LIMIT_UV, 1000.0);
        // Silent references for a long time: P is started over, not overflowed.
        let mut rls = Rls::new();
        for _ in 0..400_000 {
            assert!(rls.step(1.0, &[0.0; RLS_WEIGHTS]).is_finite());
        }
        let trace: f64 = (0..RLS_WEIGHTS).map(|i| rls.p[i][i]).sum();
        assert!(trace.is_finite() && trace <= 1e9 * 1.001);
    }

    // ---- EMG -------------------------------------------------------------------

    /// 40 µV of 70 Hz for 0.6 s every 3 s on the third EMG channel, 2 µV at
    /// rest, on top of an electrode offset.
    fn burst(_: u64, t: f64) -> Packet {
        exg_packet(|k| {
            if k == EMG_CHANNELS[2] {
                let amplitude = if t % 3.0 < 0.6 { 40.0 } else { 2.0 };
                900.0 + amplitude * tone(70.0, t)
            } else {
                0.0
            }
        })
    }

    #[test]
    fn a_muscle_burst_raises_its_own_channel() {
        let mut pipeline = Pipeline::new(Config::default());
        let read = |pipeline: &mut Pipeline, mode: EmgMode, range: Range| {
            pipeline.set_config(config(|c| {
                c.emg_mode = mode;
                c.range = range;
            }));
            pipeline.outputs(pipeline.time())
        };
        let mine = OUT_EMG1 + 2;

        // 0.4 s into the tenth burst.
        drive(&mut pipeline, 27.4, burst);
        let raw = read(&mut pipeline, EmgMode::Envelope, Range::Raw);
        // The RMS of a 40 µV sine is 28 µV.
        assert!((20.0..40.0).contains(&raw[mine]), "{}", raw[mine]);
        let unit = read(&mut pipeline, EmgMode::Envelope, Range::Unit);
        assert!(unit[mine] > 0.8, "{}", unit[mine]);
        for range in [Range::Unit, Range::Raw] {
            let switched = read(&mut pipeline, EmgMode::OnOff, range);
            assert_eq!(switched[mine], 1.0);
            assert_eq!(switched[OUT_EMG], 1.0);
        }
        for out in [raw, unit] {
            // `emg` is the strongest channel; the silent ones stay at zero.
            assert_eq!(out[OUT_EMG], out[mine]);
            for other in (0..6).filter(|i| *i != 2) {
                assert_eq!(out[OUT_EMG1 + other], 0.0);
            }
        }

        // At rest, 1.4 s after it.
        drive(&mut pipeline, 1.6, burst);
        let raw = read(&mut pipeline, EmgMode::Envelope, Range::Raw);
        assert!(raw[mine] < 3.0, "{}", raw[mine]);
        let unit = read(&mut pipeline, EmgMode::Envelope, Range::Unit);
        assert!(unit[mine] < 0.1, "{}", unit[mine]);
        for range in [Range::Unit, Range::Raw] {
            let switched = read(&mut pipeline, EmgMode::OnOff, range);
            assert_eq!(switched[mine], 0.0);
            assert_eq!(switched[OUT_EMG], 0.0);
        }
    }

    #[test]
    fn the_on_off_switch_needs_amplitude_and_duration() {
        let mut pipeline = Pipeline::new(Config::default());
        drive(&mut pipeline, 30.0, burst);
        let channel = &pipeline.emg[2];
        assert!(channel.tracker.ready && !channel.on);
        // Count the switch's turns over five more bursts.
        let mut turns = 0;
        let mut on = false;
        let mut longest_on = 0u32;
        let mut run = 0u32;
        for _ in 0..(15.0 * FS) as u64 {
            drive(&mut pipeline, 1.0 / FS, burst);
            let now = pipeline.emg[2].on;
            if now != on {
                turns += 1;
                on = now;
                run = 0;
            }
            if on {
                run += 1;
                longest_on = longest_on.max(run);
            }
        }
        // On once and off once per burst: no chatter at either edge.
        assert_eq!(turns, 10);
        // A 0.6 s burst is 150 samples, give or take the envelope's 150 ms.
        assert!((130..=215).contains(&longest_on), "{longest_on}");
    }

    #[test]
    fn the_on_off_switch_has_two_levels_and_two_waits() {
        let mut channel = EmgChannel::new(Mains::Off, (20.0, 120.0));
        let turn = |channel: &mut EmgChannel, envelope: f64, samples: u32| {
            channel.envelope = envelope;
            for _ in 0..samples {
                channel.switch();
            }
            channel.on
        };
        // No running range yet: never on.
        assert!(!turn(&mut channel, 1e6, 100));
        // A range of 0..100.
        for i in 0..TRACK_WARMUP {
            channel.tracker.push(if i % 2 == 0 { 0.0 } else { 100.0 });
        }
        assert_eq!((channel.tracker.low, channel.tracker.high), (0.0, 100.0));
        // Above half of it, one sample short of long enough.
        assert!(!turn(&mut channel, 60.0, ONOFF_ON_SAMPLES - 1));
        // A dip starts the wait over.
        assert!(!turn(&mut channel, 40.0, 1));
        assert!(!turn(&mut channel, 60.0, ONOFF_ON_SAMPLES - 1));
        assert!(turn(&mut channel, 60.0, 1));
        // Between the two levels it stays as it is.
        assert!(turn(&mut channel, 30.0, 1000));
        // Below a quarter, one sample short, a rise, then long enough.
        assert!(turn(&mut channel, 20.0, ONOFF_OFF_SAMPLES - 1));
        assert!(turn(&mut channel, 30.0, 1));
        assert!(turn(&mut channel, 20.0, ONOFF_OFF_SAMPLES - 1));
        assert!(!turn(&mut channel, 20.0, 1));
        assert!(!turn(&mut channel, 40.0, 1000));
        assert_eq!((ONOFF_ON_SAMPLES, ONOFF_OFF_SAMPLES), (8, 15));
    }

    // ---- blink and EOG -----------------------------------------------------------

    /// How often the blink detector fired while `seconds` of `signal` (µV on
    /// the vertical EOG, over an electrode offset) went by.
    fn blinks(pipeline: &mut Pipeline, seconds: f64, signal: impl Fn(f64) -> f64) -> usize {
        let mut count = 0;
        let mut last = pipeline.blink.last_fire;
        for _ in 0..(seconds * FS).round() as u64 {
            let t = pipeline.time();
            pipeline.push_packet(&exg_packet(|k| {
                if k == EOG_V_CHANNEL {
                    2200.0 + signal(t)
                } else {
                    0.0
                }
            }));
            if pipeline.blink.last_fire != last {
                last = pipeline.blink.last_fire;
                count += 1;
            }
        }
        count
    }

    #[test]
    fn every_blink_fires_once() {
        let mut pipeline = Pipeline::new(Config::default());
        let bumps = |t: f64| 150.0 * (-((t % 3.0 - 1.5) / 0.07).powi(2)).exp();
        assert_eq!(blinks(&mut pipeline, 21.0, bumps), 7);
        // The output is a pulse: one at the blink, 1/e after 150 ms, gone
        // after a second and a half.
        let fired = pipeline.blink.last_fire.unwrap();
        close(fired, 19.5, 0.1);
        assert_eq!(pipeline.outputs(fired)[OUT_BLINK], 1.0);
        let later = f64::from(pipeline.outputs(fired + PULSE_TAU_S)[OUT_BLINK]);
        close(later, (-1.0f64).exp(), 1e-6);
        assert!(pipeline.outputs(fired + 1.5)[OUT_BLINK] < 1e-4);
        // Raw is the same pulse: an event has no unit.
        pipeline.set_config(config(|c| c.range = Range::Raw));
        assert_eq!(pipeline.outputs(fired)[OUT_BLINK], 1.0);
    }

    #[test]
    fn a_drift_is_no_blink_and_a_change_of_gaze_is_one() {
        let mut pipeline = Pipeline::new(Config::default());
        assert_eq!(blinks(&mut pipeline, 20.0, |t| 10.0 * t), 0);
        let mut pipeline = Pipeline::new(Config::default());
        let step = |t: f64| if t < 5.0 { 0.0 } else { 150.0 };
        assert_eq!(blinks(&mut pipeline, 20.0, step), 1);
        // And the detector is ready for the next blink afterwards.
        let bump = |t: f64| 150.0 + 150.0 * (-((t - 22.0) / 0.07).powi(2)).exp();
        assert_eq!(blinks(&mut pipeline, 4.0, bump), 1);
        // No blink at all: the output stays at zero.
        let mut pipeline = Pipeline::new(Config::default());
        assert_eq!(blinks(&mut pipeline, 5.0, |_| 0.0), 0);
        assert_eq!(pipeline.outputs(pipeline.time())[OUT_BLINK], 0.0);
    }

    #[test]
    fn a_gaze_from_side_to_side_spans_the_eog_output() {
        // 60 µV one way for 3 s, then the other, over an electrode offset.
        let gaze = |_: u64, t: f64| {
            exg_packet(|k| {
                if k == EOG_H_CHANNEL {
                    let side = if (t / 3.0) as u64 % 2 == 0 {
                        60.0
                    } else {
                        -60.0
                    };
                    -1500.0 + side
                } else {
                    0.0
                }
            })
        };
        let mut pipeline = Pipeline::new(Config::default());
        let read = |pipeline: &mut Pipeline, range: Range| {
            pipeline.set_config(config(|c| c.range = range));
            pipeline.outputs(pipeline.time())
        };
        drive(&mut pipeline, 31.5, gaze);
        let unit = read(&mut pipeline, Range::Unit);
        assert!(unit[OUT_EOG_H] > 0.9, "{}", unit[OUT_EOG_H]);
        // A channel that does not move sits in the middle.
        assert_eq!(unit[OUT_EOG_V], 0.5);
        let raw = read(&mut pipeline, Range::Raw);
        close(f64::from(raw[OUT_EOG_H]), 60.0, 8.0);
        assert_eq!(raw[OUT_EOG_V], 0.0);
        drive(&mut pipeline, 3.0, gaze);
        let unit = read(&mut pipeline, Range::Unit);
        assert!(unit[OUT_EOG_H] < 0.1, "{}", unit[OUT_EOG_H]);
        close(
            f64::from(read(&mut pipeline, Range::Raw)[OUT_EOG_H]),
            -60.0,
            8.0,
        );
    }

    // ---- skin conductance, pulse, motion ------------------------------------------

    #[test]
    fn skin_conductance_gives_a_level_and_a_response_that_fades() {
        let mut pipeline = Pipeline::new(config(|c| c.range = Range::Raw));
        let level = |us: f64| move |n: u64, _: f64| aux_packet(n, || aux(us, 100_000.0, [0.0; 3]));
        let read = |pipeline: &mut Pipeline| {
            let out = pipeline.outputs(pipeline.time());
            (
                f64::from(out[OUT_EDA_LEVEL]),
                f64::from(out[OUT_EDA_RESPONSE]),
            )
        };
        drive(&mut pipeline, 30.0, level(4.0));
        let (tonic, response) = read(&mut pipeline);
        close(tonic, 4.0, 0.01);
        close(response, 0.0, 1e-6);
        // What the formula's pole can give is no conductance: the level holds.
        for bad in [
            f64::NAN,
            f64::INFINITY,
            f64::NEG_INFINITY,
            -3.0,
            0.0,
            1000.0,
            1e12,
        ] {
            drive(&mut pipeline, 1.0, level(bad));
            close(read(&mut pipeline).0, 4.0, 0.01);
        }
        // A step of half a microsiemens is a response...
        drive(&mut pipeline, 2.0, level(4.5));
        let (tonic, response) = read(&mut pipeline);
        close(tonic, 4.5, 0.01);
        assert!((0.35..0.5).contains(&response), "{response}");
        pipeline.set_config(Config::default());
        let unit = pipeline.outputs(pipeline.time());
        assert!(unit[OUT_EDA_RESPONSE] > 0.9);
        assert!(unit[OUT_EDA_LEVEL] > 0.9);
        // ...that fades as the baseline catches up.
        pipeline.set_config(config(|c| c.range = Range::Raw));
        drive(&mut pipeline, 60.0, level(4.5));
        let (tonic, response) = read(&mut pipeline);
        close(tonic, 4.5, 0.01);
        assert!(response < 0.01, "{response}");
    }

    /// `seconds` of a silent headset whose infrared PPG is `wave(t)`; the
    /// times a beat fired.
    fn beats(pipeline: &mut Pipeline, seconds: f64, wave: impl Fn(f64) -> f64) -> Vec<f64> {
        let mut fired = Vec::new();
        let mut last = pipeline.pulse.fired_at;
        for _ in 0..(seconds * FS).round() as u64 {
            let n = pipeline.samples;
            let t = pipeline.time();
            pipeline.push_packet(&aux_packet(n, || aux(4.0, wave(t), [0.0; 3])));
            if pipeline.pulse.fired_at != last {
                last = pipeline.pulse.fired_at;
                fired.extend(last);
            }
        }
        fired
    }

    fn heartbeat(bpm: f64) -> impl Fn(f64) -> f64 {
        move |t| 100_000.0 + 800.0 * tone(bpm / 60.0, t)
    }

    #[test]
    fn the_pulse_is_counted_at_any_plausible_rate() {
        for bpm in [50.0, 72.0, 110.0, 150.0] {
            let mut pipeline = Pipeline::new(config(|c| c.range = Range::Raw));
            let fired = beats(&mut pipeline, 30.0, heartbeat(bpm));
            let raw = pipeline.outputs(pipeline.time());
            close(f64::from(raw[OUT_HR]), bpm, 2.0);
            close(fired.len() as f64, bpm / 2.0, 1.5);
            for pair in fired.windows(2).skip(2) {
                close(pair[1] - pair[0], 60.0 / bpm, 0.05);
            }
            pipeline.set_config(Config::default());
            let unit = pipeline.outputs(pipeline.time());
            close(f64::from(unit[OUT_HR]), hr_unit(bpm), 0.015);
        }
    }

    #[test]
    fn the_beat_phase_ramps_between_beats_and_the_beat_is_a_pulse() {
        let mut pipeline = Pipeline::new(Config::default());
        beats(&mut pipeline, 20.0, heartbeat(72.0));
        let mut wraps = 0;
        let mut pulses = 0;
        let mut high = 0.0f32;
        let mut low = 1.0f32;
        let mut previous = pipeline.outputs(pipeline.time());
        for _ in 0..(10.0 * FS / 4.0) as u64 {
            beats(&mut pipeline, 4.0 / FS, heartbeat(72.0));
            let out = pipeline.outputs(pipeline.time());
            let phase = out[OUT_BEAT_PHASE];
            assert!((0.0..=1.0).contains(&phase));
            if phase < previous[OUT_BEAT_PHASE] - 0.5 {
                wraps += 1;
            } else {
                assert!(phase >= previous[OUT_BEAT_PHASE], "the phase only rises");
            }
            if out[OUT_BEAT] > previous[OUT_BEAT] + 0.5 {
                pulses += 1;
            } else {
                assert!(out[OUT_BEAT] <= previous[OUT_BEAT], "the pulse only falls");
            }
            high = high.max(phase);
            low = low.min(phase);
            previous = out;
        }
        // Twelve beats in ten seconds at 72 a minute.
        close(f64::from(wraps), 12.0, 1.0);
        close(f64::from(pulses), 12.0, 1.0);
        assert!(high > 0.9 && low < 0.1, "{low}..{high}");
    }

    #[test]
    fn a_pulse_that_stops_is_lost() {
        let mut pipeline = Pipeline::new(Config::default());
        beats(&mut pipeline, 20.0, heartbeat(72.0));
        assert!(pipeline.outputs(pipeline.time())[OUT_HR] > 0.0);
        beats(&mut pipeline, 6.0, |_| 100_000.0);
        for range in [Range::Unit, Range::Raw] {
            pipeline.set_config(config(|c| c.range = range));
            let out = pipeline.outputs(pipeline.time());
            assert_eq!(
                [out[OUT_HR], out[OUT_BEAT], out[OUT_BEAT_PHASE]],
                [0.0, 0.0, 0.0]
            );
        }
        // It is found again, at the new rate.
        beats(&mut pipeline, 15.0, heartbeat(96.0));
        pipeline.set_config(config(|c| c.range = Range::Raw));
        close(
            f64::from(pipeline.outputs(pipeline.time())[OUT_HR]),
            96.0,
            2.0,
        );
        // A flat line was never a pulse.
        let mut flat = Pipeline::new(Config::default());
        assert!(beats(&mut flat, 10.0, |_| 100_000.0).is_empty());
    }

    #[test]
    fn motion_is_the_size_of_the_turn_rate() {
        let mut pipeline = Pipeline::new(Config::default());
        drive(&mut pipeline, 1.0, |n, _| {
            aux_packet(n, || aux(4.0, 100_000.0, [30.0, -40.0, 120.0]))
        });
        // 130 degrees a second, of a full scale of 250.
        let unit = pipeline.outputs(pipeline.time());
        close(f64::from(unit[OUT_MOTION]), 0.52, 1e-6);
        pipeline.set_config(config(|c| c.range = Range::Raw));
        close(
            f64::from(pipeline.outputs(pipeline.time())[OUT_MOTION]),
            130.0,
            1e-4,
        );
        assert_eq!(pipeline.battery, Some(50));
        // A reading that is no number keeps the last one.
        drive(&mut pipeline, 1.0, |n, _| {
            aux_packet(n, || aux(4.0, 100_000.0, [f64::NAN, 0.0, 0.0]))
        });
        close(
            f64::from(pipeline.outputs(pipeline.time())[OUT_MOTION]),
            130.0,
            1e-4,
        );
        // The battery byte is a percentage whatever it says.
        drive(&mut pipeline, 0.1, |n, _| {
            aux_packet(n, || Aux {
                battery: 255,
                ..aux(4.0, 100_000.0, [0.0; 3])
            })
        });
        assert_eq!(pipeline.battery, Some(100));
    }

    #[test]
    fn a_left_out_sensor_feeds_no_output() {
        // Raw and unsmoothed, so every reading is the value itself.
        let raw = |off: u32| {
            config(|c| {
                c.range = Range::Raw;
                c.smoothing = Smoothing::Off;
                c.sensors_off = off;
            })
        };
        let (mut pipeline, _) = simulate(raw(0), 20.0);
        let now = pipeline.time();
        let all = pipeline.outputs(now);
        let with = |pipeline: &mut Pipeline, off: u32| {
            pipeline.set_config(raw(off));
            pipeline.outputs(now)
        };
        let eeg_off = ((1 << EEG_COUNT) - 1) << EEG_FIRST_CHANNEL;

        // The band powers average over the used electrodes of the region…
        let o1 = 6;
        let out = with(&mut pipeline, eeg_off & !(1 << (EEG_FIRST_CHANNEL + o1)));
        for band in 0..5 {
            assert_eq!(out[OUT_BAND0 + band], pipeline.eeg[o1].power[band] as f32);
        }
        // …and with none used every band and the engagement read 0.
        let out = with(&mut pipeline, eeg_off);
        assert_eq!(out[OUT_BAND0..=OUT_ENGAGEMENT], [0.0; 6]);
        assert!(all[OUT_BAND0..=OUT_ENGAGEMENT].iter().all(|v| *v > 0.0));

        // An EMG site: its own output reads 0 and "EMG" is the strongest of the rest.
        let out = with(&mut pipeline, 1 << EMG_CHANNELS[1]);
        assert_eq!(out[OUT_EMG1 + 1], 0.0);
        let rest = (0..6)
            .filter(|i| *i != 1)
            .map(|i| all[OUT_EMG1 + i])
            .fold(0.0f32, f32::max);
        assert_eq!(out[OUT_EMG], rest);
        assert_eq!(
            out[OUT_EMG1..OUT_EMG1 + 6]
                .iter()
                .filter(|v| **v == 0.0)
                .count(),
            1
        );

        // EOG V carries the blink; EOG H only itself.
        let out = with(&mut pipeline, 1 << EOG_V_CHANNEL);
        assert_eq!([out[OUT_BLINK], out[OUT_EOG_V]], [0.0, 0.0]);
        assert_eq!(out[OUT_EOG_H], all[OUT_EOG_H]);
        let out = with(&mut pipeline, 1 << EOG_H_CHANNEL);
        assert_eq!(out[OUT_EOG_H], 0.0);
        assert_eq!(out[OUT_EOG_V], all[OUT_EOG_V]);

        // The skin, the pulse and the head each feed their own outputs only.
        let out = with(&mut pipeline, 1 << TRACE_EDA);
        assert_eq!([out[OUT_EDA_LEVEL], out[OUT_EDA_RESPONSE]], [0.0, 0.0]);
        assert!(all[OUT_EDA_LEVEL] > 0.0);
        let out = with(&mut pipeline, 1 << TRACE_PPG);
        assert_eq!([out[OUT_HR], out[OUT_BEAT], out[OUT_BEAT_PHASE]], [0.0; 3]);
        assert!(all[OUT_HR] > 0.0);
        let out = with(&mut pipeline, 1 << TRACE_GYRO);
        assert_eq!(out[OUT_MOTION], 0.0);
        assert!(all[OUT_MOTION] > 0.0);

        // Every sensor used again: the outputs are what they were.
        assert_eq!(with(&mut pipeline, 0), all);
    }

    #[test]
    fn a_left_out_eog_channel_leaves_the_blink_removal() {
        let mut simulator = Simulator::new();
        let mut pipeline = Pipeline::new(Config::default());
        let mut run = |pipeline: &mut Pipeline, seconds: f64| {
            for _ in 0..(seconds * FS).round() as u64 {
                for packet in parse_datagram(&simulator.datagram(1)).expect("a legal datagram") {
                    pipeline.push_packet(&packet);
                }
            }
        };
        run(&mut pipeline, 10.0);
        let learned = pipeline.rls[0].w;
        assert!(learned.iter().any(|w| *w != 0.0));
        // Both left out: no reference, so nothing more is learned…
        pipeline.set_config(config(|c| {
            c.sensors_off = (1 << EOG_H_CHANNEL) | (1 << EOG_V_CHANNEL)
        }));
        run(&mut pipeline, 5.0);
        assert_eq!(pipeline.rls[0].w, learned);
        // …and used again, it learns on.
        pipeline.set_config(Config::default());
        run(&mut pipeline, 2.0);
        assert_ne!(pipeline.rls[0].w, learned);
    }

    #[test]
    fn a_band_with_no_lower_edge_is_its_low_pass_alone_exactly() {
        // So the EOG and EDA filters are, bit for bit, the ones the stream
        // ran before bands could be chosen.
        for (fs, high) in [(FS, 10.0), (AUX_FS, 3.0)] {
            let mut alone = Biquad::lowpass(fs, high, FRAC_1_SQRT_2);
            let mut band = low_band(fs, 0.0, high);
            let mut x = 0.0;
            for n in 0..2000 {
                x = 300.0 + 80.0 * (f64::from(n) * 0.37).sin();
                assert_eq!(alone.step(x).to_bits(), run_chain(&mut band, x).to_bits());
            }
            assert_eq!(
                alone.prime(x).to_bits(),
                prime_chain(&mut band, x).to_bits()
            );
        }
        // Spelt out, each group's own band is the group's own.
        let args = ConfigArgs {
            bands: BAND_PRESETS,
            ..ConfigArgs::default()
        };
        assert_eq!(Config::decode(&args), Config::default());
        for (group, [low, high]) in BAND_PRESETS.into_iter().enumerate() {
            let hz = (f64::from(low) / 10.0, f64::from(high) / 10.0);
            assert_eq!(Config::default().band_hz(group), hz);
        }
    }

    #[test]
    fn a_chosen_band_is_the_band_the_outputs_are_made_from() {
        // Raw and unsmoothed, so every reading is the value itself.
        let raw = |bands: [[u16; 2]; BAND_GROUPS.len()]| {
            config(|c| {
                c.range = Range::Raw;
                c.smoothing = Smoothing::Off;
                c.bands = bands;
            })
        };
        let own = [[0, 0]; BAND_GROUPS.len()];
        let with = |group: usize, band: [u16; 2]| {
            let mut bands = own;
            bands[group] = band;
            bands
        };
        let mean = |frames: &[[f32; OUTPUT_COUNT]], i: usize| {
            let tail = &frames[frames.len() / 2..];
            tail.iter().map(|f| f64::from(f[i])).sum::<f64>() / tail.len() as f64
        };
        let (base, own_frames) = simulate(raw(own), 20.0);

        // EEG 1–20 Hz: gamma (30–40 Hz) is above the band, and its share of
        // the power all but goes.
        let (_, frames) = simulate(raw(with(BAND_EEG, [10, 200])), 20.0);
        let gamma = OUT_BAND0 + 4;
        assert!(mean(&own_frames, gamma) > 0.0);
        assert!(mean(&frames, gamma) < mean(&own_frames, gamma) / 10.0);

        // EMG 50–120 Hz: a higher high-pass takes more off every frequency.
        let (_, frames) = simulate(raw(with(BAND_EMG, [500, 1200])), 20.0);
        assert!(mean(&frames, OUT_EMG) < mean(&own_frames, OUT_EMG));

        // EOG with a 1 Hz high-pass: the electrode offset is gone.
        let (pipeline, _) = simulate(raw(with(BAND_EOG, [10, 100])), 20.0);
        for i in 0..2 {
            assert!(
                pipeline.eog[i].value.abs() < base.eog[i].value.abs() / 10.0,
                "{i}"
            );
        }

        // EDA with a 0.5 Hz high-pass: the slow level is gone too.
        let (pipeline, _) = simulate(raw(with(BAND_EDA, [5, 30])), 20.0);
        assert!(base.eda.level > 1.0);
        assert!(pipeline.eda.level.abs() < base.eda.level / 10.0);

        // The pulse in 0.7–3 Hz still beats at the simulator's rate.
        let (_, frames) = simulate(raw(with(BAND_PULSE, [7, 30])), 20.0);
        let hr = f64::from(frames[frames.len() - 1][OUT_HR]);
        assert!((hr - SIMULATED_BPM).abs() < 3.0, "{hr}");
    }

    #[test]
    fn a_band_changed_mid_stream_is_settled_and_moves_no_other_group() {
        let mut simulator = Simulator::new();
        let mut pipeline = Pipeline::new(Config::default());
        let mut run = |pipeline: &mut Pipeline, seconds: f64| {
            for _ in 0..(seconds * FS).round() as u64 {
                for packet in parse_datagram(&simulator.datagram(1)).expect("a legal datagram") {
                    pipeline.push_packet(&packet);
                }
            }
        };
        run(&mut pipeline, 20.0);
        let delta = pipeline.outputs(pipeline.time())[OUT_BAND0];
        let emg = (pipeline.emg[0].tracker.low, pipeline.emg[0].tracker.high);
        let eog = (pipeline.eog[0].tracker.low, pipeline.eog[0].tracker.high);
        let beats = pipeline.pulse.count;

        // EEG 4–30 Hz. Settled on the last sample: held there, it is
        // nothing a high-pass lets through. A filter made anew and not
        // settled would ring with the whole electrode offset.
        pipeline.set_config(config(|c| c.bands[BAND_EEG] = [40, 300]));
        let last = pipeline.last_raw[EEG_FIRST_CHANNEL];
        assert!(last.abs() > 1000.0, "{last}");
        let held = |mut chain: [Biquad; 3]| {
            (0..25)
                .map(|_| run_chain(&mut chain, last).abs())
                .fold(0.0, f64::max)
        };
        assert!(held(pipeline.eeg[0].band) < 1e-6);
        assert!(held(eeg_band(4.0, 30.0)) > 100.0);
        // No other group was touched.
        assert_eq!(
            (pipeline.emg[0].tracker.low, pipeline.emg[0].tracker.high),
            emg
        );
        assert_eq!(
            (pipeline.eog[0].tracker.low, pipeline.eog[0].tracker.high),
            eog
        );
        assert_eq!(pipeline.pulse.count, beats);
        run(&mut pipeline, 10.0);
        let out = pipeline.outputs(pipeline.time());
        assert!(
            out.iter().all(|v| v.is_finite() && (0.0..=1.0).contains(v)),
            "{out:?}"
        );
        // Delta's 1–4 Hz is now below the band.
        assert!(out[OUT_BAND0] < delta / 2.0, "{} {delta}", out[OUT_BAND0]);

        // EMG: its range is learnt afresh, and the EEG keeps its filters.
        let eeg = pipeline.eeg[0].band[0].z1;
        pipeline.set_config(config(|c| {
            c.bands[BAND_EEG] = [40, 300];
            c.bands[BAND_EMG] = [300, 1000];
        }));
        assert!(!pipeline.emg[0].tracker.ready);
        assert_eq!(pipeline.eeg[0].band[0].z1, eeg);
        // The pulse: the beats so far were found in another wave.
        assert!(pipeline.pulse.count > 0);
        pipeline.set_config(config(|c| {
            c.bands[BAND_EEG] = [40, 300];
            c.bands[BAND_EMG] = [300, 1000];
            c.bands[BAND_PULSE] = [7, 30];
        }));
        assert_eq!(pipeline.pulse.count, 0);
        run(&mut pipeline, 10.0);
        assert!(pipeline.emg[0].tracker.ready && pipeline.pulse.count > 0);
    }

    // ---- compensation ----------------------------------------------------------------

    const F1: usize = EEG_FIRST_CHANNEL;
    const F2: usize = EEG_FIRST_CHANNEL + 1;

    /// Channel `k`'s rows, as `decode_comp` keeps them: the filled slots.
    fn rows_of(comp: &Comp, k: usize) -> Vec<(u8, i16)> {
        comp[k]
            .iter()
            .take_while(|row| **row != NO_ROW)
            .map(|row| (row.source, row.percent))
            .collect()
    }

    /// The most a chain held at `x` gives in 25 samples: about zero once it
    /// is settled on `x` (a high-pass passes no constant).
    fn held(chain: &mut [Biquad], x: f64) -> f64 {
        (0..25)
            .map(|_| run_chain(chain, x).abs())
            .fold(0.0, f64::max)
    }

    #[test]
    fn compensation_rows_are_read_all_or_nothing() {
        let comp = decode_comp(&[
            [4, 5, 15],
            [8, 5, -32],
            [8, 10, 10],
            [8, 24, -100],
            [17, 23, 200],
        ]);
        assert_eq!(rows_of(&comp, 4), [(5, 15)]);
        assert_eq!(rows_of(&comp, 8), [(5, -32), (10, 10), (24, -100)]);
        assert_eq!(rows_of(&comp, 17), [(23, 200)]);
        let filled: usize = (0..EXG_COUNT).map(|k| rows_of(&comp, k).len()).sum();
        assert_eq!(filled, 5);
        let four = decode_comp(&[[8, 0, 1], [8, 1, 1], [8, 2, 1], [8, 3, 1]]);
        assert_eq!(rows_of(&four, 8).len(), COMP_MAX_ROWS);
        let none = [[NO_ROW; COMP_MAX_ROWS]; EXG_COUNT];
        assert_eq!(decode_comp(&[]), none);
        for bad in [
            vec![[18, 5, -32]], // X1 feeds no output
            vec![[24, 5, -32]], // past the EXG channels
            vec![[-1, 5, -32]],
            vec![[8, 8, -32]],  // a channel into itself
            vec![[8, 25, -32]], // past the EEG mean
            vec![[8, -1, -32]],
            vec![[8, 5, 0]],
            vec![[8, 5, 201]],
            vec![[8, 5, -201]],
            vec![[8, 5, 40_000]],          // no 16-bit weight
            vec![[9, 5, 10], [8, 5, 10]],  // channels out of order
            vec![[8, 10, 10], [8, 5, 10]], // sources out of order
            vec![[8, 5, 10], [8, 5, 20]],  // one source twice
            vec![[8, 0, 1], [8, 1, 1], [8, 2, 1], [8, 3, 1], [8, 4, 1]],
            // A good row before a bad one is no part of a compensation.
            vec![[4, 5, 15], [8, 8, 10]],
        ] {
            assert_eq!(decode_comp(&bad), none, "{bad:?}");
        }
    }

    #[test]
    fn compensation_mixes_shares_of_the_packet_s_own_values() {
        let exg: [f64; EXG_COUNT] = std::array::from_fn(|k| 10.0 * k as f64);
        assert_eq!(Config::default().mix(&exg), exg);
        let mut c = config(|c| {
            c.comp = decode_comp(&[
                [EOG_V_CHANNEL as i32, F1 as i32, 50],
                [F1 as i32, EOG_V_CHANNEL as i32, -100],
                [F2 as i32, F1 as i32, 25],
                [F2 as i32, i32::from(COMP_AVG), -100],
            ]);
        });
        let fed = c.mix(&exg);
        // Every share is of the value the packet carried, never of one
        // already mixed: EOG V takes half of F1's 80, F1 all of EOG V's 50.
        assert_eq!(fed[EOG_V_CHANNEL], 90.0);
        assert_eq!(fed[F1], 30.0);
        // F2: 90, a quarter of F1, less the mean of the ten EEG channels (125).
        assert_eq!(fed[F2], -15.0);
        for k in (0..EXG_COUNT).filter(|k| ![EOG_V_CHANNEL, F1, F2].contains(k)) {
            assert_eq!(fed[k], exg[k], "{k}");
        }
        // The mean is of the EEG channels the outputs are made from.
        let eeg: u32 = ((1 << EEG_COUNT) - 1) << EEG_FIRST_CHANNEL;
        c.sensors_off = eeg & !(0b11 << EEG_FIRST_CHANNEL);
        assert_eq!(c.mix(&exg)[F2], 90.0 + 20.0 - 85.0);
        c.sensors_off = eeg;
        assert_eq!(c.mix(&exg)[F2], 110.0);
    }

    #[test]
    fn an_average_reference_takes_out_what_every_eeg_channel_shares() {
        // Every EEG electrode carries the same 200 µV of 2 Hz, as a noisy
        // reference puts on all of them, on its own offset; F1 alone also
        // carries 10 µV of 10 Hz.
        let make = |_: u64, t: f64| {
            exg_packet(|k| {
                let own = if k == F1 { 10.0 * tone(10.0, t) } else { 0.0 };
                if is_eeg(k) {
                    1000.0 * k as f64 + 200.0 * tone(2.0, t) + own
                } else {
                    -500.0 * k as f64
                }
            })
        };
        let plain = config(|c| {
            c.range = Range::Raw;
            c.eeg_filter = EegFilter::Band;
            c.eeg_region = EegRegion::Frontal;
        });
        let rows: Vec<[i32; 3]> = (F1..F1 + EEG_COUNT)
            .map(|k| [k as i32, i32::from(COMP_AVG), -100])
            .collect();
        let referenced = Config {
            comp: decode_comp(&rows),
            ..plain
        };
        let mut a = Pipeline::new(plain);
        let mut b = Pipeline::new(referenced);
        drive(&mut a, 20.0, make);
        drive(&mut b, 20.0, make);
        let (out_a, out_b) = (a.outputs(a.time()), b.outputs(b.time()));
        // Delta (1–4 Hz) was the shared wave, and it is gone.
        assert!(
            band(&out_b, 0) < band(&out_a, 0) / 100.0,
            "{} {}",
            band(&out_b, 0),
            band(&out_a, 0)
        );
        // Alpha was F1's own. It stays, less its tenth in the mean: F1 keeps
        // 0.9 of it and F2 gets -0.1, so the frontal power is 0.82 of before.
        close(band(&out_b, 2) / band(&out_a, 2), 0.82, 0.05);
    }

    #[test]
    fn a_compensation_changed_mid_stream_is_settled_and_learnt_afresh() {
        let mut simulator = Simulator::new();
        let mut pipeline = Pipeline::new(Config::default());
        let mut run = |pipeline: &mut Pipeline, seconds: f64| {
            for _ in 0..(seconds * FS).round() as u64 {
                for packet in parse_datagram(&simulator.datagram(1)).expect("a legal datagram") {
                    pipeline.push_packet(&packet);
                }
            }
        };
        run(&mut pipeline, 20.0);
        assert!(pipeline.blink.primed);
        assert!(pipeline.emg[0].tracker.ready && pipeline.eog[0].tracker.ready);
        let emg2 = (pipeline.emg[1].tracker.low, pipeline.emg[1].tracker.high);
        let eog_v = (pipeline.eog[1].tracker.low, pipeline.eog[1].tracker.high);
        let c3 = pipeline.eeg[2].band[0].z1;

        // EMG 1 less half of EMG 2, EOG H less 30 % of EOG V, F1 less all of
        // EOG V: each a step of hundreds of microvolts in what it is fed.
        let rows = [
            [0, 1, -50],
            [EOG_H_CHANNEL as i32, EOG_V_CHANNEL as i32, -30],
            [F1 as i32, EOG_V_CHANNEL as i32, -100],
        ];
        pipeline.set_config(config(|c| c.comp = decode_comp(&rows)));
        let (raw, fed) = (pipeline.last_raw, pipeline.last_fed);
        for k in [0, EOG_H_CHANNEL, F1] {
            assert!(
                (fed[k] - raw[k]).abs() > 100.0,
                "{k}: {} {}",
                raw[k],
                fed[k]
            );
        }
        assert_eq!(fed, config(|c| c.comp = decode_comp(&rows)).mix(&raw));
        // Settled on what it is fed now: held there, it passes nothing. A
        // filter still settled on the old value would ring with the step.
        assert!(held(&mut pipeline.eeg[0].band.clone(), fed[F1]) < 1e-6);
        assert!(held(&mut pipeline.emg[0].band.clone(), fed[0]) < 1e-6);
        let mut stale = eeg_band(1.0, 40.0);
        prime_chain(&mut stale, raw[F1]);
        assert!(held(&mut stale, fed[F1]) > 10.0);
        close(pipeline.eog[0].value, fed[EOG_H_CHANNEL], 1e-6);
        // The changed channels learn their range afresh, and the blink
        // filter's EOG H references start again; nothing else is touched.
        assert!(!pipeline.emg[0].tracker.ready && !pipeline.eog[0].tracker.ready);
        assert_eq!(pipeline.reference[0], [0.0; RLS_TAPS]);
        assert_eq!(
            (pipeline.emg[1].tracker.low, pipeline.emg[1].tracker.high),
            emg2
        );
        assert_eq!(
            (pipeline.eog[1].tracker.low, pipeline.eog[1].tracker.high),
            eog_v
        );
        assert!(pipeline.blink.primed);
        assert_eq!(pipeline.eeg[2].band[0].z1, c3);
        run(&mut pipeline, 10.0);
        let out = pipeline.outputs(pipeline.time());
        assert!(
            out.iter().all(|v| v.is_finite() && (0.0..=1.0).contains(v)),
            "{out:?}"
        );
        assert!(pipeline.emg[0].tracker.ready && pipeline.eog[0].tracker.ready);

        // EOG V's own rows: the blink detector starts again too.
        pipeline.set_config(config(|c| {
            c.comp = decode_comp(&[[EOG_V_CHANNEL as i32, EOG_H_CHANNEL as i32, 10]]);
        }));
        assert!(!pipeline.blink.primed && !pipeline.eog[1].tracker.ready);

        // F2 less the EEG mean: leaving C3 out moves the mean, so F2 is fed
        // something else and settled on it, though its rows stay.
        let avg = [[F2 as i32, i32::from(COMP_AVG), -100]];
        pipeline.set_config(config(|c| c.comp = decode_comp(&avg)));
        run(&mut pipeline, 1.0);
        let before = pipeline.last_fed[F2];
        pipeline.set_config(config(|c| {
            c.comp = decode_comp(&avg);
            c.sensors_off = 1 << (F1 + 2);
        }));
        let fed = pipeline.last_fed[F2];
        assert!((fed - before).abs() > 100.0, "{before} {fed}");
        assert!(held(&mut pipeline.eeg[1].band.clone(), fed) < 1e-6);
        // None at all: every channel is fed the packet as it came.
        pipeline.set_config(Config::default());
        assert_eq!(pipeline.last_fed, pipeline.last_raw);
    }

    #[test]
    fn the_before_trace_is_the_filtered_trace_without_the_compensation() {
        // Two pages watch the same packets, one stream compensated and one
        // not. Without the blink removal the two "before" lines are the same.
        let plain = config(|c| c.eeg_filter = EegFilter::Band);
        let rows = [
            [0, 1, -50],
            [EOG_H_CHANNEL as i32, EOG_V_CHANNEL as i32, -30],
            [F1 as i32, EXTRA_FIRST_CHANNEL as i32, 50],
        ];
        let mut a = watched(plain);
        let mut b = watched(Config {
            comp: decode_comp(&rows),
            ..plain
        });
        // Each channel a tone of its own, inside its group's band: 40 Hz and
        // up on the EMG channels, 2 Hz and up on the others.
        let make = |_: u64, t: f64| {
            exg_packet(|k| {
                let hz = if EMG_CHANNELS.contains(&k) {
                    40.0 + 5.0 * k as f64
                } else {
                    2.0 + 0.5 * k as f64
                };
                300.0 * k as f64 + 40.0 * tone(hz, t)
            })
        };
        drive(&mut a, 3.0, make);
        drive(&mut b, 3.0, make);
        // With no compensation there is no BEFORE frame at all.
        assert!(a.monitor.as_mut().unwrap().take_before().is_none());
        b.monitor.as_mut().unwrap().take_before();
        for p in [&mut a, &mut b] {
            let monitor = p.monitor.as_mut().unwrap();
            monitor.take_signals();
            monitor.take_raw();
        }
        drive(&mut a, 0.5, make);
        drive(&mut b, 0.5, make);
        let (signals_a, raw_a) = {
            let monitor = a.monitor.as_mut().unwrap();
            (monitor.take_signals(), monitor.take_raw())
        };
        let monitor = b.monitor.as_mut().unwrap();
        let (signals_b, raw_b) = (monitor.take_signals(), monitor.take_raw());
        let before = monitor.take_before().expect("a BEFORE frame");
        for k in [0, EOG_H_CHANNEL, F1] {
            for side in [2 * k, 2 * k + 1] {
                let (was, is) = (f64::from(signals_a[side]), f64::from(before[side]));
                close(is, was, 1e-3 * was.abs().max(1.0));
            }
            // The compensated line is another one, and the Raw trace is the
            // packet's, compensated or not.
            assert!(
                (signals_b[2 * k + 1] - signals_a[2 * k + 1]).abs() > 1.0,
                "{k}"
            );
            assert_eq!(raw_b[2 * k..][..2], raw_a[2 * k..][..2]);
        }
        // A channel without compensation reads 0, 0.
        assert_eq!(before[2 * F2..][..2], [0.0, 0.0]);
        let frame = before_frame(&before);
        assert_eq!((frame.len(), frame[0]), (BEFORE_FRAME_BYTES, FRAME_BEFORE));
        assert_eq!(f32_at(&frame, 1 + 8 * F1), before[2 * F1]);
        // Compensation off again: the frames stop.
        b.set_config(plain);
        drive(&mut b, 0.1, make);
        assert!(b.monitor.as_mut().unwrap().take_before().is_none());
    }

    // ---- settings, bad data --------------------------------------------------------

    #[test]
    fn a_change_of_settings_keeps_what_the_pipeline_learned() {
        let (mut pipeline, _) = simulate(Config::default(), 10.0);
        let power = pipeline.eeg[3].power;
        let range = (pipeline.emg[0].tracker.low, pipeline.emg[0].tracker.high);
        let filter = (pipeline.eeg[3].notch.z1, pipeline.eeg[3].band[0].z1);
        pipeline.set_config(Config {
            eeg_filter: EegFilter::Band,
            eeg_region: EegRegion::Occipital,
            emg_mode: EmgMode::OnOff,
            mains: Mains::Hz50,
            smoothing: Smoothing::Heavy,
            range: Range::Raw,
            shown: OUTPUT_MASK,
            wired: 1,
            sensors_off: 1 << 8,
            bands: [[0, 0]; BAND_GROUPS.len()],
            comp: [[NO_ROW; COMP_MAX_ROWS]; EXG_COUNT],
        });
        assert_eq!(pipeline.eeg[3].power, power);
        assert_eq!(
            (pipeline.emg[0].tracker.low, pipeline.emg[0].tracker.high),
            range
        );
        assert_eq!(
            (pipeline.eeg[3].notch.z1, pipeline.eeg[3].band[0].z1),
            filter
        );
        assert_eq!(pipeline.samples, 2500);
    }

    #[test]
    fn a_change_of_mains_moves_the_notch() {
        // 30 µV of 60 Hz hum on an EMG channel: its RMS is 21 µV.
        let hum = |_: u64, t: f64| {
            exg_packet(|k| {
                if k == EMG_CHANNELS[0] {
                    500.0 + 30.0 * tone(60.0, t)
                } else {
                    0.0
                }
            })
        };
        let mut pipeline = Pipeline::new(config(|c| c.range = Range::Raw));
        let read = |pipeline: &mut Pipeline| f64::from(pipeline.outputs(pipeline.time())[OUT_EMG1]);
        drive(&mut pipeline, 5.0, hum);
        close(read(&mut pipeline), 21.2, 1.5);
        pipeline.set_config(config(|c| {
            c.range = Range::Raw;
            c.mains = Mains::Hz60;
        }));
        drive(&mut pipeline, 3.0, hum);
        assert!(read(&mut pipeline) < 0.5, "{}", read(&mut pipeline));
        pipeline.set_config(config(|c| {
            c.range = Range::Raw;
            c.mains = Mains::Off;
        }));
        drive(&mut pipeline, 1.0, hum);
        close(read(&mut pipeline), 21.2, 1.5);
        // The new notch starts settled on the offset: no thump of its own.
        let mut pipeline = Pipeline::new(config(|c| c.range = Range::Raw));
        let offset =
            |_: u64, _: f64| exg_packet(|k| if k == EMG_CHANNELS[0] { 30_000.0 } else { 0.0 });
        drive(&mut pipeline, 2.0, offset);
        pipeline.set_config(config(|c| {
            c.range = Range::Raw;
            c.mains = Mains::Hz60;
        }));
        drive(&mut pipeline, 0.2, offset);
        assert!(read(&mut pipeline) < 0.01, "{}", read(&mut pipeline));
    }

    /// Simulated packets, each spoiled first; every output is checked to be
    /// a number (and 0..=1 in the unit range) all the way.
    fn feed(
        simulator: &mut Simulator,
        pipeline: &mut Pipeline,
        seconds: f64,
        spoil: impl Fn(u64, &mut Packet),
    ) {
        for n in 0..(seconds * FS) as u64 {
            let mut packet = parse_packet(&simulator.packet());
            spoil(n, &mut packet);
            pipeline.push_packet(&packet);
            if n % 4 != 0 {
                continue;
            }
            for range in [Range::Unit, Range::Raw] {
                pipeline.set_config(config(|c| c.range = range));
                let out = pipeline.outputs(pipeline.time());
                assert!(out.iter().all(|v| v.is_finite()), "{out:?}");
                if range == Range::Unit {
                    assert!(out.iter().all(|v| (0.0..=1.0).contains(v)), "{out:?}");
                }
            }
        }
    }

    #[test]
    fn bad_samples_and_lost_packets_leave_every_output_a_number() {
        let mut simulator = Simulator::new();
        let mut pipeline = Pipeline::new(Config::default());
        feed(&mut simulator, &mut pipeline, 5.0, |_, _| {});
        // Two seconds of every kind of nonsense a field can hold: no number
        // at all, both rails, a sensor off the skin, a full-scale turn.
        feed(&mut simulator, &mut pipeline, 2.0, |n, packet| {
            let bad = [
                f64::NAN,
                f64::INFINITY,
                f64::NEG_INFINITY,
                1.125e6,
                -1.125e6,
            ][n as usize % 5];
            packet.exg_uv = [bad; 24];
            if let Some(aux) = &mut packet.aux {
                aux.eda_us = bad;
                aux.gyro_dps = [bad, 500.0, -500.0];
                aux.ppg_ir = if n % 10 == 0 { 262_143 } else { 0 };
                aux.battery = 255;
            }
        });
        // A second of packets that never arrived.
        for _ in 0..250 {
            simulator.packet();
        }
        // Half a minute later it is as if nothing had happened.
        feed(&mut simulator, &mut pipeline, 30.0, |_, _| {});
        pipeline.set_config(config(|c| c.range = Range::Raw));
        let raw = pipeline.outputs(pipeline.time());
        close(f64::from(raw[OUT_HR]), SIMULATED_BPM, 2.0);
        close(f64::from(raw[OUT_EDA_LEVEL]), 4.0, 1.0);
        assert!(
            (0..5).all(|i| i == 2 || band(&raw, 2) > band(&raw, i)),
            "{raw:?}"
        );
        assert!((4.0..25.0).contains(&raw[OUT_MOTION]));
        assert_eq!(pipeline.battery, Some(SIMULATED_BATTERY));
    }

    #[test]
    fn the_doubled_auxiliary_packet_at_the_counter_wrap_is_skipped() {
        // Counters 255 and 0 both carry auxiliary data, one packet apart.
        let (pipeline, _) = simulate(Config::default(), 512.0 / FS);
        assert_eq!(pipeline.samples, 512);
        assert_eq!(pipeline.aux_seen, 103);
        // After a break in the stream the next one counts again.
        let mut pipeline = Pipeline::new(Config::default());
        let both = |n: u64, _: f64| Packet {
            aux: Some(aux(4.0, 100_000.0, [0.0; 3])),
            ..exg_packet(|_| n as f64)
        };
        drive(&mut pipeline, 2.0 / FS, both);
        assert_eq!(pipeline.aux_seen, 1);
        pipeline.rejoin();
        drive(&mut pipeline, 1.0 / FS, both);
        assert_eq!(pipeline.aux_seen, 2);
    }

    #[test]
    fn a_stream_that_comes_back_settles_anew() {
        // 5 mV of offset, a break, then 80 mV: without settling again the
        // step would ring through every band for seconds.
        let offset = |uv: f64| move |_: u64, _: f64| exg_packet(|_| uv);
        let mut pipeline = Pipeline::new(config(|c| c.range = Range::Raw));
        drive(&mut pipeline, 5.0, offset(5000.0));
        let range = pipeline.emg[0].tracker.clone();
        pipeline.rejoin();
        drive(&mut pipeline, 1.0, offset(80_000.0));
        let out = pipeline.outputs(pipeline.time());
        assert!((0..5).all(|i| band(&out, i) < 1e-3), "{out:?}");
        assert!(out[OUT_EMG] < 1e-3);
        assert_eq!(pipeline.blink.last_fire, None);
        // The running ranges are kept across the break.
        assert_eq!(pipeline.emg[0].tracker.ring.len(), range.ring.len() + 10);
        assert_eq!(pipeline.samples, 1500);
        // The same step with no break announced does ring.
        let mut rung = Pipeline::new(config(|c| c.range = Range::Raw));
        drive(&mut rung, 5.0, offset(5000.0));
        drive(&mut rung, 1.0, offset(80_000.0));
        assert!(band(&rung.outputs(rung.time()), 0) > 1.0);
    }

    // ---- the simulated source ---------------------------------------------------------

    /// The simulator through the parser and a pipeline; the outputs every
    /// fourth sample (62.5 Hz).
    fn simulate(config: Config, seconds: f64) -> (Pipeline, Vec<[f32; OUTPUT_COUNT]>) {
        let mut simulator = Simulator::new();
        let mut pipeline = Pipeline::new(config);
        let mut frames = Vec::new();
        for n in 0..(seconds * FS).round() as u64 {
            let datagram = simulator.datagram(1);
            for packet in parse_datagram(&datagram).expect("a legal datagram") {
                pipeline.push_packet(&packet);
            }
            if n % 4 == 3 {
                frames.push(pipeline.outputs(pipeline.time()));
            }
        }
        (pipeline, frames)
    }

    /// How often output `index` jumped up by more than half its range.
    fn rises(frames: &[[f32; OUTPUT_COUNT]], index: usize) -> usize {
        frames
            .windows(2)
            .filter(|pair| pair[1][index] > pair[0][index] + 0.5)
            .count()
    }

    fn peak(frames: &[[f32; OUTPUT_COUNT]], index: usize) -> f32 {
        frames.iter().map(|f| f[index]).fold(f32::MIN, f32::max)
    }

    fn trough(frames: &[[f32; OUTPUT_COUNT]], index: usize) -> f32 {
        frames.iter().map(|f| f[index]).fold(f32::MAX, f32::min)
    }

    #[test]
    fn the_simulator_is_the_same_every_time_and_speaks_the_wire_format() {
        let (mut a, mut b) = (Simulator::new(), Simulator::new());
        for n in 0..1000u64 {
            let bytes = a.packet();
            assert_eq!(bytes, b.packet());
            let packet = parse_packet(&bytes);
            assert_eq!(packet.counter, (n % 256) as u8);
            assert_eq!(packet.timestamp_us, n * 4000);
            for (k, uv) in packet.exg_uv.iter().enumerate() {
                match k {
                    // X5 is switched off, X6 sits at the amplifier's limit.
                    SIMULATED_FLAT_CHANNEL => assert_eq!(*uv, 0.0),
                    SIMULATED_RAILED_CHANNEL => {
                        assert!(uv.abs() > RAILED_SHARE * rail_uv(k) && uv.abs() < rail_uv(k));
                    }
                    _ => assert!(uv.abs() < 20_000.0, "{k}: {uv}"),
                }
            }
            if let Some(aux) = packet.aux {
                assert_eq!(aux.battery, SIMULATED_BATTERY);
                assert!((3.5..5.0).contains(&aux.eda_us), "{}", aux.eda_us);
                close(aux.temperature_c, 33.12, 1e-9);
                close(aux.accel_g[2], 1.0, 1e-3);
                assert!((99_000..101_000).contains(&aux.ppg_ir));
            }
        }
        assert_eq!(a.datagram(5).len(), 5 * PACKET_BYTES);
        assert_eq!(a.n, 1005);
    }

    #[test]
    fn thirty_simulated_seconds_move_every_output() {
        let (pipeline, frames) = simulate(Config::default(), 30.0);
        assert_eq!(frames.len(), 1875);
        for frame in &frames {
            assert!(
                frame
                    .iter()
                    .all(|v| v.is_finite() && (0.0..=1.0).contains(v)),
                "{frame:?}"
            );
        }
        let last = frames.last().unwrap();
        // Alpha is the simulator's strongest rhythm.
        assert!(band(last, 2) > 0.5, "{last:?}");
        assert!((0..5).all(|i| i == 2 || band(last, 2) > band(last, i)));
        assert!((0.01..0.5).contains(&last[OUT_ENGAGEMENT]));
        // 72 beats a minute, a blink every four seconds.
        close(f64::from(last[OUT_HR]), hr_unit(SIMULATED_BPM), 0.015);
        assert!(
            (34..=37).contains(&rises(&frames, OUT_BEAT)),
            "{}",
            rises(&frames, OUT_BEAT)
        );
        assert!(
            (6..=8).contains(&rises(&frames, OUT_BLINK)),
            "{}",
            rises(&frames, OUT_BLINK)
        );
        assert!(peak(&frames, OUT_BEAT_PHASE) > 0.9);
        // Once the running ranges exist: each muscle has its burst, the gaze
        // goes both ways, the skin answers.
        let settled = &frames[frames.len() / 10..];
        for channel in 0..EMG_CHANNELS.len() {
            assert!(
                peak(settled, OUT_EMG1 + channel) > 0.8,
                "emg{}",
                channel + 1
            );
            assert!(trough(settled, OUT_EMG1 + channel) < 0.2);
        }
        assert!(peak(settled, OUT_EMG) > 0.8 && trough(settled, OUT_EMG) < 0.2);
        assert!(peak(settled, OUT_EOG_H) > 0.8 && trough(settled, OUT_EOG_H) < 0.2);
        assert!(peak(settled, OUT_EOG_V) > 0.6);
        assert!(peak(&frames[frames.len() / 2..], OUT_EDA_RESPONSE) > 0.5);
        assert!(peak(settled, OUT_EDA_LEVEL) > 0.5);
        for frame in &frames[1..] {
            assert!(
                (0.01..0.15).contains(&frame[OUT_MOTION]),
                "{}",
                frame[OUT_MOTION]
            );
        }
        assert_eq!(pipeline.battery, Some(SIMULATED_BATTERY));
    }

    #[test]
    fn the_raw_range_is_in_the_units_of_each_signal() {
        let (_, frames) = simulate(config(|c| c.range = Range::Raw), 30.0);
        for frame in &frames {
            assert!(frame.iter().all(|v| v.is_finite()), "{frame:?}");
        }
        let last = frames.last().unwrap();
        close(f64::from(last[OUT_HR]), SIMULATED_BPM, 2.0);
        // Microsiemens, degrees a second, microvolts, microvolts squared.
        assert!(
            (3.5..5.0).contains(&last[OUT_EDA_LEVEL]),
            "{}",
            last[OUT_EDA_LEVEL]
        );
        assert!(
            (4.0..25.0).contains(&last[OUT_MOTION]),
            "{}",
            last[OUT_MOTION]
        );
        close(f64::from(last[OUT_EOG_H]), -60.0, 12.0);
        assert!((15.0..150.0).contains(&band(last, 2)), "{}", band(last, 2));
        assert!(
            (20.0..45.0).contains(&peak(&frames, OUT_EMG)),
            "{}",
            peak(&frames, OUT_EMG)
        );
        // The events are 0..1 in either range.
        for index in [OUT_BLINK, OUT_BEAT, OUT_BEAT_PHASE] {
            assert!(frames.iter().all(|f| (0.0..=1.0).contains(&f[index])));
        }
    }

    #[test]
    fn smoothing_calms_the_levels_and_leaves_the_events_alone() {
        let (_, plain) = simulate(Config::default(), 12.0);
        let (_, heavy) = simulate(config(|c| c.smoothing = Smoothing::Heavy), 12.0);
        let travel = |frames: &[[f32; OUTPUT_COUNT]], index: usize| -> f32 {
            frames
                .windows(2)
                .map(|pair| (pair[1][index] - pair[0][index]).abs())
                .sum()
        };
        for index in [OUT_BLINK, OUT_BEAT, OUT_BEAT_PHASE] {
            assert!(plain.iter().zip(&heavy).all(|(a, b)| a[index] == b[index]));
        }
        for index in [OUT_EMG, OUT_EMG1, OUT_BAND0 + 2] {
            let (rough, smooth) = (travel(&plain, index), travel(&heavy, index));
            assert!(smooth < 0.9 * rough, "{index}: {smooth} against {rough}");
        }
        assert!(heavy
            .iter()
            .all(|f| f.iter().all(|v| (0.0..=1.0).contains(v))));
    }

    // ---- frames ----------------------------------------------------------------------

    fn is_state(frame: &[u8], state: u8) -> bool {
        frame.len() == 10 && frame[0] == FRAME_STATE && frame[1] == state
    }

    fn is_values(frame: &[u8]) -> bool {
        frame.len() == VALUES_FRAME_BYTES && frame[0] == FRAME_VALUES
    }

    fn is_zeros(frame: &[u8]) -> bool {
        is_values(frame) && frame[1..].iter().all(|b| *b == 0)
    }

    fn is_end(frame: &[u8]) -> bool {
        frame.len() == 2 && frame[0] == FRAME_END
    }

    fn f32_at(frame: &[u8], at: usize) -> f32 {
        f32::from_le_bytes([frame[at], frame[at + 1], frame[at + 2], frame[at + 3]])
    }

    fn values(frame: &[u8]) -> [f32; OUTPUT_COUNT] {
        assert!(is_values(frame));
        std::array::from_fn(|i| f32_at(frame, 1 + 4 * i))
    }

    /// The frames a test's emitter was handed.
    type Kept = Arc<Mutex<Vec<Vec<u8>>>>;

    /// An emitter whose frames a test can read back.
    fn collecting() -> (Emitter, Kept) {
        let frames = Arc::new(Mutex::new(Vec::new()));
        let kept = Arc::clone(&frames);
        let sink: Sink = Box::new(move |frame| {
            kept.lock().unwrap().push(frame);
            true
        });
        let emitter = Emitter {
            sink,
            alive: true,
            tap: None,
        };
        (emitter, frames)
    }

    /// The same with a signal page's hub behind it: the emitter of a session
    /// that runs.
    fn tapped(source: Source) -> (Emitter, Kept, Arc<Hub>) {
        let (mut emitter, frames) = collecting();
        let hub = Arc::new(Hub::default());
        emitter.tap = Some(PageTap {
            session: hub.begin(),
            hub: Arc::clone(&hub),
            source,
            told: None,
        });
        (emitter, frames, hub)
    }

    /// What an open page was sent, as whole frames.
    fn page_frames(page: &Receiver<Arc<[u8]>>) -> Vec<Vec<u8>> {
        page.try_iter().map(|frame| frame.to_vec()).collect()
    }

    #[test]
    fn the_frames_are_a_tag_and_fixed_width_numbers() {
        let state = state_frame(STATE_STREAMING, 250.0, 87.0);
        assert_eq!(state.len(), 10);
        assert_eq!(state[..2], [FRAME_STATE, STATE_STREAMING]);
        assert_eq!((f32_at(&state, 2), f32_at(&state, 6)), (250.0, 87.0));

        let mut numbers = [0.0f32; OUTPUT_COUNT];
        for (i, value) in numbers.iter_mut().enumerate() {
            *value = i as f32 / 32.0;
        }
        let frame = values_frame(&numbers);
        assert_eq!(frame.len(), VALUES_FRAME_BYTES);
        assert_eq!(frame[0], FRAME_VALUES);
        assert_eq!(values(&frame), numbers);
        // Nothing that is no number crosses.
        numbers[3] = f32::NAN;
        numbers[4] = f32::INFINITY;
        let sent = values(&values_frame(&numbers));
        assert_eq!((sent[3], sent[4], sent[5]), (0.0, 0.0, numbers[5]));

        assert_eq!(end_frame(END_REPLACED), [FRAME_END, END_REPLACED]);
        assert!(is_zeros(&values_frame(&[0.0; OUTPUT_COUNT])));
    }

    #[test]
    fn an_emitter_stops_at_the_first_refusal() {
        let (mut emitter, frames) = collecting();
        emitter.state(STATE_SEARCHING, 0.0, None);
        emitter.state(STATE_STREAMING, 250.0, Some(87));
        emitter.zeros();
        let sent = frames.lock().unwrap().clone();
        // An unknown battery is -1.
        assert_eq!(sent[0], state_frame(STATE_SEARCHING, 0.0, -1.0));
        assert_eq!(sent[1], state_frame(STATE_STREAMING, 250.0, 87.0));
        assert!(is_zeros(&sent[2]));

        let calls = Arc::new(AtomicU32::new(0));
        let counted = Arc::clone(&calls);
        let mut emitter = Emitter {
            sink: Box::new(move |_| counted.fetch_add(1, Ordering::SeqCst) < 1),
            alive: true,
            tap: None,
        };
        emitter.zeros();
        assert!(emitter.alive);
        emitter.zeros();
        assert!(!emitter.alive);
        emitter.zeros();
        emitter.send(end_frame(END_STOPPED));
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    // ---- the signal monitor ----------------------------------------------------------

    /// A pipeline a signal page is watching.
    fn watched(config: Config) -> Pipeline {
        let mut pipeline = Pipeline::new(config);
        pipeline.watch(true);
        pipeline
    }

    fn raw_ranges(frame: &[u8]) -> [(f32, f32); EXG_COUNT] {
        assert_eq!((frame.len(), frame[0]), (RAW_FRAME_BYTES, FRAME_RAW));
        std::array::from_fn(|i| (f32_at(frame, 1 + 8 * i), f32_at(frame, 5 + 8 * i)))
    }

    fn signals(frame: &[u8]) -> [(f32, f32); TRACE_COUNT] {
        assert_eq!(
            (frame.len(), frame[0]),
            (SIGNALS_FRAME_BYTES, FRAME_SIGNALS)
        );
        std::array::from_fn(|i| (f32_at(frame, 1 + 8 * i), f32_at(frame, 5 + 8 * i)))
    }

    fn quality(frame: &[u8]) -> [[f32; QUALITY_FIELDS]; EXG_COUNT] {
        assert_eq!(
            (frame.len(), frame[0]),
            (QUALITY_FRAME_BYTES, FRAME_QUALITY)
        );
        std::array::from_fn(|k| {
            std::array::from_fn(|field| f32_at(frame, 1 + 4 * (k * QUALITY_FIELDS + field)))
        })
    }

    fn tags(frames: &Arc<Mutex<Vec<Vec<u8>>>>) -> Vec<u8> {
        frames.lock().unwrap().iter().map(|f| f[0]).collect()
    }

    #[test]
    fn the_monitor_exists_only_while_a_page_watches_and_moves_no_output() {
        let mut plain = Pipeline::new(Config::default());
        let mut watched = watched(Config::default());
        assert!(plain.monitor.is_none());
        assert!(watched.monitor.is_some());
        // Ten seconds of the same signal through both: every output agrees
        // to the bit, so watching changes nothing a shader reads.
        let mut a = Simulator::new();
        let mut b = Simulator::new();
        for batch in 0..500 {
            for packet in parse_datagram(&a.datagram(5)).unwrap() {
                plain.push_packet(&packet);
            }
            for packet in parse_datagram(&b.datagram(5)).unwrap() {
                watched.push_packet(&packet);
            }
            if batch % 50 == 49 {
                let now = plain.time();
                assert_eq!(plain.outputs(now), watched.outputs(now), "batch {batch}");
            }
        }
        // A page opens and closes mid-stream; no setting says so, and none
        // makes a monitor nobody watches.
        plain.watch(true);
        assert!(plain.monitor.as_ref().unwrap().fresh);
        for packet in parse_datagram(&a.datagram(5)).unwrap() {
            plain.push_packet(&packet);
        }
        // Still watched: the same monitor, not a new one.
        plain.watch(true);
        assert!(!plain.monitor.as_ref().unwrap().fresh);
        plain.watch(false);
        assert!(plain.monitor.is_none());
        plain.set_config(config(|c| c.mains = Mains::Hz60));
        plain.rejoin();
        assert!(plain.monitor.is_none());
        // Another mains frequency is another hum band; "off" measures none.
        assert!(watched.monitor.as_ref().unwrap().hum_measured);
        watched.set_config(config(|c| c.mains = Mains::Off));
        assert!(!watched.monitor.as_ref().unwrap().hum_measured);
        // A break in the stream starts the traces afresh.
        watched.rejoin();
        assert!(watched.monitor.as_ref().unwrap().fresh);
    }

    #[test]
    fn a_raw_trace_is_the_packet_s_value_less_its_electrode_offset() {
        let mut pipeline = watched(Config::default());
        // C3: 20 µV of 10 Hz and 30 µV of 50 Hz hum on a 40 mV offset. The
        // filtered trace loses the hum; the raw one keeps it.
        let k = EEG_FIRST_CHANNEL + 2;
        let make = |_: u64, t: f64| {
            exg_packet(|channel| {
                if channel == k {
                    40_000.0 + 20.0 * tone(10.0, t) + 30.0 * tone(50.0, t)
                } else {
                    -700.0 * channel as f64
                }
            })
        };
        drive(&mut pipeline, 8.0, make);
        let monitor = pipeline.monitor.as_mut().unwrap();
        monitor.take_raw();
        monitor.take_signals();
        drive(&mut pipeline, 0.2, make);
        let monitor = pipeline.monitor.as_mut().unwrap();
        let raw = monitor.take_raw();
        let filtered = monitor.take_signals();
        // 20 + 30 at the most, about zero: the offset is gone, the hum is not.
        assert!(raw[2 * k] < -38.0 && raw[2 * k] > -52.0, "{}", raw[2 * k]);
        assert!(raw[2 * k + 1] > 38.0 && raw[2 * k + 1] < 52.0);
        assert!(filtered[2 * k + 1] < 24.0, "{}", filtered[2 * k + 1]);
        for other in (0..EXG_COUNT).filter(|other| *other != k) {
            // A still channel is a flat line at zero, whatever its offset.
            assert!(raw[2 * other].abs() < 0.05 && raw[2 * other + 1].abs() < 0.05);
        }
        // A frame with no new sample holds the last value.
        let held = monitor.take_raw();
        assert_eq!(held[2 * k], held[2 * k + 1]);
        assert!(held.iter().all(|v| v.is_finite()));
        // The frame: a tag and 24 ranges; nothing that is no number crosses.
        let mut ranges = [1.5f32; EXG_COUNT * 2];
        ranges[0] = f32::NAN;
        ranges[47] = -3.0;
        let read = raw_ranges(&raw_frame(&ranges));
        assert_eq!(read[0], (0.0, 1.5));
        assert_eq!(read[EXG_COUNT - 1], (1.5, -3.0));
    }

    #[test]
    fn a_trace_is_its_filtered_range_since_the_last_frame() {
        let mut pipeline = watched(Config::default());
        // C3 carries 20 µV of 10 Hz on a 40 mV electrode offset; every other
        // channel sits still at its own offset.
        let k = EEG_FIRST_CHANNEL + 2;
        let make = |_: u64, t: f64| {
            exg_packet(|channel| {
                if channel == k {
                    40_000.0 + 20.0 * tone(10.0, t)
                } else {
                    300.0 * channel as f64
                }
            })
        };
        drive(&mut pipeline, 5.0, make);
        pipeline.monitor.as_mut().unwrap().take_signals();
        // One whole period: the range is the wave's, the offset gone.
        drive(&mut pipeline, 0.1, make);
        let ranges = pipeline.monitor.as_mut().unwrap().take_signals();
        close(f64::from(ranges[2 * k]), -20.0, 2.5);
        close(f64::from(ranges[2 * k + 1]), 20.0, 2.5);
        for trace in 0..TRACE_COUNT {
            let (low, high) = (ranges[2 * trace], ranges[2 * trace + 1]);
            assert!(
                low.is_finite() && high.is_finite() && low <= high,
                "{trace}"
            );
            if trace != k {
                // A still channel is a flat line at zero, whatever its offset.
                assert!(
                    low.abs() < 1e-3 && high.abs() < 1e-3,
                    "{trace}: {low} {high}"
                );
            }
        }
        // The slow rows: one auxiliary sample is that row's whole range, and
        // a frame with no new sample holds it.
        let mut packet = make(0, pipeline.time());
        packet.aux = Some(aux(4.0, 1000.0, [3.0, 4.0, 0.0]));
        pipeline.push_packet(&packet);
        let first = pipeline.monitor.as_mut().unwrap().take_signals();
        assert_eq!(first[2 * TRACE_GYRO..][..2], [5.0, 5.0]);
        assert_eq!(first[2 * TRACE_EDA..][..2], [4.0, 4.0]);
        assert_eq!(first[2 * TRACE_PPG..][..2], [0.0, 0.0]);
        let held = pipeline.monitor.as_mut().unwrap().take_signals();
        assert_eq!(held[2 * TRACE_PPG..], first[2 * TRACE_PPG..]);
    }

    #[test]
    fn a_channel_s_status_is_railed_flat_noisy_mains_or_ok() {
        const RAILED: usize = 0; // EMG 1, gain 4
        const FLAT: usize = 1; // EMG 2
        const HUM_EOG: usize = EOG_H_CHANNEL;
        const NOISY: usize = EEG_FIRST_CHANNEL + 2; // C3
        const HUM: usize = EEG_FIRST_CHANNEL + 3; // C4
        const FINE: usize = EEG_FIRST_CHANNEL + 4; // P3
        let make = |_: u64, t: f64| {
            exg_packet(|channel| match channel {
                RAILED => 1_100_000.0 + 5.0 * tone(30.0, t),
                FLAT => 300.0,
                HUM_EOG => -1500.0 + 100.0 * tone(50.0, t) + 2.0 * tone(3.0, t),
                NOISY => 400.0 * tone(10.0, t),
                HUM => 1000.0 + 100.0 * tone(50.0, t) + 2.0 * tone(10.0, t),
                FINE => 2000.0 + 10.0 * tone(10.0, t) + 5.0 * tone(23.0, t),
                _ => 50.0 * tone(7.0, t),
            })
        };
        let mut pipeline = watched(Config::default());
        // Too short a block is no judgement.
        drive(&mut pipeline, 0.4, make);
        assert!(pipeline.monitor.as_mut().unwrap().take_quality().is_none());
        drive(&mut pipeline, 3.0, make);
        assert!(pipeline.monitor.as_mut().unwrap().take_quality().is_some());
        assert!(pipeline.monitor.as_mut().unwrap().take_quality().is_none());
        drive(&mut pipeline, 1.0, make);
        let report = pipeline.monitor.as_mut().unwrap().take_quality().unwrap();
        let row = |k: usize| &report[k * QUALITY_FIELDS..][..QUALITY_FIELDS];
        let status = |k: usize| row(k)[0] as u8;
        assert_eq!(status(RAILED), QUALITY_RAILED);
        assert_eq!(status(FLAT), QUALITY_FLAT);
        assert_eq!(status(NOISY), QUALITY_NOISY);
        assert_eq!(status(HUM), QUALITY_MAINS);
        // The eye channels' band ends at 10 Hz: hum is never their status.
        assert_eq!(status(HUM_EOG), QUALITY_OK);
        assert_eq!(status(FINE), QUALITY_OK);
        // The numbers: offset, raw spread, filtered spread, mains share.
        let [_, offset, raw, filtered, share] = *row(FINE) else {
            unreachable!()
        };
        close(f64::from(offset), 2000.0, 1.0);
        close(f64::from(raw), (50.0f64 + 12.5).sqrt(), 0.5);
        close(f64::from(filtered), (50.0f64 + 12.5).sqrt(), 0.8);
        assert!((0.0..0.1).contains(&share), "{share}");
        close(f64::from(row(RAILED)[1]), 1_100_000.0, 1.0);
        close(f64::from(row(RAILED)[2]), 5.0 / 2.0f64.sqrt(), 0.2);
        assert_eq!(row(FLAT)[1..3], [300.0, 0.0]);
        assert!(row(FLAT)[3] < 1e-6);
        assert!(row(HUM)[4] > 0.9 && row(HUM_EOG)[4] > 0.9);
        // The notch took the hum out of what the outputs read.
        assert!(row(HUM)[3] < 5.0, "{}", row(HUM)[3]);
        assert!(row(NOISY)[3] > NOISY_EEG_UV as f32);

        // With no mains frequency chosen there is no share and no hum status.
        pipeline.set_config(config(|c| c.mains = Mains::Off));
        drive(&mut pipeline, 2.0, make);
        let report = pipeline.monitor.as_mut().unwrap().take_quality().unwrap();
        for k in 0..EXG_COUNT {
            assert_eq!(report[k * QUALITY_FIELDS + 4], -1.0, "{k}");
            assert_ne!(report[k * QUALITY_FIELDS] as u8, QUALITY_MAINS, "{k}");
        }
        // The full scale follows the gain.
        assert_eq!((rail_uv(0), rail_uv(8)), (1_125_000.0, 375_000.0));
    }

    #[test]
    fn the_simulated_headset_is_worn_well_with_one_example_of_each_trouble() {
        // What the signal page's table shows on the Simulated source, second
        // by second: the last EEG and the last EMG channel hum, X5 is off, X6
        // has no contact, and every other channel is OK the whole time —
        // through every blink, gaze step and muscle burst (40 s is two rounds
        // of the six bursts).
        const HUMMING: [usize; 2] = [EEG_FIRST_CHANNEL + EEG_COUNT - 1, EMG_CHANNELS[5]];
        let mut simulator = Simulator::new();
        let mut pipeline = watched(Config::default());
        let mut second = |pipeline: &mut Pipeline| {
            for _ in 0..50 {
                for packet in parse_datagram(&simulator.datagram(5)).unwrap() {
                    pipeline.push_packet(&packet);
                }
            }
        };
        for block in 0..40 {
            second(&mut pipeline);
            let report = pipeline.monitor.as_mut().unwrap().take_quality().unwrap();
            for k in 0..EXG_COUNT {
                let row = &report[k * QUALITY_FIELDS..][..QUALITY_FIELDS];
                let expected = match k {
                    SIMULATED_RAILED_CHANNEL => QUALITY_RAILED,
                    SIMULATED_FLAT_CHANNEL => QUALITY_FLAT,
                    k if HUMMING.contains(&k) => QUALITY_MAINS,
                    _ => QUALITY_OK,
                };
                assert_eq!(
                    row[0] as u8, expected,
                    "second {block}, channel {k}: {row:?}"
                );
                // Well clear of the line on both sides, so a status never
                // flickers: a quiet channel under a third, a humming one
                // above two thirds.
                if HUMMING.contains(&k) {
                    assert!(row[4] > 0.67, "second {block}, channel {k}: {row:?}");
                } else if !EOG_CHANNELS.contains(&k) {
                    assert!(row[4] < 0.33, "second {block}, channel {k}: {row:?}");
                }
            }
        }
        // The hum is 50 Hz: with the mains choice at 60 Hz no channel reads it.
        pipeline.set_config(config(|c| c.mains = Mains::Hz60));
        for _ in 0..3 {
            second(&mut pipeline);
            let report = pipeline.monitor.as_mut().unwrap().take_quality().unwrap();
            for k in 0..EXG_COUNT {
                assert_ne!(report[k * QUALITY_FIELDS] as u8, QUALITY_MAINS, "{k}");
            }
        }
    }

    #[test]
    fn the_monitor_frames_are_a_tag_and_fixed_width_numbers() {
        let mut ranges = [0.0f32; TRACE_COUNT * 2];
        for (i, value) in ranges.iter_mut().enumerate() {
            *value = i as f32 - 20.5;
        }
        ranges[7] = f32::NAN;
        ranges[8] = f32::NEG_INFINITY;
        let frame = signals_frame(&ranges);
        let read = signals(&frame);
        assert_eq!(read[0], (-20.5, -19.5));
        assert_eq!(read[TRACE_COUNT - 1], (31.5, 32.5));
        // Nothing that is no number crosses.
        assert_eq!((read[3].1, read[4].0, read[4].1), (0.0, 0.0, -11.5));

        let mut fields = [0.0f32; EXG_COUNT * QUALITY_FIELDS];
        fields[0] = f32::from(QUALITY_RAILED);
        fields[4] = -1.0;
        fields[EXG_COUNT * QUALITY_FIELDS - 1] = 0.25;
        fields[6] = f32::INFINITY;
        let read = quality(&quality_frame(&fields));
        assert_eq!(read[0], [4.0, 0.0, 0.0, 0.0, -1.0]);
        assert_eq!(read[1], [0.0; QUALITY_FIELDS]);
        assert_eq!(read[EXG_COUNT - 1][QUALITY_FIELDS - 1], 0.25);
    }

    #[test]
    fn the_page_s_frames_follow_values_and_state_only_while_a_page_watches() {
        let control = Control::new(Config::default());
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut stream = Stream::new(&control, start);
        let mut simulator = Simulator::new();
        let (mut emitter, frames, hub) = tapped(Source::Simulated);

        // No page open: a second of data makes VALUES and STATE alone, and no
        // monitor is kept.
        stream.sync(&control, &mut emitter);
        for batch in 0..50 {
            stream.datagram(&simulator.datagram(5), at(20 * batch));
        }
        stream.emit(STATE_STREAMING, true, at(1000), &mut emitter);
        assert_eq!(tags(&frames), [FRAME_VALUES, FRAME_STATE]);
        assert!(stream.pipeline.monitor.is_none());

        // A page opens. It is told the settings and the state first; nothing
        // was started, and nothing new goes to the webview.
        let (id, page) = hub.join().unwrap();
        let hello = page_frames(&page);
        assert_eq!(
            hello,
            [
                config_frame(Source::Simulated, Config::default()),
                frames.lock().unwrap()[1].clone()
            ]
        );
        stream.sync(&control, &mut emitter);
        assert!(stream.pipeline.monitor.is_some());
        for batch in 50..100 {
            stream.datagram(&simulator.datagram(5), at(20 * batch));
        }
        stream.emit(STATE_STREAMING, true, at(2000), &mut emitter);
        assert_eq!(tags(&frames)[2..], [FRAME_VALUES, FRAME_STATE]);
        let seen = page_frames(&page);
        assert_eq!(
            seen.iter().map(|f| f[0]).collect::<Vec<_>>(),
            [
                FRAME_VALUES,
                FRAME_SIGNALS,
                FRAME_RAW,
                FRAME_STATE,
                FRAME_QUALITY
            ]
        );
        {
            // The page's VALUES and STATE are the webview's own, byte for byte.
            let sent = frames.lock().unwrap();
            assert_eq!((&seen[0], &seen[3]), (&sent[2], &sent[3]));
            for (low, high) in signals(&seen[1]) {
                assert!(low.is_finite() && high.is_finite() && low <= high);
            }
            for (low, high) in raw_ranges(&seen[2]) {
                assert!(low.is_finite() && high.is_finite() && low <= high);
            }
            let report = quality(&seen[4]);
            for row in report {
                assert!((0.0..=4.0).contains(&row[0]) && row[0].fract() == 0.0);
                assert!(row.iter().all(|v| v.is_finite()));
            }
            // The simulated Pz is a rhythm on a large offset, under mains hum
            // that is put there on purpose and is larger than it: the status
            // says so, and the filtered spread shows the notch at work.
            let pz = report[EEG_FIRST_CHANNEL + EEG_COUNT - 1];
            assert_eq!(pz[0] as u8, QUALITY_MAINS);
            assert!(pz[1].abs() > 1000.0 && pz[4] > HUM_SHARE as f32);
            assert!(pz[3] > 1.0 && pz[3] < pz[2], "{pz:?}");
        }

        // Connected but silent: its state, and no trace.
        stream.emit(STATE_SILENT, false, at(3100), &mut emitter);
        assert_eq!(tags(&frames)[4..], [FRAME_STATE]);
        assert_eq!(page_frames(&page).len(), 1);

        // New settings: the page is told once, the webview nothing.
        control.set_config(config(|c| {
            c.smoothing = Smoothing::Heavy;
            c.mains = Mains::Off;
            c.shown = 0b101;
            c.wired = 1 << 21;
            c.sensors_off = (1 << 8) | (1 << 26);
            c.bands[BAND_EMG] = [300, 1000];
            c.comp[8][0] = CompRow {
                source: 5,
                percent: -32,
            };
            c.comp[8][1] = CompRow {
                source: 10,
                percent: 10,
            };
            c.comp[9][0] = CompRow {
                source: COMP_AVG,
                percent: -100,
            };
        }));
        stream.sync(&control, &mut emitter);
        stream.sync(&control, &mut emitter);
        // Every EXG channel's four slots: F1 −32 % EOG V and +10 % C3, F2
        // −100 % the EEG mean, every other slot empty (255, 0).
        let mut slots = Vec::new();
        for k in 0..EXG_COUNT {
            let rows: &[(u8, i16)] = match k {
                8 => &[(5, -32), (10, 10)],
                9 => &[(COMP_AVG, -100)],
                _ => &[],
            };
            for slot in 0..COMP_MAX_ROWS {
                let (source, percent) = rows.get(slot).copied().unwrap_or((255, 0));
                slots.push(source);
                slots.extend_from_slice(&percent.to_le_bytes());
            }
        }
        let f1 = 8 * COMP_MAX_ROWS * 3;
        assert_eq!(slots[f1..f1 + 9], [5, 224, 255, 10, 10, 0, 255, 0, 0]);
        assert_eq!(
            page_frames(&page),
            [[
                FRAME_CONFIG,
                1,
                0,
                0,
                0,
                2,
                3,
                0,
                0b101,
                0,
                0,
                0,
                0,
                0,
                0x20,
                0,
                0,
                1,
                0,
                4,
                // The bands: the EEG's own, then EMG 30–100 Hz, then three own.
                0,
                0,
                0,
                0,
                44,
                1,
                232,
                3,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0
            ]
            .into_iter()
            .chain(slots)
            .collect::<Vec<u8>>()]
        );
        assert_eq!(tags(&frames).len(), 5);

        // The page goes: the next second is VALUES and STATE alone again.
        hub.leave(id);
        stream.sync(&control, &mut emitter);
        assert!(stream.pipeline.monitor.is_none());
        for batch in 160..210 {
            stream.datagram(&simulator.datagram(5), at(20 * batch));
        }
        stream.emit(STATE_STREAMING, true, at(4200), &mut emitter);
        assert_eq!(tags(&frames)[5..], [FRAME_VALUES, FRAME_STATE]);
    }

    #[test]
    fn what_the_page_asks_for_reaches_the_webview_as_a_setting_frame_and_changes_nothing() {
        let control = Control::new(Config::default());
        let start = Instant::now();
        let mut stream = Stream::new(&control, start);
        let (mut emitter, frames, hub) = tapped(Source::Galea);
        stream.sync(&control, &mut emitter);
        assert!(frames.lock().unwrap().is_empty());
        // Smoothing → heavy, then range → raw, then alpha's socket alone.
        assert!(hub.ask_for_test(&[4, 3], start));
        assert!(hub.ask_for_test(&[5, 1], start + Duration::from_secs(1)));
        assert!(hub.ask_for_test(&[ASK_SOCKETS, 0b100, 0, 0], start + Duration::from_secs(2)));
        stream.sync(&control, &mut emitter);
        assert_eq!(
            *frames.lock().unwrap(),
            [
                vec![FRAME_SETTING, 4, 3],
                vec![FRAME_SETTING, 5, 1],
                vec![FRAME_SETTING, ASK_SOCKETS, 0b100, 0, 0]
            ]
        );
        // Handed on once, and the session's own settings did not move: only
        // the webview's `galea_configure` changes them.
        stream.sync(&control, &mut emitter);
        assert_eq!(frames.lock().unwrap().len(), 3);
        assert_eq!(stream.pipeline.config, Config::default());
        assert_eq!(control.config(), Config::default());
        // No such setting, no such value, no such output: never handed on.
        assert!(!hub.ask_for_test(&[6, 0], start + Duration::from_secs(3)));
        assert!(!hub.ask_for_test(&[0, 2], start + Duration::from_secs(4)));
        assert!(!hub.ask_for_test(&[ASK_SOCKETS, 0, 0, 0x40], start + Duration::from_secs(5)));
        stream.sync(&control, &mut emitter);
        assert_eq!(frames.lock().unwrap().len(), 3);
        // A webview that is gone is asked nothing more.
        emitter.alive = false;
        assert!(hub.ask_for_test(&[4, 1], start + Duration::from_secs(6)));
        stream.sync(&control, &mut emitter);
        assert_eq!(frames.lock().unwrap().len(), 3);
    }

    #[test]
    fn a_session_tells_the_page_its_source_and_settings_first_and_its_end_last() {
        let shared = Shared::default();
        let (_id, page) = shared.hub.join().unwrap();
        assert_eq!(page_frames(&page), [vec![FRAME_IDLE]]);
        let (sink, frames) = {
            let (emitter, frames) = collecting();
            (emitter.sink, frames)
        };
        let settings = config(|c| {
            c.eeg_region = EegRegion::Occipital;
            c.range = Range::Raw;
        });
        assert!(shared.start(1, Job::Simulated, settings, sink));
        thread::sleep(Duration::from_millis(300));
        shared.stop(Some(1));
        let seen = page_frames(&page);
        let mut expected = vec![
            FRAME_CONFIG,
            1,
            0,
            4,
            0,
            0,
            0,
            1,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
        ];
        // Every group's own band, and no compensation: every slot empty.
        expected.extend([0; BAND_GROUPS.len() * 4]);
        for _ in 0..EXG_COUNT * COMP_MAX_ROWS {
            expected.extend([255, 0, 0]);
        }
        assert_eq!(seen[0], expected);
        assert_eq!(seen[1][..2], [FRAME_STATE, STATE_STREAMING]);
        assert_eq!(seen.last().unwrap(), &[FRAME_END, END_STOPPED]);
        // Watched from its first moment: traces behind the values.
        for tag in [FRAME_VALUES, FRAME_SIGNALS, FRAME_RAW] {
            assert!(seen.iter().filter(|f| f[0] == tag).count() >= 10, "{tag}");
        }
        // The webview got its three kinds of frame and no other.
        let sent = frames.lock().unwrap();
        assert!(sent
            .iter()
            .all(|f| matches!(f[0], FRAME_STATE | FRAME_VALUES | FRAME_END)));
        assert_eq!(sent.last().unwrap(), &[FRAME_END, END_STOPPED]);
        // Every frame is one of the fixed sizes the page reads by.
        for frame in &seen {
            let expected = match frame[0] {
                FRAME_STATE => 10,
                FRAME_VALUES => VALUES_FRAME_BYTES,
                FRAME_END => 2,
                FRAME_SIGNALS => SIGNALS_FRAME_BYTES,
                FRAME_QUALITY => QUALITY_FRAME_BYTES,
                FRAME_RAW => RAW_FRAME_BYTES,
                FRAME_CONFIG => CONFIG_FRAME_BYTES,
                FRAME_IDLE => 1,
                tag => panic!("a frame the page does not know: {tag}"),
            };
            assert_eq!(frame.len(), expected, "tag {}", frame[0]);
        }
        // A session that is over before it begins says END to the webview
        // and nothing to the page.
        shared.stop(Some(2));
        let (emitter, early) = collecting();
        assert!(shared.start(2, Job::Simulated, Config::default(), emitter.sink));
        assert_eq!(*early.lock().unwrap(), [end_frame(END_STOPPED)]);
        assert!(page_frames(&page).is_empty());
    }

    /// Not a check: a way to LOOK at the signal page with no app and no
    /// headset. It serves the page, prints its address, and after
    /// `GALEA_VIEW_IDLE` seconds (default 0) runs the simulated source for
    /// `GALEA_VIEW_SECONDS` (default 60), then stays up five seconds more.
    /// What the page asks for is applied as the webview applies it: the
    /// SETTING frame becomes new settings through `configure`. The node's
    /// wired outputs are `GALEA_VIEW_WIRED` (a mask; default Alpha alone), and
    /// a sockets request keeps them as they were, as the webview does.
    /// `cargo test live_signal_page -- --ignored --nocapture`
    #[test]
    #[ignore = "serves the signal page for a person or a browser script to look at"]
    fn live_signal_page_on_the_simulated_source() {
        let seconds = |name: &str, default: u64| {
            std::env::var(name)
                .ok()
                .and_then(|text| text.parse().ok())
                .unwrap_or(default)
        };
        let lang = std::env::var("GALEA_VIEW_LANG").unwrap_or_default();
        let shared = Arc::new(Shared::default());
        let view = crate::galea_view::ViewState::default();
        let url = view.open(Arc::clone(&shared.hub), &lang).unwrap();
        println!("GALEA_VIEW_URL {url}");
        thread::sleep(Duration::from_secs(seconds("GALEA_VIEW_IDLE", 0)));
        let webview = Arc::clone(&shared);
        let mut indices = [0u8; SETTING_SIZES.len()];
        // A fresh node's four sockets: alpha, emg, eda_response, beat.
        let mut shown: u32 = (1 << 2) | (1 << 6) | (1 << 17) | (1 << 19);
        let wired = (seconds("GALEA_VIEW_WIRED", 1 << 2) as u32) & OUTPUT_MASK;
        let mut sensors_off: u32 = 0;
        let mut bands = [[0u16; 2]; BAND_GROUPS.len()];
        let mut compensation: Vec<[i32; 3]> = Vec::new();
        let settings = move |indices: &[u8; SETTING_SIZES.len()],
                             shown: u32,
                             sensors_off: u32,
                             bands: [[u16; 2]; BAND_GROUPS.len()],
                             compensation: &[[i32; 3]]| {
            let word = |vocabulary: &[&str], i: usize| vocabulary[usize::from(indices[i])].into();
            Config::decode(&ConfigArgs {
                eeg_filter: word(&EEG_FILTERS, 0),
                eeg_region: word(&EEG_REGIONS, 1),
                emg_mode: word(&EMG_MODES, 2),
                mains: word(&MAINS, 3),
                smoothing: word(&SMOOTHINGS, 4),
                range: word(&RANGES, 5),
                shown,
                wired,
                sensors_off,
                bands,
                compensation: compensation.to_vec(),
            })
        };
        let first = settings(&indices, shown, sensors_off, bands, &compensation);
        let sink: Sink = Box::new(move |frame| {
            match frame[..] {
                [FRAME_SETTING, field, value] => {
                    println!("GALEA_VIEW_SETTING {field} {value}");
                    indices[usize::from(field)] = value;
                }
                [FRAME_SETTING, ASK_SOCKETS, a, b, c] => {
                    let asked = u32::from_le_bytes([a, b, c, 0]);
                    println!("GALEA_VIEW_SOCKETS {asked}");
                    shown = (asked & !wired) | (shown & wired);
                }
                [FRAME_SETTING, ASK_SENSORS, a, b, c, d] => {
                    sensors_off = u32::from_le_bytes([a, b, c, d]);
                    println!("GALEA_VIEW_SENSORS {sensors_off}");
                }
                [FRAME_SETTING, ASK_BAND, group, a, b, c, d] => {
                    let band = [u16::from_le_bytes([a, b]), u16::from_le_bytes([c, d])];
                    println!("GALEA_VIEW_BAND {group} {} {}", band[0], band[1]);
                    bands[usize::from(group)] = band;
                }
                // As `galeaValuesWithCompensation` writes it: every channel in
                // the mask gets exactly these rows, but one of itself.
                [FRAME_SETTING, ASK_COMP, a, b, c, d, n, ref rows @ ..] => {
                    let targets = u32::from_le_bytes([a, b, c, d]);
                    let rows: Vec<(i32, i32)> = rows
                        .chunks_exact(3)
                        .map(|row| {
                            (
                                i32::from(row[0]),
                                i32::from(i16::from_le_bytes([row[1], row[2]])),
                            )
                        })
                        .collect();
                    println!("GALEA_VIEW_COMP {targets} {n} {rows:?}");
                    compensation.retain(|[target, _, _]| targets & (1 << target) == 0);
                    for target in 0..EXG_COUNT as i32 {
                        if targets & (1 << target) != 0 {
                            for &(source, percent) in
                                rows.iter().filter(|(source, _)| *source != target)
                            {
                                compensation.push([target, source, percent]);
                            }
                        }
                    }
                    compensation.sort_unstable();
                }
                _ => return true,
            }
            webview.configure(
                1,
                settings(&indices, shown, sensors_off, bands, &compensation),
            );
            true
        });
        assert!(shared.start(1, Job::Simulated, first, sink));
        println!("GALEA_VIEW_STREAMING");
        thread::sleep(Duration::from_secs(seconds("GALEA_VIEW_SECONDS", 60)));
        shared.stop(Some(1));
        println!("GALEA_VIEW_STOPPED");
        thread::sleep(Duration::from_secs(5));
        view.stop();
    }

    // ---- the stream's bookkeeping ----------------------------------------------------

    #[test]
    fn a_stream_counts_packets_and_paces_its_frames() {
        let control = Control::new(Config::default());
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut stream = Stream::new(&control, start);
        let mut simulator = Simulator::new();
        let (mut emitter, frames) = collecting();

        // What is not whole packets is not data.
        for junk in [0, 1, 57, 113, 115, 26 * PACKET_BYTES] {
            assert!(!stream.datagram(&vec![0u8; junk], start));
        }
        assert_eq!((stream.pipeline.samples, stream.counted), (0, 0));

        // A second of data, five packets every 20 ms.
        for batch in 0..50 {
            assert!(stream.datagram(&simulator.datagram(5), at(20 * batch)));
        }
        assert_eq!((stream.pipeline.samples, stream.counted), (250, 250));
        stream.emit(STATE_STREAMING, true, at(1000), &mut emitter);
        {
            let sent = frames.lock().unwrap();
            assert_eq!(sent.len(), 2);
            assert!(is_values(&sent[0]));
            // 250 packets in the second, and the simulator's battery.
            assert_eq!(sent[1], state_frame(STATE_STREAMING, 250.0, 87.0));
        }
        // Not due yet; then one VALUES frame per sixtieth of a second.
        stream.emit(STATE_STREAMING, true, at(1005), &mut emitter);
        assert_eq!(frames.lock().unwrap().len(), 2);
        stream.emit(STATE_STREAMING, true, at(1017), &mut emitter);
        stream.emit(STATE_STREAMING, true, at(1018), &mut emitter);
        assert_eq!(frames.lock().unwrap().len(), 3);
        // A session that is not streaming sends its state and no values.
        stream.emit(STATE_SILENT, false, at(2100), &mut emitter);
        {
            let sent = frames.lock().unwrap();
            assert_eq!(sent.len(), 4);
            assert_eq!(sent[3], state_frame(STATE_SILENT, 0.0, 87.0));
        }
    }

    #[test]
    fn a_stream_follows_the_settings_and_settles_anew_after_a_break() {
        let control = Control::new(Config::default());
        let start = Instant::now();
        let mut stream = Stream::new(&control, start);
        let mut simulator = Simulator::new();
        // Ten seconds: the pulse is found.
        for batch in 0..500u64 {
            stream.datagram(
                &simulator.datagram(5),
                start + Duration::from_millis(20 * batch),
            );
        }
        assert!(stream.pipeline.pulse.last_peak.is_some());
        assert_eq!(stream.pipeline.config.range, Range::Unit);
        let (mut emitter, _frames) = collecting();
        stream.sync(&control, &mut emitter);
        assert_eq!(stream.pipeline.config, Config::default());
        control.set_config(config(|c| c.range = Range::Raw));
        stream.sync(&control, &mut emitter);
        assert_eq!(stream.pipeline.config.range, Range::Raw);
        // A pause no longer than the gap is only a pause.
        let later = start + Duration::from_millis(20 * 499) + REJOIN_GAP;
        stream.datagram(&simulator.datagram(5), later);
        assert!(stream.pipeline.pulse.last_peak.is_some());
        // A longer one is a break: the pulse is timed afresh.
        let much_later = later + REJOIN_GAP + Duration::from_millis(1);
        stream.datagram(&simulator.datagram(5), much_later);
        assert!(stream.pipeline.pulse.last_peak.is_none());
        assert_eq!(stream.pipeline.samples, 2510);
    }

    // ---- helpers: sessions -------------------------------------------------------------

    /// No wait in a test is longer than this.
    const LIMIT: Duration = Duration::from_secs(10);

    /// The device waits, shortened.
    const FAST: Timing = Timing {
        ack: Duration::from_millis(200),
        clock: Duration::from_millis(60),
        first_data: Duration::from_millis(400),
        silence: Duration::from_millis(250),
        drain: Duration::from_millis(250),
        discover: Duration::from_millis(600),
    };

    const HANDSHAKE: [&str; 6] = ["d", "~6", "F4444444", "F4444444", "F4444444", "b"];

    /// The receiving end of a session's frames.
    struct Tap {
        frames: Receiver<Vec<u8>>,
    }

    fn tap() -> (Sink, Tap) {
        let (sender, frames) = mpsc::channel();
        (
            Box::new(move |frame| sender.send(frame).is_ok()),
            Tap { frames },
        )
    }

    impl Tap {
        /// The frames up to and including the first one `wanted` accepts.
        fn until(&self, wanted: impl Fn(&[u8]) -> bool) -> Vec<Vec<u8>> {
            let deadline = Instant::now() + LIMIT;
            let mut seen = Vec::new();
            loop {
                let left = deadline.saturating_duration_since(Instant::now());
                match self.frames.recv_timeout(left) {
                    Ok(frame) => {
                        let found = wanted(&frame);
                        seen.push(frame);
                        if found {
                            return seen;
                        }
                    }
                    Err(_) => panic!(
                        "the frame never came; {} others did, the last {:?}",
                        seen.len(),
                        seen.last()
                    ),
                }
            }
        }

        /// Every frame until the session let go of its sink.
        fn to_end(&self) -> Vec<Vec<u8>> {
            let deadline = Instant::now() + LIMIT;
            let mut seen = Vec::new();
            loop {
                let left = deadline.saturating_duration_since(Instant::now());
                match self.frames.recv_timeout(left) {
                    Ok(frame) => seen.push(frame),
                    Err(RecvTimeoutError::Disconnected) => return seen,
                    Err(RecvTimeoutError::Timeout) => panic!("the session did not end"),
                }
            }
        }
    }

    /// A session's last frames: exactly one END, with `reason`, last.
    fn assert_closed(frames: &[Vec<u8>], reason: u8) {
        assert_eq!(frames.last(), Some(&end_frame(reason)));
        assert_eq!(frames.iter().filter(|f| is_end(f)).count(), 1);
    }

    /// The same, with the all-zero VALUES frame a session that ran sends first.
    fn assert_zeroed_and_closed(frames: &[Vec<u8>], reason: u8) {
        assert_closed(frames, reason);
        assert!(frames.len() >= 2 && is_zeros(&frames[frames.len() - 2]));
    }

    fn start(shared: &Shared, id: u32, job: Job) -> Tap {
        let (sink, tap) = tap();
        assert!(shared.start(id, job, Config::default(), sink));
        tap
    }

    /// How a fake device behaves.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Fake {
        /// Acknowledges, streams after `b`, falls quiet on `s`.
        Normal,
        /// Hears everything and answers nothing.
        Mute,
        /// Refuses `d`.
        Refuses,
        /// Never answers the clock handshake.
        NoClock,
        /// Is streaming already (left so by someone who never said `s`), and
        /// streams on through this many `s` before it obeys one.
        Busy(usize),
        /// Streams, pauses, streams again.
        Pauses,
        /// Acknowledges everything and never sends data.
        NoData,
        /// Streams on through this many `s` before it obeys one.
        Deaf(usize),
    }

    const PAUSE_AFTER: Duration = Duration::from_millis(300);
    const PAUSE_FOR: Duration = Duration::from_millis(700);

    /// A headset on loopback, on a thread of its own.
    struct Device {
        address: SocketAddr,
        log: Arc<Mutex<Vec<Vec<u8>>>>,
        streaming: Arc<AtomicBool>,
        stop: Arc<AtomicBool>,
        thread: Option<JoinHandle<()>>,
    }

    impl Device {
        fn spawn(fake: Fake) -> Device {
            let socket = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            socket.set_nonblocking(true).unwrap();
            let address = socket.local_addr().unwrap();
            let log = Arc::new(Mutex::new(Vec::new()));
            let streaming = Arc::new(AtomicBool::new(false));
            let stop = Arc::new(AtomicBool::new(false));
            let thread = {
                let (log, streaming, stop) =
                    (Arc::clone(&log), Arc::clone(&streaming), Arc::clone(&stop));
                thread::spawn(move || fake_device(&socket, fake, &log, &streaming, &stop))
            };
            Device {
                address,
                log,
                streaming,
                stop,
                thread: Some(thread),
            }
        }

        fn heard_so_far(&self) -> Vec<String> {
            let log = self.log.lock().unwrap();
            log.iter()
                .map(|c| String::from_utf8_lossy(c).into_owned())
                .collect()
        }

        /// Every datagram it received, in order. Waits a moment first: a
        /// datagram sent just now is not in the log yet, and "it heard
        /// nothing more" would pass for that reason alone.
        fn commands(&self) -> Vec<String> {
            thread::sleep(Duration::from_millis(40));
            self.heard_so_far()
        }

        fn heard(&self, command: &str) -> usize {
            self.commands().iter().filter(|c| *c == command).count()
        }

        fn await_heard(&self, command: &str) {
            let deadline = Instant::now() + LIMIT;
            while !self.heard_so_far().iter().any(|c| c == command) {
                assert!(Instant::now() < deadline, "never heard {command:?}");
                thread::sleep(POLL);
            }
        }

        fn is_streaming(&self) -> bool {
            self.streaming.load(Ordering::SeqCst)
        }
    }

    impl Drop for Device {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    fn fake_device(
        socket: &UdpSocket,
        fake: Fake,
        log: &Mutex<Vec<Vec<u8>>>,
        streaming: &AtomicBool,
        stop: &AtomicBool,
    ) {
        let mut simulator = Simulator::new();
        let mut peer: Option<SocketAddr> = None;
        let mut on = matches!(fake, Fake::Busy(_));
        let mut begun = false;
        let mut deaf = match fake {
            Fake::Deaf(times) | Fake::Busy(times) => times,
            _ => 0,
        };
        let mut started = Instant::now();
        let mut next = started;
        let mut sent = 0u32;
        let mut buffer = [0u8; 256];
        while !stop.load(Ordering::SeqCst) {
            if let Ok((n, from)) = socket.recv_from(&mut buffer) {
                let command = &buffer[..n];
                log.lock().unwrap().push(command.to_vec());
                peer = Some(from);
                let answer: Option<&[u8]> = match (fake, command) {
                    (Fake::Mute, _) => None,
                    (_, b"s") => {
                        if deaf > 0 {
                            deaf -= 1;
                        } else {
                            on = false;
                        }
                        None
                    }
                    (Fake::Busy(_), _) if on && !begun => None,
                    (Fake::Refuses, b"d") => Some(&b"Invalid"[..]),
                    (_, b"b") => {
                        on = fake != Fake::NoData;
                        begun = true;
                        started = Instant::now();
                        next = started;
                        None
                    }
                    (Fake::NoClock, [b'F', ..]) => None,
                    (_, [b'F', ..]) => Some(&b"T0012345"[..]),
                    _ => Some(&b"A"[..]),
                };
                if let Some(answer) = answer {
                    let _ = socket.send_to(answer, from);
                }
            }
            streaming.store(on, Ordering::SeqCst);
            thread::sleep(Duration::from_millis(1));
            let (Some(peer), true) = (peer, on) else {
                continue;
            };
            let now = Instant::now();
            let since = now.saturating_duration_since(started);
            let paused =
                fake == Fake::Pauses && since >= PAUSE_AFTER && since < PAUSE_AFTER + PAUSE_FOR;
            if paused || now < next {
                continue;
            }
            let _ = socket.send_to(&simulator.datagram(5), peer);
            sent += 1;
            if begun && sent % 7 == 0 {
                // Neither is data: half a packet, and one packet too many.
                let _ = socket.send_to(&[0u8; PACKET_BYTES / 2], peer);
                let _ = socket.send_to(&[0u8; PACKET_BYTES * (MAX_PACKETS_PER_DATAGRAM + 1)], peer);
            }
            // Before `b` this is a headset nobody stopped: as fast as it can.
            let every = Duration::from_millis(if begun { 20 } else { 2 });
            next = (next + every).max(now);
        }
    }

    // ---- sessions: the simulated source ------------------------------------------------

    #[test]
    fn a_simulated_session_streams_until_it_is_stopped() {
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Simulated);
        let opening = tap.until(is_values);
        assert_eq!(opening[0], state_frame(STATE_STREAMING, 0.0, -1.0));
        // A second of it: about sixty frames, and the rate and battery.
        let second = tap.until(|f| is_state(f, STATE_STREAMING));
        let state = second.last().unwrap();
        let pps = f32_at(state, 2);
        assert!((200.0..300.0).contains(&pps), "{pps} packets a second");
        assert_eq!(f32_at(state, 6), 87.0);
        let frames: Vec<_> = second.iter().filter(|f| is_values(f)).collect();
        assert!((30..=75).contains(&frames.len()), "{} frames", frames.len());
        for frame in frames {
            assert!(values(frame).iter().all(|v| (0.0..=1.0).contains(v)));
        }
        shared.stop(Some(1));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        // The stop waited for the thread, and took it out of the slot.
        assert!(shared.lock().running.is_none());
    }

    #[test]
    fn stop_and_configure_reach_only_the_session_they_name() {
        let shared = Shared::default();
        let tap = start(&shared, 7, Job::Simulated);
        tap.until(is_values);
        let raw = config(|c| c.range = Range::Raw);
        let moving = |f: &[u8]| is_values(f) && values(f)[OUT_MOTION] > 1.0;
        // Another session's settings and stop do nothing here.
        shared.configure(8, raw);
        shared.stop(Some(8));
        let after = Instant::now() + Duration::from_millis(300);
        while Instant::now() < after {
            let frames = tap.until(is_values);
            assert!(!frames.iter().any(|f| is_end(f) || moving(f)));
        }
        // Its own settings do: raw motion is degrees a second.
        shared.configure(7, raw);
        tap.until(moving);
        shared.stop(Some(7));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        // The stop that named session 8 was remembered: 8 is over before it
        // begins, with END alone and no thread.
        let early = start(&shared, 8, Job::Simulated);
        assert_eq!(early.to_end(), [end_frame(END_STOPPED)]);
        assert!(shared.lock().running.is_none());
        // And it was spent: the next session 8 runs.
        let again = start(&shared, 8, Job::Simulated);
        again.until(is_values);
        shared.stop(Some(8));
        assert_zeroed_and_closed(&again.to_end(), END_STOPPED);
    }

    #[test]
    fn an_early_stop_is_not_remembered_for_ever() {
        let shared = Shared::default();
        shared.stop(Some(5));
        assert!(shared.lock().early_stop.is_some());
        // Another id is not this stop's business, and uses it up.
        let other = start(&shared, 6, Job::Simulated);
        other.until(is_values);
        assert!(shared.lock().early_stop.is_none());
        shared.stop(Some(6));
        other.to_end();
        // One older than its time to live is ignored.
        let Some(long_ago) = Instant::now().checked_sub(EARLY_STOP_TTL + Duration::from_secs(1))
        else {
            return;
        };
        shared.lock().early_stop = Some((5, long_ago));
        let late = start(&shared, 5, Job::Simulated);
        late.until(is_values);
        shared.stop(None);
        assert_zeroed_and_closed(&late.to_end(), END_STOPPED);
    }

    #[test]
    fn a_start_replaces_what_runs() {
        let shared = Shared::default();
        let first = start(&shared, 1, Job::Simulated);
        first.until(is_values);
        let second = start(&shared, 2, Job::Simulated);
        // The old session has ended, and says why, before the start returns.
        assert_zeroed_and_closed(&first.to_end(), END_REPLACED);
        second.until(is_values);
        // A late stop for the old one does not touch its successor.
        shared.stop(Some(1));
        second.until(is_values);
        second.until(is_values);
        shared.stop(Some(2));
        assert_zeroed_and_closed(&second.to_end(), END_STOPPED);
    }

    #[test]
    fn an_address_that_is_not_private_ends_before_any_socket() {
        for typed in [
            "8.8.8.8",
            "127.0.0.1",
            "192.168.1.20:2390",
            "galea.local",
            " 192.168.1.20",
            "10.0.0.256",
            "0x0a.0.0.1",
            "239.255.255.250",
        ] {
            let shared = Shared::default();
            let tap = start(&shared, 1, Job::Device(typed.to_string()));
            // No CONNECTING, no SEARCHING: nothing was tried.
            assert_eq!(tap.to_end(), [end_frame(END_BAD_ADDRESS)], "{typed:?}");
        }
    }

    #[test]
    fn a_page_load_stops_the_session_and_refuses_the_old_pages_late_start() {
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Simulated);
        tap.until(is_values);
        shared.page_gone();
        // A start right behind the load was sent by the page that went.
        let late = start(&shared, 2, Job::Simulated);
        assert_eq!(late.to_end(), [end_frame(END_STOPPED)]);
        assert!(shared.lock().running.is_none());
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        // The new page's own start, a moment later, runs.
        thread::sleep(RELOAD_GUARD + Duration::from_millis(60));
        let fresh = start(&shared, 1, Job::Simulated);
        fresh.until(is_values);
        shared.stop(Some(1));
        assert_zeroed_and_closed(&fresh.to_end(), END_STOPPED);
    }

    #[test]
    fn a_stop_from_the_new_page_is_not_spent_on_the_old_pages_session() {
        let shared = Shared::default();
        let old = start(&shared, 1, Job::Simulated);
        old.until(is_values);
        // The page reloads. Its session is only signalled: it is still in
        // the slot, and it must no longer answer to the number 1.
        shared.page_gone();
        assert_eq!(shared.lock().running.as_ref().map(|r| r.id), Some(None));
        thread::sleep(RELOAD_GUARD + Duration::from_millis(60));
        // The new page counts from 1 again. Its stop of ITS session 1
        // overtakes that session's start...
        shared.configure(1, config(|c| c.range = Range::Raw));
        shared.stop(Some(1));
        assert!(shared.lock().early_stop.is_some());
        // ...so that session is over before it begins: one END, no thread.
        let new = start(&shared, 1, Job::Simulated);
        assert_eq!(new.to_end(), [end_frame(END_STOPPED)]);
        assert!(shared.lock().running.is_none());
        // The old one ended as stopped, by the page load.
        assert_zeroed_and_closed(&old.to_end(), END_STOPPED);
    }

    #[test]
    fn a_shutdown_stops_whatever_runs_even_an_orphan() {
        let state = GaleaState::default();
        // Nothing runs: nothing happens.
        state.shutdown();
        let tap = start(&state.0, 3, Job::Simulated);
        tap.until(is_values);
        state.shutdown();
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        assert!(state.0.lock().running.is_none());
        // A session whose page went is still joined.
        let tap = start(&state.0, 4, Job::Simulated);
        tap.until(is_values);
        state.0.page_gone();
        state.shutdown();
        assert!(state.0.lock().running.is_none());
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
    }

    #[test]
    fn a_session_whose_webview_is_gone_ends_itself() {
        let device = Device::spawn(Fake::Normal);
        let shared = Shared::default();
        let frames = Arc::new(AtomicU32::new(0));
        let counted = Arc::clone(&frames);
        // The channel fails at the first VALUES frame.
        let sink: Sink = Box::new(move |frame| {
            counted.fetch_add(1, Ordering::SeqCst);
            !is_values(&frame)
        });
        let job = Job::Loopback(device.address, FAST);
        assert!(shared.start(1, job, Config::default(), sink));
        // Nobody stops it, and the headset is told `s` all the same.
        device.await_heard("s");
        let deadline = Instant::now() + LIMIT;
        while !shared.lock().running.as_ref().unwrap().thread.is_finished() {
            assert!(Instant::now() < deadline, "the thread never ended");
            thread::sleep(POLL);
        }
        assert_eq!(device.heard("s"), 1);
        // CONNECTING, STREAMING, the refused VALUES frame; nothing after it.
        assert_eq!(frames.load(Ordering::SeqCst), 3);
    }

    // ---- sessions: a device --------------------------------------------------------------

    #[test]
    fn a_device_session_shakes_hands_streams_and_says_s_once() {
        let device = Device::spawn(Fake::Normal);
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        let opening = tap.until(is_values);
        assert_eq!(opening[0], state_frame(STATE_CONNECTING, 0.0, -1.0));
        assert!(opening.iter().any(|f| is_state(f, STATE_STREAMING)));
        assert_eq!(device.commands(), HANDSHAKE);
        // The rate over a second, and the battery. The device also sends
        // half a packet and 26 packets now and then: neither is counted.
        let second = tap.until(|f| is_state(f, STATE_STREAMING) && f32_at(f, 2) > 0.0);
        let state = second.last().unwrap();
        let pps = f32_at(state, 2);
        assert!((100.0..300.0).contains(&pps), "{pps} packets a second");
        assert_eq!(f32_at(state, 6), 87.0);
        for frame in second.iter().filter(|f| is_values(f)) {
            assert!(values(frame).iter().all(|v| (0.0..=1.0).contains(v)));
        }
        shared.stop(Some(1));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        // It obeyed the first `s`, so there was no second.
        assert_eq!(device.heard("s"), 1);
        assert_eq!(device.commands().last().unwrap(), "s");
        assert!(!device.is_streaming());
    }

    #[test]
    fn a_stop_the_headset_did_not_hear_is_said_again() {
        let device = Device::spawn(Fake::Deaf(1));
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        tap.until(is_values);
        shared.stop(Some(1));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        // Data kept coming after the first, so a second went out; that one
        // was obeyed, so no third.
        assert_eq!(device.heard("s"), 2);
        assert!(!device.is_streaming());
    }

    #[test]
    fn a_headset_that_never_obeys_is_told_three_times_and_no_more() {
        let device = Device::spawn(Fake::Deaf(usize::MAX));
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        tap.until(is_values);
        let asked = Instant::now();
        shared.stop(Some(1));
        // The stop does not wait on for a headset that will not listen.
        let took = asked.elapsed();
        assert!(took <= STOP_WAIT + Duration::from_millis(250), "{took:?}");
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        assert_eq!(device.heard("s"), STOP_SENDS);
        assert_eq!(STOP_SENDS, 3);
        // Every one of them left while the stop was still waiting.
        assert!(FAST.drain * 2 < STOP_WAIT && TIMING.drain * 2 < STOP_WAIT);
    }

    #[test]
    fn a_page_load_tells_the_headset_s_before_any_wait() {
        let device = Device::spawn(Fake::Normal);
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        tap.until(is_values);
        // Only a signal: the page-load hook does not wait for the thread.
        let asked = Instant::now();
        shared.page_gone();
        let signalled = asked.elapsed();
        device.await_heard("s");
        let heard = asked.elapsed();
        assert!(signalled < Duration::from_millis(100), "{signalled:?}");
        // Sooner than the first drain could have ended.
        assert!(heard < FAST.drain / 2, "{heard:?}");
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        assert_eq!(device.heard("s"), 1);
    }

    #[test]
    fn a_stream_that_falls_silent_says_so_and_comes_back() {
        let device = Device::spawn(Fake::Pauses);
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        tap.until(is_values);
        // Silence: zeros first, then the state.
        let quiet = tap.until(|f| is_state(f, STATE_SILENT));
        assert!(is_zeros(&quiet[quiet.len() - 2]));
        // Nothing but state frames until the data is back.
        let back = tap.until(|f| is_state(f, STATE_STREAMING));
        assert!(back.iter().all(|f| !is_values(f)));
        tap.until(|f| is_values(f) && !is_zeros(f));
        shared.stop(Some(1));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        assert_eq!(device.commands()[..6], HANDSHAKE);
    }

    #[test]
    fn a_headset_that_never_sends_data_is_silent_not_streaming() {
        let device = Device::spawn(Fake::NoData);
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        let frames = tap.until(|f| is_state(f, STATE_SILENT));
        assert_eq!(frames[0], state_frame(STATE_CONNECTING, 0.0, -1.0));
        assert!(frames.iter().all(|f| !is_state(f, STATE_STREAMING)));
        assert!(frames.iter().all(|f| !is_values(f) || is_zeros(f)));
        shared.stop(Some(1));
        assert_closed(&tap.to_end(), END_STOPPED);
        // It was started, so it is stopped.
        assert_eq!(device.heard("s"), 1);
    }

    #[test]
    fn an_address_nobody_answers_at_is_not_found_and_a_refusal_is_not_ready() {
        // "Answered but not ready" is said only of something that answered:
        // silence at a typed address is "no headset found".
        for (fake, end) in [(Fake::Mute, END_NOT_FOUND), (Fake::Refuses, END_NOT_READY)] {
            let device = Device::spawn(fake);
            let shared = Shared::default();
            let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
            assert_eq!(
                tap.to_end(),
                [state_frame(STATE_CONNECTING, 0.0, -1.0), end_frame(end)],
                "{fake:?}"
            );
            // Nothing was started, so nothing is stopped.
            assert_eq!(device.commands(), ["d"]);
        }
    }

    #[test]
    fn the_clock_handshake_is_waited_for_but_not_needed() {
        let device = Device::spawn(Fake::NoClock);
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        tap.until(is_values);
        assert_eq!(device.commands(), HANDSHAKE);
        shared.stop(Some(1));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
    }

    #[test]
    fn a_headset_left_streaming_is_stopped_and_asked_again() {
        let device = Device::spawn(Fake::Busy(0));
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        tap.until(is_values);
        let mut expected = vec!["d", "s"];
        expected.extend(HANDSHAKE);
        assert_eq!(device.commands(), expected);
        shared.stop(Some(1));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        assert_eq!(device.heard("s"), 2);
    }

    #[test]
    fn a_headset_left_streaming_is_told_to_stop_at_once_and_three_times_at_most() {
        // Deaf to two: only a stop said BEFORE the first wait has a third
        // left, and without the third the second `d` meets the stream again.
        let device = Device::spawn(Fake::Busy(2));
        let shared = Shared::default();
        let tap = start(&shared, 1, Job::Loopback(device.address, FAST));
        tap.until(is_values);
        let mut expected = vec!["d", "s", "s", "s"];
        expected.extend(HANDSHAKE);
        assert_eq!(device.commands(), expected);
        shared.stop(Some(1));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        assert_eq!(device.heard("s"), STOP_SENDS + 1);

        // Deaf to all three, it is left alone: the session ends, not ready.
        let device = Device::spawn(Fake::Busy(STOP_SENDS));
        let tap = start(&shared, 2, Job::Loopback(device.address, FAST));
        let frames = tap.to_end();
        assert!(!frames.iter().any(|f| is_values(f)));
        assert_closed(&frames, END_NOT_READY);
        assert_eq!(device.commands(), ["d", "s", "s", "s", "d"]);
    }

    #[test]
    fn a_stop_during_the_handshake_ends_at_once_and_sends_no_s() {
        // Waiting two seconds for the answer to `d`.
        let slow = Timing {
            ack: Duration::from_secs(2),
            clock: Duration::from_secs(2),
            ..FAST
        };
        for (fake, heard) in [
            (Fake::Mute, vec!["d"]),
            (Fake::NoClock, vec!["d", "~6", "F4444444"]),
        ] {
            let device = Device::spawn(fake);
            let shared = Shared::default();
            let tap = start(&shared, 1, Job::Loopback(device.address, slow));
            device.await_heard(heard.last().unwrap());
            let asked = Instant::now();
            shared.stop(Some(1));
            assert!(asked.elapsed() < Duration::from_secs(1));
            assert_eq!(
                tap.to_end(),
                [
                    state_frame(STATE_CONNECTING, 0.0, -1.0),
                    end_frame(END_STOPPED)
                ]
            );
            // Nothing streams before `b`: there is nothing to stop.
            assert_eq!(device.commands(), heard, "{fake:?}");
        }
    }

    #[test]
    fn replacing_a_device_session_stops_the_headset_first() {
        let device = Device::spawn(Fake::Normal);
        let shared = Shared::default();
        let first = start(&shared, 1, Job::Loopback(device.address, FAST));
        first.until(is_values);
        // The same headset again, as a click on the arm light does.
        let second = start(&shared, 2, Job::Loopback(device.address, FAST));
        assert_zeroed_and_closed(&first.to_end(), END_REPLACED);
        second.until(is_values);
        let mut expected = HANDSHAKE.to_vec();
        expected.push("s");
        expected.extend(HANDSHAKE);
        assert_eq!(device.commands(), expected);
        GaleaState(Arc::new(shared)).shutdown();
        assert_zeroed_and_closed(&second.to_end(), END_STOPPED);
        assert_eq!(device.heard("s"), 2);
    }

    #[test]
    fn a_command_an_earlier_refusal_used_up_is_sent_again() {
        // A datagram to a closed port earns an ICMP refusal, which the
        // socket's NEXT call reports instead of sending. Where the platform
        // reports nothing the command simply arrives the first time.
        for _ in 0..5 {
            let listener = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let address = listener.local_addr().unwrap();
            let socket = open_device_socket(address).unwrap();
            drop(listener);
            let _ = socket.send(b"x");
            thread::sleep(Duration::from_millis(30));
            // Another test may have been given the port meanwhile.
            let Ok(listener) = UdpSocket::bind(address) else {
                continue;
            };
            listener.set_read_timeout(Some(LIMIT)).unwrap();
            assert!(send_command(&socket, b"s"));
            let mut buffer = [0u8; 16];
            loop {
                let (n, _) = listener
                    .recv_from(&mut buffer)
                    .expect("the command was lost");
                if &buffer[..n] != b"x" {
                    assert_eq!(&buffer[..n], b"s");
                    return;
                }
            }
        }
        panic!("no port stayed free");
    }

    /// Something that sends `bytes` to `to` every 5 ms for `lasting`.
    fn chatter(to: SocketAddr, bytes: &'static [u8], lasting: Duration) -> JoinHandle<()> {
        thread::spawn(move || {
            let socket = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let end = Instant::now() + lasting;
            while Instant::now() < end {
                let _ = socket.send_to(bytes, to);
                thread::sleep(Duration::from_millis(5));
            }
        })
    }

    #[test]
    fn a_drain_tells_a_quiet_end_from_data_still_coming() {
        let receiver = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        receiver.set_nonblocking(true).unwrap();
        let to = receiver.local_addr().unwrap();
        let timing = Timing {
            drain: Duration::from_millis(400),
            ..FAST
        };
        let longer = timing.drain + Duration::from_millis(300);
        const DATA: &[u8] = &[0u8; 2 * PACKET_BYTES];
        // Nothing at all: quiet, and the whole wait was waited.
        let began = Instant::now();
        assert!(drain(&receiver, &timing));
        assert!(began.elapsed() >= timing.drain);
        // Acks and other things that are not data, all the way through.
        let talk = chatter(to, b"A", longer);
        assert!(drain(&receiver, &timing));
        talk.join().unwrap();
        drain(&receiver, &timing);
        // Data that was on its way when the stop was said, and then no more.
        let talk = chatter(to, DATA, Duration::from_millis(40));
        assert!(drain(&receiver, &timing));
        talk.join().unwrap();
        // Data all the way through: not quiet.
        let talk = chatter(to, DATA, longer);
        assert!(!drain(&receiver, &timing));
        talk.join().unwrap();
        assert!(QUIET_TAIL < FAST.drain && QUIET_TAIL < TIMING.drain);
    }

    // ---- discovery -------------------------------------------------------------------------

    /// Something on loopback that answers every search with `replies`.
    struct Responder {
        address: SocketAddr,
        heard: Arc<Mutex<Vec<String>>>,
        stop: Arc<AtomicBool>,
        thread: Option<JoinHandle<()>>,
    }

    impl Responder {
        fn spawn(replies: Vec<Vec<u8>>) -> Responder {
            let socket = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            socket.set_nonblocking(true).unwrap();
            let address = socket.local_addr().unwrap();
            let heard = Arc::new(Mutex::new(Vec::new()));
            let stop = Arc::new(AtomicBool::new(false));
            let thread = {
                let (heard, stop) = (Arc::clone(&heard), Arc::clone(&stop));
                thread::spawn(move || {
                    let mut buffer = [0u8; 1024];
                    while !stop.load(Ordering::SeqCst) {
                        if let Ok((n, from)) = socket.recv_from(&mut buffer) {
                            let text = String::from_utf8_lossy(&buffer[..n]).into_owned();
                            heard.lock().unwrap().push(text);
                            for reply in &replies {
                                let _ = socket.send_to(reply, from);
                            }
                        }
                        thread::sleep(Duration::from_millis(1));
                    }
                })
            };
            Responder {
                address,
                heard,
                stop,
                thread: Some(thread),
            }
        }
    }

    impl Drop for Responder {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    /// A reply naming loopback, as a device at `port` would send it. The
    /// port rides in a header of the tests' own: a test device cannot sit
    /// on 2390.
    fn reply(location: &str, port: u16) -> Vec<u8> {
        format!(
            "HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nST: urn:schemas-upnp-org:device:Basic:1\r\n{location}\r\nX-PORT: {port}\r\n\r\n"
        )
        .into_bytes()
    }

    fn reply_for(device: &Device) -> Vec<u8> {
        reply(
            "LOCATION: http://127.0.0.1:80/description.xml",
            device.address.port(),
        )
    }

    /// The tests' `Accept`: production's rules (a strict LOCATION that is
    /// the sender's own address) with loopback standing in for the private
    /// network.
    fn loopback_accept() -> AcceptBox {
        Box::new(|reply, from| {
            let host = parse_dotted_quad(location_host(reply)?)?;
            if from.ip() != IpAddr::V4(host) {
                return None;
            }
            let text = std::str::from_utf8(reply).ok()?;
            let port = text.split("X-PORT: ").nth(1)?.split("\r\n").next()?;
            Some(SocketAddr::new(IpAddr::V4(host), port.parse().ok()?))
        })
    }

    fn search(shared: &Shared, responder: &Responder, timing: Timing) -> Tap {
        let job = Job::Search(vec![responder.address], loopback_accept(), timing);
        start(shared, 1, job)
    }

    #[test]
    fn discovery_finds_the_headset_among_the_replies() {
        let decoy = Device::spawn(Fake::Mute);
        let headset = Device::spawn(Fake::Normal);
        let bystander = Device::spawn(Fake::Normal);
        let responder = Responder::spawn(vec![
            // Points at another machine: not even a candidate.
            reply("LOCATION: http://127.0.0.2/", bystander.address.port()),
            reply_for(&decoy),
            reply_for(&headset),
        ]);
        let shared = Shared::default();
        let tap = search(&shared, &responder, FAST);
        let frames = tap.until(is_values);
        assert_eq!(frames[0], state_frame(STATE_SEARCHING, 0.0, -1.0));
        let at = |state: u8| frames.iter().position(|f| is_state(f, state)).unwrap();
        assert!(at(STATE_SEARCHING) < at(STATE_CONNECTING));
        assert!(at(STATE_CONNECTING) < at(STATE_STREAMING));
        // The search is BrainFlow's, to the address it was sent to.
        let searches = responder.heard.lock().unwrap().clone();
        assert!(searches.contains(&search_request(responder.address)));
        // A candidate is asked `d` and nothing more; the one that answers
        // `A` is the headset, and its `d` is not asked twice.
        assert_eq!(decoy.commands(), ["d"]);
        assert_eq!(headset.commands(), HANDSHAKE);
        assert!(bystander.commands().is_empty());
        shared.stop(Some(1));
        assert_zeroed_and_closed(&tap.to_end(), END_STOPPED);
        assert_eq!((headset.heard("s"), decoy.heard("s")), (1, 0));
    }

    #[test]
    fn the_search_is_sent_from_private_addresses_only_each_once() {
        let found = private_addresses();
        assert!(found.len() <= MAX_SEARCH_ADDRESSES);
        for (i, ip) in found.iter().enumerate() {
            assert!(is_private(*ip), "{ip}");
            assert!(!ip.is_loopback(), "{ip}");
            assert!(!found[..i].contains(ip), "{ip} twice");
        }
        // One socket per address, plus the default route's unbound one.
        assert!(search_sockets().len() <= found.len() + 1);
    }

    #[test]
    fn a_search_nobody_answers_ends_not_found() {
        let responder = Responder::spawn(Vec::new());
        let shared = Shared::default();
        let began = Instant::now();
        let tap = search(&shared, &responder, FAST);
        assert_eq!(
            tap.to_end(),
            [
                state_frame(STATE_SEARCHING, 0.0, -1.0),
                end_frame(END_NOT_FOUND)
            ]
        );
        let took = began.elapsed();
        assert!(
            took >= FAST.discover - Duration::from_millis(20),
            "{took:?}"
        );
        assert!(took < FAST.discover + Duration::from_secs(2), "{took:?}");
        assert!(!responder.heard.lock().unwrap().is_empty());
    }

    #[test]
    fn a_reply_the_rules_refuse_is_never_probed() {
        let bystander = Device::spawn(Fake::Normal);
        let port = bystander.address.port();
        let responder = Responder::spawn(vec![
            reply("location: http://127.0.0.1/", port),
            reply("Location: http://127.0.0.1/", port),
            reply("LOCATION: https://127.0.0.1/", port),
            reply("LOCATION: http://127.0.0.2/", port),
            reply("LOCATION: http://127.0.0.01/", port),
            reply("LOCATION: http://127.1/", port),
            reply("LOCATION: http://localhost/", port),
            reply("LOCATION: http://", port),
            b"\xff\xfe\x00 not a reply at all".to_vec(),
            Vec::new(),
        ]);
        let shared = Shared::default();
        let tap = search(&shared, &responder, FAST);
        assert_closed(&tap.to_end(), END_NOT_FOUND);
        assert!(bystander.commands().is_empty());
    }

    #[test]
    fn a_stop_during_the_search_ends_it_at_once() {
        let responder = Responder::spawn(Vec::new());
        let shared = Shared::default();
        let long = Timing {
            discover: Duration::from_secs(30),
            ..FAST
        };
        let tap = search(&shared, &responder, long);
        tap.until(|f| is_state(f, STATE_SEARCHING));
        let asked = Instant::now();
        shared.stop(Some(1));
        assert_eq!(tap.to_end(), [end_frame(END_STOPPED)]);
        assert!(asked.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn discovery_ends_at_its_deadline_however_many_candidates_stay_silent() {
        let decoys: Vec<Device> = (0..8).map(|_| Device::spawn(Fake::Mute)).collect();
        let responder = Responder::spawn(decoys.iter().map(reply_for).collect());
        let timing = Timing {
            ack: Duration::from_millis(200),
            discover: Duration::from_millis(500),
            ..FAST
        };
        let shared = Shared::default();
        let began = Instant::now();
        let tap = search(&shared, &responder, timing);
        assert_eq!(
            tap.to_end(),
            [
                state_frame(STATE_SEARCHING, 0.0, -1.0),
                end_frame(END_NOT_FOUND)
            ]
        );
        // Eight candidates at 200 ms each would take 1.6 s.
        let took = began.elapsed();
        assert!(
            took < timing.discover + Duration::from_millis(500),
            "{took:?}"
        );
        // The ones the deadline overtook were never asked.
        let probed = decoys.iter().filter(|d| d.heard("d") > 0).count();
        assert!((1..8).contains(&probed), "{probed} probed");
    }

    #[test]
    fn a_probe_waits_no_longer_than_the_search_has_left() {
        let decoy = Device::spawn(Fake::Mute);
        let responder = Responder::spawn(vec![reply_for(&decoy)]);
        // Eight seconds for an ack, in a search of a third of a second.
        let timing = Timing {
            ack: Duration::from_secs(8),
            discover: Duration::from_millis(300),
            ..FAST
        };
        let shared = Shared::default();
        let began = Instant::now();
        let tap = search(&shared, &responder, timing);
        assert_closed(&tap.to_end(), END_NOT_FOUND);
        let took = began.elapsed();
        assert!(took < Duration::from_secs(3), "{took:?}");
        assert_eq!(decoy.commands(), ["d"]);
    }

    #[test]
    fn a_discovery_reply_must_name_the_private_address_it_came_from() {
        let from = |ip: &str| SocketAddr::new(ip.parse().unwrap(), 49_152);
        let headset = b"HTTP/1.1 200 OK\r\nLOCATION: http://192.168.4.1:80/x.xml\r\n\r\n";
        assert_eq!(location_host(headset), Some("192.168.4.1"));
        let ip = Ipv4Addr::new(192, 168, 4, 1);
        assert_eq!(discovery_candidate(headset, from("192.168.4.1")), Some(ip));
        // The port is the headset's, whatever the reply's URL says.
        assert_eq!(
            headset_address(headset, from("192.168.4.1")),
            Some(SocketAddr::new(IpAddr::V4(ip), DEVICE_PORT))
        );
        // A reply may not point the app at a third machine.
        assert_eq!(discovery_candidate(headset, from("192.168.4.2")), None);
        assert_eq!(discovery_candidate(headset, from("10.0.0.7")), None);
        // Nor off the private network, even at itself.
        for public in ["8.8.8.8", "127.0.0.1", "100.64.0.1", "224.0.0.251"] {
            let reply = format!("LOCATION: http://{public}/");
            assert_eq!(discovery_candidate(reply.as_bytes(), from(public)), None);
        }
        // The header is matched as BrainFlow matches it, and the address is
        // a strict dotted quad.
        for (reply, host) in [
            ("LOCATION: http://10.1.2.3", Some("10.1.2.3")),
            ("LOCATION: http://10.1.2.3/", Some("10.1.2.3")),
            ("xLOCATION: http://10.1.2.3:1/", Some("10.1.2.3")),
            ("LOCATION: http://", Some("")),
            ("LOCATION: http://galea.local/", Some("")),
            ("LOCATION: http://192.168.100.100.", None),
            ("LOCATION: http://1921681001001921/", None),
            ("location: http://10.1.2.3/", None),
            ("Location: http://10.1.2.3/", None),
            ("LOCATION:http://10.1.2.3/", None),
            ("LOCATION: https://10.1.2.3/", None),
            ("LOCATION: HTTP://10.1.2.3/", None),
            ("", None),
        ] {
            assert_eq!(location_host(reply.as_bytes()), host, "{reply:?}");
        }
        for unparsed in [
            "LOCATION: http://",
            "LOCATION: http://10.1.2/",
            "LOCATION: http://10.01.2.3/",
            "LOCATION: http://10.1.2.3.4/",
        ] {
            assert_eq!(
                discovery_candidate(unparsed.as_bytes(), from("10.1.2.3")),
                None
            );
        }
        // Only the first kilobyte of a reply is looked at.
        let mut padded = vec![b' '; SSDP_REPLY_BYTES];
        padded.extend_from_slice(headset);
        assert_eq!(location_host(&padded), None);
        let mut cut = vec![b' '; SSDP_REPLY_BYTES - 26];
        cut.extend_from_slice(b"LOCATION: http://192.168.4.1/");
        assert_eq!(location_host(&cut), Some("192.168.4"));
        assert_eq!(discovery_candidate(&cut, from("192.168.4.1")), None);
    }

    #[test]
    fn the_search_is_spelled_as_brainflow_spells_it() {
        let group = SocketAddr::new(IpAddr::V4(SSDP_GROUP), SSDP_PORT);
        assert_eq!(
            search_request(group),
            "M-SEARCH * HTTP/1.1\r\nHost: 239.255.255.250:1900\r\nMAN: ssdp:discover\r\n\
             ST: urn:schemas-upnp-org:device:Basic:1\r\nMX: 3\r\n\r\n\r\n"
        );
        assert_eq!(SEARCH_TARGETS[0], SSDP_GROUP);
        assert_eq!(SEARCH_TARGETS.len(), if cfg!(windows) { 2 } else { 1 });
        // Every socket a search opens is this machine's own.
        for socket in search_sockets() {
            let local = socket.local_addr().unwrap();
            let IpAddr::V4(ip) = local.ip() else {
                panic!("an IPv6 search socket");
            };
            assert!(ip.is_unspecified() || is_private(ip), "{ip}");
        }
    }

    // ---- the boundary, read off the source ----------------------------------------------------

    #[test]
    fn only_raw_frames_cross_and_only_to_the_main_webview() {
        // Windows checks the file out with CRLF.
        let source = include_str!("galea.rs").replace("\r\n", "\n");
        let (code, tests) = source
            .split_once(concat!("#[cfg(test)]\n", "mod tests {"))
            .expect("the test module");
        assert!(tests.contains("fn only_raw_frames_cross"));
        let count = |needle: &str| code.matches(needle).count();
        // ONE place sends on the channel, and it sends the Raw variant.
        assert_eq!(
            count(concat!(".send(", "InvokeResponseBody::Raw(bytes))")),
            1
        );
        assert_eq!(count(concat!("InvokeResponseBody", "::")), 1);
        assert_eq!(count(concat!("on_event", ".send(")), 1);
        // Every command refuses any other webview before it does anything.
        assert_eq!(count(concat!("#[tauri", "::command]")), 3);
        let refusal = concat!(
            ") -> Result<(), String> {\n",
            "    if webview.label() != MAIN_WEBVIEW {\n",
            "        return Err(FORBIDDEN.to_string());\n",
            "    }\n"
        );
        assert_eq!(count(refusal), 3);
        // Two places open a socket: the one behind `parse_device_ip` (or a
        // discovery reply that passed it), and the search's own.
        assert_eq!(count(concat!("UdpSocket", "::bind(")), 2);
        assert_eq!(count(concat!(".connect", "(")), 1);
        assert_eq!(count(concat!(".send_to", "(")), 1);
        // Nothing a device sent is made into owned text.
        assert_eq!(count(concat!("String::from_utf8", "_lossy")), 0);
        assert_eq!(count(concat!("from_utf8", "(")), 1);
        // No clock but the monotonic one, and no file.
        assert_eq!(count(concat!("System", "Time")), 0);
        assert_eq!(count(concat!("std::", "fs")), 0);
    }
}
