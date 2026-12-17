use tauri::{AppHandle, Manager};

use crate::state::AppState;
use crate::vscode::{self, VscodeOpenRootResult, VscodeStatus};

// Installation checks, process creation and Remote-SSH path resolution can
// stall independently during an update. None may run on the window thread.
#[tauri::command]
pub async fn vscode_status() -> Result<VscodeStatus, String> {
    tauri::async_runtime::spawn_blocking(vscode::status)
        .await
        .map_err(|err| err.to_string())
}

enum Destination {
    Path(String),
    History { uri: String, label: String },
}

async fn open(
    app: AppHandle,
    host_id: String,
    destination: Destination,
) -> Result<VscodeOpenRootResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let host = state.find_host(&host_id)?;
        let (result, label) = match destination {
            Destination::Path(path) => (vscode::open_path_for_host(&host, &path)?, path),
            Destination::History { uri, label } => {
                (vscode::open_history_for_host(&host, &uri)?, label)
            }
        };
        // The frontend requests updated history separately. Don't wait on Code's
        // state database (or scan it twice) to acknowledge the launch.
        if !result.uri.is_empty() {
            state.record_open(&host.id, "vscode", label.trim(), &result.uri, "");
        }
        state.add_log(
            "info",
            format!(
                "[{}] vscode open {} (alias {}, addedToConfig={})",
                host.name,
                label.trim(),
                result.alias,
                result.added_to_config
            ),
            Some(&app),
        );
        Ok(result)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn vscode_open(
    uri: String,
    host_id: String,
    label: String,
    app: AppHandle,
) -> Result<(), String> {
    open(app, host_id, Destination::History { uri, label }).await?;
    Ok(())
}

#[tauri::command]
pub async fn vscode_open_direct(
    host_id: String,
    app: AppHandle,
) -> Result<VscodeOpenRootResult, String> {
    open(app, host_id, Destination::Path(String::new())).await
}

#[tauri::command]
pub async fn vscode_open_path(
    host_id: String,
    path: String,
    app: AppHandle,
) -> Result<VscodeOpenRootResult, String> {
    open(app, host_id, Destination::Path(path)).await
}
