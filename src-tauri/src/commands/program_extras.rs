//! Stale-while-revalidate commands for the program page's on-demand resources. Each `*_cached`
//! command reads the local database only; each `*_sync` command makes exactly one API request for one
//! program and stores the result. The webview decides when a sync is due.

use serde::Serialize;
use serde::de::DeserializeOwned;
use std::future::Future;
use tauri::State;

use super::programs::valid_handle;
use crate::api::client::ApiClient;
use crate::api::error::ApiError;
use crate::api::program_extras::{self, BountyTable, CustomField, PolicyVersion, ProgramUpdate};
use crate::cache::program_extras::{self as store, ExtraKind};
use crate::cache::{Cache, Cached, mark_synced, now, synced_at};
use crate::error::CommandResult;
use crate::state::AppState;

fn cached<T: DeserializeOwned + Default>(cache: &Cache, handle: &str, kind: ExtraKind) -> CommandResult<Cached<T>> {
    Ok(cache.with(|conn| {
        Ok(Cached {
            data: store::read(conn, handle, kind)?.unwrap_or_default(),
            synced_at: synced_at(conn, &kind.resource(handle))?,
        })
    })?)
}

async fn sync<T, Fut>(cache: &Cache, handle: &str, kind: ExtraKind, fetch: Fut) -> CommandResult<Cached<T>>
where
    T: Serialize + DeserializeOwned + Default,
    Fut: Future<Output = Result<T, ApiError>>,
{
    let started = now();
    let fetched = fetch.await?;
    cache.with(|conn| {
        store::store(conn, handle, kind, &fetched)?;
        mark_synced(conn, &kind.resource(handle), &started)
    })?;
    cached(cache, handle, kind)
}

pub(crate) async fn sync_bounty_table(
    client: &ApiClient,
    cache: &Cache,
    handle: &str,
) -> CommandResult<Cached<Option<BountyTable>>> {
    sync(cache, handle, ExtraKind::BountyTable, program_extras::bounty_table(client, handle)).await
}

pub(crate) async fn sync_updates(
    client: &ApiClient,
    cache: &Cache,
    handle: &str,
) -> CommandResult<Cached<Vec<ProgramUpdate>>> {
    sync(cache, handle, ExtraKind::Updates, program_extras::updates(client, handle)).await
}

pub(crate) async fn sync_policy_versions(
    client: &ApiClient,
    cache: &Cache,
    handle: &str,
) -> CommandResult<Cached<Vec<PolicyVersion>>> {
    sync(cache, handle, ExtraKind::PolicyVersions, program_extras::policy_versions(client, handle)).await
}

pub(crate) async fn sync_custom_fields(
    client: &ApiClient,
    cache: &Cache,
    handle: &str,
) -> CommandResult<Cached<Vec<CustomField>>> {
    sync(cache, handle, ExtraKind::CustomFields, program_extras::custom_fields(client, handle)).await
}

/// `data` is `null` when the program has no bounty table or it was never fetched; `syncedAt`
/// tells the two apart.
#[tauri::command]
pub(crate) fn program_bounty_table_cached(
    state: State<'_, AppState>,
    handle: String,
) -> CommandResult<Cached<Option<BountyTable>>> {
    cached(&state.cache, valid_handle(&handle)?, ExtraKind::BountyTable)
}

#[tauri::command]
pub(crate) async fn program_bounty_table_sync(
    state: State<'_, AppState>,
    handle: String,
) -> CommandResult<Cached<Option<BountyTable>>> {
    let handle = valid_handle(&handle)?;
    let client = state.client().await?;
    sync_bounty_table(&client, &state.cache, handle).await
}

#[tauri::command]
pub(crate) fn program_updates_cached(
    state: State<'_, AppState>,
    handle: String,
) -> CommandResult<Cached<Vec<ProgramUpdate>>> {
    cached(&state.cache, valid_handle(&handle)?, ExtraKind::Updates)
}

#[tauri::command]
pub(crate) async fn program_updates_sync(
    state: State<'_, AppState>,
    handle: String,
) -> CommandResult<Cached<Vec<ProgramUpdate>>> {
    let handle = valid_handle(&handle)?;
    let client = state.client().await?;
    sync_updates(&client, &state.cache, handle).await
}

#[tauri::command]
pub(crate) fn program_policy_versions_cached(
    state: State<'_, AppState>,
    handle: String,
) -> CommandResult<Cached<Vec<PolicyVersion>>> {
    cached(&state.cache, valid_handle(&handle)?, ExtraKind::PolicyVersions)
}

#[tauri::command]
pub(crate) async fn program_policy_versions_sync(
    state: State<'_, AppState>,
    handle: String,
) -> CommandResult<Cached<Vec<PolicyVersion>>> {
    let handle = valid_handle(&handle)?;
    let client = state.client().await?;
    sync_policy_versions(&client, &state.cache, handle).await
}

#[tauri::command]
pub(crate) fn program_custom_fields_cached(
    state: State<'_, AppState>,
    handle: String,
) -> CommandResult<Cached<Vec<CustomField>>> {
    cached(&state.cache, valid_handle(&handle)?, ExtraKind::CustomFields)
}

#[tauri::command]
pub(crate) async fn program_custom_fields_sync(
    state: State<'_, AppState>,
    handle: String,
) -> CommandResult<Cached<Vec<CustomField>>> {
    let handle = valid_handle(&handle)?;
    let client = state.client().await?;
    sync_custom_fields(&client, &state.cache, handle).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::client::testing::{client_for, error_body};
    use crate::error::CommandError;
    use serde_json::json;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    #[tokio::test]
    async fn sync_stores_results_and_cached_reads_them_back() {
        let server = MockServer::start().await;
        Mock::given(path("/v1/hackers/programs/acme/updates"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "data": [
                { "id": "1", "type": "program-update", "attributes": { "title": "2026-11-03", "message": "m", "created_at": "2026-11-03T00:00:00Z" } }
            ] })))
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(path("/v1/hackers/programs/acme/bounty_table"))
            .respond_with(ResponseTemplate::new(404).set_body_json(error_body(404, "not found")))
            .expect(1)
            .mount(&server)
            .await;
        let cache = Cache::in_memory().unwrap();
        let client = client_for(&server);

        let before: Cached<Vec<ProgramUpdate>> = cached(&cache, "acme", ExtraKind::Updates).unwrap();
        assert!(before.data.is_empty());
        assert!(before.synced_at.is_none());

        let synced = sync_updates(&client, &cache, "acme").await.unwrap();
        assert_eq!(synced.data[0].id, "1");
        assert!(synced.synced_at.is_some());
        let after: Cached<Vec<ProgramUpdate>> = cached(&cache, "acme", ExtraKind::Updates).unwrap();
        assert_eq!(after.data, synced.data);
        let other: Cached<Vec<ProgramUpdate>> = cached(&cache, "globex", ExtraKind::Updates).unwrap();
        assert!(other.data.is_empty());

        let table = sync_bounty_table(&client, &cache, "acme").await.unwrap();
        assert!(table.data.is_none());
        assert!(table.synced_at.is_some(), "a program without a table is still marked as synced");
    }

    #[tokio::test]
    async fn failed_sync_keeps_the_previous_copy() {
        let server = MockServer::start().await;
        Mock::given(path("/v1/hackers/programs/acme/policy_versions"))
            .respond_with(ResponseTemplate::new(403).set_body_json(error_body(403, "no access")))
            .mount(&server)
            .await;
        let cache = Cache::in_memory().unwrap();
        let kept = vec![PolicyVersion {
            id: "9".into(),
            created_at: None,
            policy: Some("# Kept".into()),
            introduction: None,
            disclosure_declaration: None,
            has_open_scope: None,
            pays_within_one_month: None,
            protected_by_gold_standard_safe_harbor: None,
            protected_by_ai_safe_harbor: None,
            scope_exclusions: Vec::new(),
            platform_standards_exclusions: Vec::new(),
            exemplary_standards_exclusions: Vec::new(),
        }];
        cache.with(|conn| store::store(conn, "acme", ExtraKind::PolicyVersions, &kept)).unwrap();
        let error = sync_policy_versions(&client_for(&server), &cache, "acme").await.unwrap_err();
        assert!(matches!(error, CommandError::Api { error: ApiError::Forbidden { .. } }));
        let still: Cached<Vec<PolicyVersion>> = cached(&cache, "acme", ExtraKind::PolicyVersions).unwrap();
        assert_eq!(still.data, kept);
    }
}
