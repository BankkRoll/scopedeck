use tauri::State;

use crate::api::me::Profile;
use crate::cache::Cached;
use crate::error::CommandResult;
use crate::state::AppState;
use crate::sync;

#[tauri::command]
pub(crate) fn profile_cached(state: State<'_, AppState>) -> CommandResult<Cached<Option<Profile>>> {
    sync::cached_profile(&state.cache)
}

#[tauri::command]
pub(crate) async fn profile_sync(state: State<'_, AppState>) -> CommandResult<Cached<Option<Profile>>> {
    let client = state.client().await?;
    sync::profile(&client, &state.cache).await
}
