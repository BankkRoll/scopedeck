use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::{NotificationExt, PermissionState};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;
use url::Url;

use crate::error::{CommandError, CommandResult};
use crate::files;

const ALLOWED_HOSTS: &[&str] = &["hackerone.com", "docs.hackerone.com", "api.hackerone.com"];

const VIDEO_EXTENSIONS: &[&str] = &["mp4", "webm"];
const MAX_VIDEO_BYTES: usize = 300 * 1024 * 1024;
const MAX_VIDEO_STEM_CHARS: usize = 80;
const DEFAULT_VIDEO_STEM: &str = "scopedeck-wrapped";
const EXTENSION_HEADER: &str = "x-file-extension";
const NAME_HEADER: &str = "x-file-name";

// SECURITY: only HTTPS links to HackerOne's own hosts leave the app; anything else a page
// (or a malicious markdown link in a report) asks to open is refused.
pub(crate) fn allowed_external_url(raw: &str) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    let host = url.host_str()?;
    let allowed = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && ALLOWED_HOSTS.contains(&host);
    allowed.then_some(url)
}

#[tauri::command]
pub(crate) fn open_external(app: AppHandle, url: String) -> CommandResult<()> {
    let url = allowed_external_url(&url)
        .ok_or_else(|| CommandError::invalid("only https://hackerone.com links can be opened"))?;
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|error| CommandError::file(format!("could not open the browser: {error}")))
}

#[tauri::command]
pub(crate) async fn save_text_file(
    app: AppHandle,
    default_name: String,
    extension: String,
    contents: String,
) -> CommandResult<bool> {
    if !matches!(extension.as_str(), "csv" | "json" | "txt" | "md") {
        return Err(CommandError::invalid("unsupported export format"));
    }
    files::save_file(&app, &default_name, &extension, contents.as_bytes()).await
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct VideoExport {
    pub extension: &'static str,
    pub file_name: String,
}

pub(crate) fn video_export(extension: Option<&str>, name: Option<&str>, size: usize) -> CommandResult<VideoExport> {
    let extension = extension
        .and_then(|requested| VIDEO_EXTENSIONS.iter().copied().find(|allowed| *allowed == requested))
        .ok_or_else(|| CommandError::invalid("videos can only be saved as mp4 or webm"))?;
    if size == 0 {
        return Err(CommandError::invalid("the video is empty"));
    }
    if size > MAX_VIDEO_BYTES {
        return Err(CommandError::invalid("the video is larger than 300 MB"));
    }
    let stem: String = name
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
        .take(MAX_VIDEO_STEM_CHARS)
        .collect();
    let stem = if stem.is_empty() { DEFAULT_VIDEO_STEM } else { &stem };
    Ok(VideoExport { extension, file_name: format!("{stem}.{extension}") })
}

// The recording arrives as a raw IPC body so a few hundred megabytes never pass through JSON;
// the format and suggested name ride along as headers.
#[tauri::command]
pub(crate) async fn save_video_file(app: AppHandle, request: Request<'_>) -> CommandResult<bool> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(CommandError::invalid("the video must be sent as raw bytes"));
    };
    let header = |name: &str| request.headers().get(name).and_then(|value| value.to_str().ok());
    let export = video_export(header(EXTENSION_HEADER), header(NAME_HEADER), bytes.len())?;
    files::save_file(&app, &export.file_name, export.extension, bytes).await
}

#[tauri::command]
pub(crate) fn window_set_fullscreen(app: AppHandle, fullscreen: bool) -> CommandResult<()> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| CommandError::NotFound { message: "the main window is not open".to_owned() })?;
    window
        .set_fullscreen(fullscreen)
        .map_err(|error| CommandError::file(format!("could not change full screen mode: {error}")))
}

#[tauri::command]
pub(crate) fn notifications_enable(app: AppHandle) -> CommandResult<bool> {
    let notifications = app.notification();
    let state = match notifications.permission_state() {
        Ok(PermissionState::Granted) => PermissionState::Granted,
        _ => notifications
            .request_permission()
            .map_err(|error| CommandError::file(format!("notifications are unavailable: {error}")))?,
    };
    Ok(state == PermissionState::Granted)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateInfo {
    pub version: String,
    pub notes: Option<String>,
}

fn update_error(error: impl std::fmt::Display) -> CommandError {
    CommandError::Update { message: error.to_string() }
}

#[tauri::command]
pub(crate) async fn update_check(app: AppHandle) -> CommandResult<Option<UpdateInfo>> {
    let update = app.updater().map_err(update_error)?.check().await.map_err(update_error)?;
    Ok(update.map(|update| UpdateInfo { version: update.version, notes: update.body }))
}

#[tauri::command]
pub(crate) async fn update_install(app: AppHandle) -> CommandResult<()> {
    let Some(update) = app.updater().map_err(update_error)?.check().await.map_err(update_error)? else {
        return Err(update_error("no update is available"));
    };
    update.download_and_install(|_, _| {}, || {}).await.map_err(update_error)?;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_https_hackerone_links_are_allowed() {
        assert!(allowed_external_url("https://hackerone.com/reports/1337").is_some());
        assert!(allowed_external_url("https://hackerone.com/settings/api_token/edit").is_some());
        assert!(allowed_external_url("http://hackerone.com/").is_none());
        assert!(allowed_external_url("https://hackerone.com.evil.example/").is_none());
        assert!(allowed_external_url("https://evil.example/?https://hackerone.com").is_none());
        assert!(allowed_external_url("https://user@hackerone.com/").is_none());
        assert!(allowed_external_url("file:///etc/passwd").is_none());
        assert!(allowed_external_url("javascript:alert(1)").is_none());
    }

    fn rejected(result: CommandResult<VideoExport>) -> bool {
        matches!(result, Err(CommandError::Invalid { .. }))
    }

    #[test]
    fn video_exports_allow_only_mp4_and_webm() {
        let mp4 = video_export(Some("mp4"), Some("wrapped-2026"), 10).unwrap();
        assert_eq!(mp4, VideoExport { extension: "mp4", file_name: "wrapped-2026.mp4".to_owned() });
        assert_eq!(video_export(Some("webm"), None, 10).unwrap().file_name, "scopedeck-wrapped.webm");
        for extension in [Some("exe"), Some("MP4"), Some("mp4 "), Some("mp4.exe"), Some(""), None] {
            assert!(rejected(video_export(extension, None, 10)), "{extension:?} was accepted");
        }
    }

    #[test]
    fn video_exports_reject_empty_and_oversized_bodies() {
        assert!(rejected(video_export(Some("mp4"), None, 0)));
        assert!(rejected(video_export(Some("mp4"), None, MAX_VIDEO_BYTES + 1)));
        assert!(video_export(Some("mp4"), None, MAX_VIDEO_BYTES).is_ok());
    }

    #[test]
    fn video_export_names_are_sanitized() {
        let name = |raw: &str| video_export(Some("webm"), Some(raw), 1).unwrap().file_name;
        assert_eq!(name("../../etc/passwd"), "etcpasswd.webm");
        assert_eq!(name("C:\\Users\\me\\clip"), "CUsersmeclip.webm");
        assert_eq!(name("my wrapped_2026!"), "mywrapped_2026.webm");
        assert_eq!(name("résumé"), "rsum.webm");
        assert_eq!(name("..."), "scopedeck-wrapped.webm");
        assert_eq!(name(""), "scopedeck-wrapped.webm");
        assert_eq!(name(&"a".repeat(200)), format!("{}.webm", "a".repeat(80)));
    }
}
