//! The desktop app updates itself (utils/appUpdate.ts is the page's side: the
//! update row at the top of the FastShaders popover, Layout/UpdateRow.tsx).
//! Tauri's updater, called from Rust only: the webview gets no updater
//! permission (capabilities/default.json stays core:default), every command
//! refuses any webview but `main`, and the page names nothing — where to ask
//! and whose signature counts are tauri.conf.json's (`plugins.updater`), so no
//! page can send the app to another server's "update".
//!
//! The newest GitHub release carries `latest.json` (release.yml's publish job
//! writes it from the release's own signatures with
//! scripts/update-manifest.mjs, before the release is published): the newest
//! version, each system's package and that package's signature. A package is
//! taken only when the key in tauri.conf.json signed it, for the version it is
//! announced as (`requireSignedVersion`: an older signed package under a newer
//! number is refused).
//!
//! Three steps, each the page's own press or its consequence, so the page can
//! flush its autosave between the download and the restart (on Windows the
//! install ends the app at once):
//!
//! - `update_check` asks GitHub. Nothing is asked before a press: the app
//!   makes no request by itself.
//! - `update_download` fetches the package into memory and checks its
//!   signature; `update_progress` says how far it is.
//! - `update_install` puts it in place and starts the app again. macOS: the
//!   updater exchanges the bundle where it stands, so nothing is installed by
//!   hand and nothing was downloaded by a browser: the new copy carries no
//!   quarantine mark and macOS does not ask to allow it again. The restart
//!   goes through the app's own exit (main.rs `RunEvent::Exit`: the Galea
//!   headset and the AI engine stop). Windows: the release's own installer
//!   runs in its passive mode and starts the app again, and the updater ends
//!   this process with `std::process::exit`, which skips `RunEvent::Exit` —
//!   so the headset and the engine are stopped in its `on_before_exit` hook.
//!
//! A copy that cannot exchange itself says why with the version that is out
//! (`by_hand`, a code the page puts in words): macOS running the app from a
//! translocated place (opened from the disk image or from Downloads), the
//! Windows portable copy (no installer put it there), a development build.

use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Manager, State, Webview};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The one webview that may update the app (llm.rs's rule).
const MAIN_WEBVIEW: &str = "main";
const FORBIDDEN: &str = "E_FORBIDDEN";

/// The check waits this long for GitHub; the download has `DOWNLOAD_WAIT` in all.
const CHECK_WAIT: Duration = Duration::from_secs(20);
const DOWNLOAD_WAIT: Duration = Duration::from_secs(30 * 60);

#[derive(Default)]
pub struct UpdateState {
    /// what the last check found
    found: Mutex<Option<Update>>,
    /// the version downloaded and its package, signature checked
    package: Mutex<Option<(String, Vec<u8>)>>,
    got: AtomicU64,
    of: AtomicU64,
    busy: AtomicBool,
}

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What a check found (appUpdate.ts `cleanFound`).
#[derive(Serialize, Debug)]
pub struct Found {
    version: String,
    current: String,
    /// why this copy cannot exchange itself, when it cannot: the page says it
    /// and offers no Update
    by_hand: Option<&'static str>,
}

#[derive(Serialize)]
pub struct Progress {
    got: u64,
    /// 0 while the server has not said the package's size
    of: u64,
}

/// The `by_hand` codes (appUpdate.ts `BY_HAND_CODES` words each one).
const TRANSLOCATED: &str = "translocated";
const NOT_INSTALLED: &str = "not-installed";
const PORTABLE: &str = "portable";
const NO_SYSTEM: &str = "no-system";

/// Why the copy at `exe` cannot exchange itself, or None when it can.
/// `installed`: Windows' installer left its uninstaller beside the executable.
pub fn by_hand(os: &str, exe: &Path, installed: bool) -> Option<&'static str> {
    let path = exe.to_string_lossy();
    match os {
        "macos" if path.contains("/AppTranslocation/") => Some(TRANSLOCATED),
        "macos" if !path.contains(".app/Contents/MacOS/") => Some(NOT_INSTALLED),
        "macos" => None,
        "windows" if !installed => Some(PORTABLE),
        "windows" => None,
        _ => Some(NO_SYSTEM),
    }
}

fn this_copy() -> Option<&'static str> {
    let Ok(exe) = std::env::current_exe() else {
        return Some(NOT_INSTALLED);
    };
    let installed = exe
        .parent()
        .is_some_and(|dir| dir.join("uninstall.exe").is_file());
    by_hand(std::env::consts::OS, &exe, installed)
}

fn words(err: tauri_plugin_updater::Error) -> String {
    format!("E_UPDATE {err}")
}

/// Ask GitHub whether a newer version is out. None: this is the newest.
#[tauri::command]
pub async fn update_check(
    webview: Webview,
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<Option<Found>, String> {
    if webview.label() != MAIN_WEBVIEW {
        return Err(FORBIDDEN.into());
    }
    let exiting = app.clone();
    let updater = app
        .updater_builder()
        .timeout(CHECK_WAIT)
        // Windows only (the updater never calls it elsewhere): the installer is
        // about to start and `std::process::exit` follows, past main.rs's exit.
        .on_before_exit(move || {
            exiting.state::<crate::galea::GaleaState>().shutdown();
            exiting.state::<crate::engine::EngineState>().shutdown();
        })
        .build()
        .map_err(words)?;
    let found = updater.check().await.map_err(words)?;
    let said = found.as_ref().map(|u| Found {
        version: u.version.clone(),
        current: u.current_version.clone(),
        by_hand: this_copy(),
    });
    *held(&state.found) = found.map(|mut u| {
        u.timeout = Some(DOWNLOAD_WAIT); // the check's wait is too short for a package
        u
    });
    Ok(said)
}

/// Fetch the package of what the last check found, and check its signature.
/// One at a time.
#[tauri::command]
pub async fn update_download(
    webview: Webview,
    state: State<'_, UpdateState>,
) -> Result<(), String> {
    if webview.label() != MAIN_WEBVIEW {
        return Err(FORBIDDEN.into());
    }
    let update = held(&state.found)
        .clone()
        .ok_or("E_NONE check for an update first")?;
    if this_copy().is_some() {
        return Err("E_BY_HAND this copy does not update itself".into());
    }
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("E_BUSY the update is on its way already".into());
    }
    state.got.store(0, Ordering::Relaxed);
    state.of.store(0, Ordering::Relaxed);
    let (got, of) = (&state.got, &state.of);
    let fetched = update
        .download(
            |n, total| {
                got.fetch_add(n as u64, Ordering::Relaxed);
                of.store(total.unwrap_or(0), Ordering::Relaxed);
            },
            || {},
        )
        .await;
    state.busy.store(false, Ordering::SeqCst);
    *held(&state.package) = Some((update.version.clone(), fetched.map_err(words)?));
    Ok(())
}

/// How far the download is.
#[tauri::command]
pub fn update_progress(
    webview: Webview,
    state: State<'_, UpdateState>,
) -> Result<Progress, String> {
    if webview.label() != MAIN_WEBVIEW {
        return Err(FORBIDDEN.into());
    }
    Ok(Progress {
        got: state.got.load(Ordering::Relaxed),
        of: state.of.load(Ordering::Relaxed),
    })
}

/// Put the downloaded package in place and start the app again. Answers only
/// when it failed: the app as it was still stands then (the updater exchanges
/// the bundle in one step, or puts the old one back).
#[tauri::command]
pub async fn update_install(
    webview: Webview,
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<(), String> {
    if webview.label() != MAIN_WEBVIEW {
        return Err(FORBIDDEN.into());
    }
    let update = held(&state.found)
        .clone()
        .ok_or("E_NONE check for an update first")?;
    let (version, bytes) = held(&state.package)
        .take()
        .ok_or("E_NONE nothing was downloaded")?;
    if version != update.version {
        return Err("E_NONE another version was found since the download".into());
    }
    update.install(&bytes).map_err(words)?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_installed_copy_updates_itself() {
        assert_eq!(
            by_hand(
                "macos",
                Path::new("/Applications/FastShaders.app/Contents/MacOS/fastshaders"),
                false
            ),
            None
        );
        assert_eq!(
            by_hand(
                "macos",
                Path::new("/Users/a/Applications/Fast Shaders.app/Contents/MacOS/fastshaders"),
                false
            ),
            None
        );
        assert_eq!(
            by_hand(
                "windows",
                Path::new(r"C:\Users\a\AppData\Local\FastShaders\fastshaders.exe"),
                true
            ),
            None
        );
    }

    #[test]
    fn a_copy_that_cannot_be_exchanged_says_why() {
        let moved = "/private/var/folders/xx/T/AppTranslocation/0A1B/d/FastShaders.app/Contents/MacOS/fastshaders";
        assert_eq!(
            by_hand("macos", Path::new(moved), false),
            Some(TRANSLOCATED)
        );
        assert_eq!(
            by_hand(
                "macos",
                Path::new("/Users/a/FastShaders/src-tauri/target/debug/fastshaders"),
                false
            ),
            Some(NOT_INSTALLED)
        );
        assert_eq!(
            by_hand("windows", Path::new(r"D:\tools\FastShaders.exe"), false),
            Some(PORTABLE)
        );
        assert_eq!(
            by_hand("linux", Path::new("/usr/bin/fastshaders"), true),
            Some(NO_SYSTEM)
        );
    }
}
