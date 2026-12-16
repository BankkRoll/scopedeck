//! Per-program resources the program page loads on demand: the bounty table, program updates,
//! policy versions and custom report fields. None of these are part of the regular program sync;
//! each is fetched only when its tab is opened, and only the first page of a paginated list.

use serde::{Deserialize, Deserializer, Serialize};

use super::client::{self, ApiClient};
use super::error::ApiError;
use super::jsonapi::{Document, Many, One, Resource};
use super::rate_limit::Bucket;

const PAGE_SIZE: &str = "100";

// -----------------------------------------------------------------------------
// Bounty table
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BountyTable {
    pub id: String,
    pub description: Option<String>,
    pub low_label: Option<String>,
    pub medium_label: Option<String>,
    pub high_label: Option<String>,
    pub critical_label: Option<String>,
    pub reward_groups: bool,
    pub updated_at: Option<String>,
    pub rows: Vec<BountyTableRow>,
}

/// One asset's rewards. A `None` amount means no reward at that severity; with `use_range` the
/// reward runs from the `_minimum` value (or nothing, when absent) up to the amount.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BountyTableRow {
    pub id: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub default: bool,
    pub use_range: bool,
    pub low: Option<f64>,
    pub medium: Option<f64>,
    pub high: Option<f64>,
    pub critical: Option<f64>,
    pub low_minimum: Option<f64>,
    pub medium_minimum: Option<f64>,
    pub high_minimum: Option<f64>,
    pub critical_minimum: Option<f64>,
    pub structured_scope_id: Option<String>,
    pub asset_identifier: Option<String>,
    pub asset_type: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct BountyTableAttributes {
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    low_label: Option<String>,
    #[serde(default)]
    medium_label: Option<String>,
    #[serde(default)]
    high_label: Option<String>,
    #[serde(default)]
    critical_label: Option<String>,
    #[serde(default, deserialize_with = "null_as_false")]
    reward_groups: bool,
    #[serde(default)]
    updated_at: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct BountyTableRelationships {
    #[serde(default)]
    bounty_table_rows: Many<Resource<RowAttributes, RowRelationships>>,
}

#[derive(Debug, Deserialize)]
struct RowAttributes {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default, deserialize_with = "null_as_false")]
    default: bool,
    #[serde(default, deserialize_with = "null_as_false")]
    use_range: bool,
    #[serde(default)]
    low: Option<f64>,
    #[serde(default)]
    medium: Option<f64>,
    #[serde(default)]
    high: Option<f64>,
    #[serde(default)]
    critical: Option<f64>,
    #[serde(default)]
    low_minimum: Option<f64>,
    #[serde(default)]
    medium_minimum: Option<f64>,
    #[serde(default)]
    high_minimum: Option<f64>,
    #[serde(default)]
    critical_minimum: Option<f64>,
    #[serde(default)]
    updated_at: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct RowRelationships {
    structured_scope: Option<One<Resource<RowScopeAttributes>>>,
}

#[derive(Debug, Default, Deserialize)]
struct RowScopeAttributes {
    #[serde(default)]
    asset_identifier: Option<String>,
    #[serde(default)]
    asset_type: Option<String>,
}

fn null_as_false<'de, D: Deserializer<'de>>(deserializer: D) -> Result<bool, D::Error> {
    Ok(Option::<bool>::deserialize(deserializer)?.unwrap_or(false))
}

impl From<Resource<RowAttributes, RowRelationships>> for BountyTableRow {
    fn from(resource: Resource<RowAttributes, RowRelationships>) -> Self {
        let a = resource.attributes;
        let scope = One::into_inner(resource.relationships.structured_scope);
        Self {
            id: resource.id,
            name: a.name,
            description: a.description,
            default: a.default,
            use_range: a.use_range,
            low: a.low,
            medium: a.medium,
            high: a.high,
            critical: a.critical,
            low_minimum: a.low_minimum,
            medium_minimum: a.medium_minimum,
            high_minimum: a.high_minimum,
            critical_minimum: a.critical_minimum,
            structured_scope_id: scope.as_ref().map(|scope| scope.id.clone()),
            asset_identifier: scope.as_ref().and_then(|scope| scope.attributes.asset_identifier.clone()),
            asset_type: scope.and_then(|scope| scope.attributes.asset_type),
            updated_at: a.updated_at,
        }
    }
}

/// The program's bounty table, or `None` when the program has none. Programs without a table
/// answer 404 or an empty `data`, and both mean the same thing to the user.
pub(crate) async fn bounty_table(client: &ApiClient, handle: &str) -> Result<Option<BountyTable>, ApiError> {
    let url = client.endpoint(&["programs", handle, "bounty_table"]);
    let path = url.path().to_owned();
    let body: serde_json::Value = match client.get(url, &Vec::new(), Bucket::Read).await {
        Ok(body) => body,
        Err(ApiError::NotFound { .. }) => return Ok(None),
        Err(error) => return Err(error),
    };
    let data = match body {
        serde_json::Value::Object(mut object) => object.remove("data").unwrap_or_default(),
        _ => serde_json::Value::Null,
    };
    let empty = match &data {
        serde_json::Value::Null => true,
        serde_json::Value::Array(items) => items.is_empty(),
        serde_json::Value::Object(fields) => fields.is_empty(),
        _ => false,
    };
    if empty {
        return Ok(None);
    }
    let resource: Resource<BountyTableAttributes, BountyTableRelationships> = client::decode_value(&path, data)?;
    let a = resource.attributes;
    Ok(Some(BountyTable {
        id: resource.id,
        description: a.description.filter(|text| !text.trim().is_empty()),
        low_label: a.low_label,
        medium_label: a.medium_label,
        high_label: a.high_label,
        critical_label: a.critical_label,
        reward_groups: a.reward_groups,
        updated_at: a.updated_at,
        rows: resource.relationships.bounty_table_rows.data.into_iter().map(BountyTableRow::from).collect(),
    }))
}

// -----------------------------------------------------------------------------
// Program updates
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProgramUpdate {
    pub id: String,
    pub title: Option<String>,
    pub message: Option<String>,
    pub created_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct UpdateAttributes {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
}

/// RFC 3339 timestamps from the API share one offset (UTC), so comparing them as strings
/// orders them correctly; missing timestamps sort last.
fn newest_first<T>(items: &mut [T], created_at: impl Fn(&T) -> Option<&str>) {
    items.sort_by(|a, b| created_at(b).cmp(&created_at(a)));
}

/// The first page of program updates, newest first. Older updates are rarely useful, so
/// pagination is deliberately not followed.
pub(crate) async fn updates(client: &ApiClient, handle: &str) -> Result<Vec<ProgramUpdate>, ApiError> {
    let document: Document<Vec<Resource<UpdateAttributes>>> =
        client.get(client.endpoint(&["programs", handle, "updates"]), &Vec::new(), Bucket::Read).await?;
    let mut updates: Vec<ProgramUpdate> = document
        .data
        .into_iter()
        .map(|resource| ProgramUpdate {
            id: resource.id,
            title: resource.attributes.title,
            message: resource.attributes.message,
            created_at: resource.attributes.created_at,
        })
        .collect();
    newest_first(&mut updates, |update| update.created_at.as_deref());
    Ok(updates)
}

// -----------------------------------------------------------------------------
// Policy versions
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PolicyScopeExclusion {
    pub category: Option<String>,
    pub details: Option<String>,
}

/// A platform or exemplary standard the program opted out of, with its reason when given.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StandardExclusion {
    pub standard: String,
    pub justification: Option<String>,
}

// The reference documents platform exclusions as `{ platform_standard, justification }` objects
// and exemplary exclusions as bare strings; either form is accepted for both lists.
impl<'de> Deserialize<'de> for StandardExclusion {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Wire {
            Name(String),
            Object {
                #[serde(alias = "platform_standard", alias = "exemplary_standard")]
                standard: String,
                #[serde(default)]
                justification: Option<String>,
            },
        }
        Ok(match Wire::deserialize(deserializer)? {
            Wire::Name(standard) => Self { standard, justification: None },
            Wire::Object { standard, justification } => Self { standard, justification },
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PolicyVersion {
    pub id: String,
    pub created_at: Option<String>,
    pub policy: Option<String>,
    pub introduction: Option<String>,
    pub disclosure_declaration: Option<String>,
    pub has_open_scope: Option<bool>,
    pub pays_within_one_month: Option<bool>,
    pub protected_by_gold_standard_safe_harbor: Option<bool>,
    pub protected_by_ai_safe_harbor: Option<bool>,
    pub scope_exclusions: Vec<PolicyScopeExclusion>,
    pub platform_standards_exclusions: Vec<StandardExclusion>,
    pub exemplary_standards_exclusions: Vec<StandardExclusion>,
}

#[derive(Debug, Deserialize)]
struct PolicyVersionAttributes {
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    policy: Option<String>,
    #[serde(default)]
    introduction: Option<String>,
    #[serde(default)]
    disclosure_declaration: Option<String>,
    #[serde(default)]
    has_open_scope: Option<bool>,
    #[serde(default)]
    pays_within_one_month: Option<bool>,
    #[serde(default)]
    protected_by_gold_standard_safe_harbor: Option<bool>,
    #[serde(default)]
    protected_by_ai_safe_harbor: Option<bool>,
    #[serde(default, deserialize_with = "super::jsonapi::null_as_empty")]
    scope_exclusions: Vec<PolicyScopeExclusion>,
    #[serde(default, deserialize_with = "super::jsonapi::null_as_empty")]
    platform_standards_exclusions: Vec<StandardExclusion>,
    #[serde(default, deserialize_with = "super::jsonapi::null_as_empty")]
    exemplary_standards_exclusions: Vec<StandardExclusion>,
}

/// The most recent policy versions (up to 100), newest first. Programs accumulate long
/// histories and only recent changes matter when reading the policy, so later pages are skipped.
pub(crate) async fn policy_versions(client: &ApiClient, handle: &str) -> Result<Vec<PolicyVersion>, ApiError> {
    let document: Document<Vec<Resource<PolicyVersionAttributes>>> = client
        .get(
            client.endpoint(&["programs", handle, "policy_versions"]),
            &vec![("page[size]", PAGE_SIZE.to_owned())],
            Bucket::Read,
        )
        .await?;
    let mut versions: Vec<PolicyVersion> = document
        .data
        .into_iter()
        .map(|resource| {
            let a = resource.attributes;
            PolicyVersion {
                id: resource.id,
                created_at: a.created_at,
                policy: a.policy,
                introduction: a.introduction,
                disclosure_declaration: a.disclosure_declaration,
                has_open_scope: a.has_open_scope,
                pays_within_one_month: a.pays_within_one_month,
                protected_by_gold_standard_safe_harbor: a.protected_by_gold_standard_safe_harbor,
                protected_by_ai_safe_harbor: a.protected_by_ai_safe_harbor,
                scope_exclusions: a.scope_exclusions,
                platform_standards_exclusions: a.platform_standards_exclusions,
                exemplary_standards_exclusions: a.exemplary_standards_exclusions,
            }
        })
        .collect();
    newest_first(&mut versions, |version| version.created_at.as_deref());
    Ok(versions)
}

// -----------------------------------------------------------------------------
// Custom fields
// -----------------------------------------------------------------------------

/// An extra field the program asks for on new reports, passed by `id` in `custom_field_values`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CustomField {
    pub id: String,
    pub label: String,
    pub field_type: Option<String>,
    pub required: bool,
    pub helper_text: Option<String>,
    pub error_message: Option<String>,
    pub items: Vec<String>,
    pub checkbox_text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CustomFieldAttributes {
    label: String,
    #[serde(default)]
    field_type: Option<String>,
    #[serde(default, deserialize_with = "null_as_false")]
    required: bool,
    #[serde(default)]
    helper_text: Option<String>,
    #[serde(default)]
    error_message: Option<String>,
    #[serde(default, deserialize_with = "super::jsonapi::null_as_empty")]
    items: Vec<String>,
    #[serde(default)]
    checkbox_text: Option<String>,
}

/// The program's custom report fields (first page of 100; programs define a handful at most).
pub(crate) async fn custom_fields(client: &ApiClient, handle: &str) -> Result<Vec<CustomField>, ApiError> {
    let document: Document<Vec<Resource<CustomFieldAttributes>>> = client
        .get(
            client.endpoint(&["programs", handle, "custom_fields"]),
            &vec![("page[size]", PAGE_SIZE.to_owned())],
            Bucket::Read,
        )
        .await?;
    Ok(document
        .data
        .into_iter()
        .map(|resource| {
            let a = resource.attributes;
            CustomField {
                id: resource.id,
                label: a.label,
                field_type: a.field_type,
                required: a.required,
                helper_text: a.helper_text,
                error_message: a.error_message,
                items: a.items,
                checkbox_text: a.checkbox_text,
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::client::testing::{assert_maps_error_statuses, client_for, error_body};
    use serde_json::json;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    async fn serve(route: &str, status: u16, body: serde_json::Value) -> MockServer {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path(route))
            .respond_with(ResponseTemplate::new(status).set_body_json(body))
            .mount(&server)
            .await;
        server
    }

    #[tokio::test]
    async fn reads_a_bounty_table_with_ranges_and_scopes() {
        let server = serve(
            "/v1/hackers/programs/acme/bounty_table",
            200,
            json!({ "data": {
                "id": "77", "type": "bounty-table",
                "attributes": {
                    "description": "Rewards are **per asset**.", "low_label": "Low", "medium_label": "Medium",
                    "high_label": "High", "critical_label": "Critical", "reward_groups": false,
                    "updated_at": "2026-11-01T00:00:00.000Z"
                },
                "relationships": { "bounty_table_rows": { "data": [{
                    "id": "1", "type": "bounty-table-row",
                    "attributes": {
                        "low": 200, "medium": 1000, "high": 5000, "critical": null,
                        "low_minimum": 100, "medium_minimum": null, "high_minimum": 2500, "critical_minimum": null,
                        "use_range": true, "default": false, "name": null, "description": null,
                        "updated_at": "2026-11-01T00:00:00.000Z"
                    },
                    "relationships": { "structured_scope": { "data": {
                        "id": "55", "type": "structured-scope",
                        "attributes": { "asset_identifier": "api.acme.com", "asset_type": "URL" }
                    } } }
                }, {
                    "id": "2", "type": "bounty-table-row",
                    "attributes": { "low": 50, "medium": 150, "high": 600, "critical": 2000,
                        "use_range": false, "default": true, "name": "Everything else" }
                }] } }
            } }),
        )
        .await;
        let table = bounty_table(&client_for(&server), "acme").await.unwrap().unwrap();
        assert_eq!(table.description.as_deref(), Some("Rewards are **per asset**."));
        assert_eq!(table.rows.len(), 2);
        let row = &table.rows[0];
        assert!(row.use_range);
        assert_eq!((row.low_minimum, row.low), (Some(100.0), Some(200.0)));
        assert_eq!(row.critical, None);
        assert_eq!(row.structured_scope_id.as_deref(), Some("55"));
        assert_eq!(row.asset_identifier.as_deref(), Some("api.acme.com"));
        assert!(table.rows[1].default);
        assert_eq!(table.rows[1].structured_scope_id, None);
    }

    #[tokio::test]
    async fn treats_a_missing_or_empty_bounty_table_as_none() {
        let missing = serve("/v1/hackers/programs/vdp/bounty_table", 404, error_body(404, "not found")).await;
        assert_eq!(bounty_table(&client_for(&missing), "vdp").await.unwrap(), None);
        for body in [json!({ "data": null }), json!({ "data": {} }), json!({ "data": [] }), json!({})] {
            let empty = serve("/v1/hackers/programs/vdp/bounty_table", 200, body).await;
            assert_eq!(bounty_table(&client_for(&empty), "vdp").await.unwrap(), None);
        }
    }

    #[tokio::test]
    async fn bounty_table_still_maps_other_error_statuses() {
        for (status, expected) in [
            (401, ApiError::Unauthorized { detail: Some("rejected".into()) }),
            (403, ApiError::Forbidden { detail: Some("rejected".into()) }),
            (502, ApiError::Server { status: 502 }),
        ] {
            let server = serve("/v1/hackers/programs/acme/bounty_table", status, error_body(status, "rejected")).await;
            let error = bounty_table(&client_for(&server), "acme").await.unwrap_err();
            assert_eq!(error, expected, "status {status}");
        }
    }

    #[tokio::test]
    async fn lists_updates_newest_first() {
        let server = serve(
            "/v1/hackers/programs/acme/updates",
            200,
            json!({ "data": [
                { "id": "1", "type": "program-update", "attributes": { "title": "2026-10-01", "message": "Old", "created_at": "2026-10-01T00:00:00.000Z" } },
                { "id": "2", "type": "program-update", "attributes": { "title": "2026-11-03", "message": "New **scope**", "created_at": "2026-11-03T00:00:00.000Z" } }
            ], "links": { "next": "https://api.hackerone.com/v1/hackers/programs/acme/updates?page%5Bnumber%5D=2" } }),
        )
        .await;
        let updates = updates(&client_for(&server), "acme").await.unwrap();
        let ids: Vec<_> = updates.iter().map(|update| update.id.as_str()).collect();
        assert_eq!(ids, ["2", "1"]);
        assert_eq!(updates[0].message.as_deref(), Some("New **scope**"));
    }

    #[tokio::test]
    async fn lists_one_page_of_policy_versions_newest_first() {
        let server = MockServer::start().await;
        Mock::given(path("/v1/hackers/programs/acme/policy_versions"))
            .and(query_param("page[size]", "100"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "data": [
                { "id": "10", "type": "policy-version", "attributes": {
                    "created_at": "2025-01-01T00:00:00.000Z", "policy": "# Old", "introduction": null,
                    "disclosure_declaration": null, "has_open_scope": false, "pays_within_one_month": null,
                    "protected_by_gold_standard_safe_harbor": true, "protected_by_ai_safe_harbor": null,
                    "scope_exclusions": [{ "category": "Clickjacking", "details": "No sensitive actions" }],
                    "platform_standards_exclusions": null, "exemplary_standards_exclusions": []
                } },
                { "id": "11", "type": "policy-version", "attributes": {
                    "created_at": "2026-11-20T00:00:00.000Z", "policy": "# New",
                    "has_open_scope": true, "protected_by_ai_safe_harbor": true, "scope_exclusions": [],
                    "platform_standards_exclusions": [{ "platform_standard": "VULNERABLE_NETWORK_CONNECTION_IN_CLIENT_APPLICATIONS", "justification": "Legacy" }],
                    "exemplary_standards_exclusions": ["FAST_PAYMENTS"]
                } }
            ], "links": { "next": "https://api.hackerone.com/v1/hackers/programs/acme/policy_versions?page%5Bnumber%5D=2" } })))
            .expect(1)
            .mount(&server)
            .await;
        let versions = policy_versions(&client_for(&server), "acme").await.unwrap();
        assert_eq!(versions[0].id, "11");
        assert_eq!(versions[0].protected_by_ai_safe_harbor, Some(true));
        assert_eq!(
            versions[0].platform_standards_exclusions,
            [StandardExclusion {
                standard: "VULNERABLE_NETWORK_CONNECTION_IN_CLIENT_APPLICATIONS".into(),
                justification: Some("Legacy".into()),
            }]
        );
        assert_eq!(versions[0].exemplary_standards_exclusions[0].standard, "FAST_PAYMENTS");
        assert_eq!(versions[1].scope_exclusions[0].category.as_deref(), Some("Clickjacking"));
        assert!(versions[1].platform_standards_exclusions.is_empty());
    }

    #[tokio::test]
    async fn lists_custom_fields() {
        let server = serve(
            "/v1/hackers/programs/acme/custom_fields",
            200,
            json!({ "data": [{ "id": "3", "type": "custom-field", "attributes": {
                "label": "Tested region", "field_type": "List", "required": true,
                "helper_text": "Where did you test?", "error_message": null,
                "items": ["EU", "US"], "checkbox_text": null
            } }] }),
        )
        .await;
        let fields = custom_fields(&client_for(&server), "acme").await.unwrap();
        assert_eq!(fields[0].label, "Tested region");
        assert!(fields[0].required);
        assert_eq!(fields[0].items, ["EU", "US"]);
        let empty = serve("/v1/hackers/programs/vdp/custom_fields", 200, json!({ "data": [] })).await;
        assert!(custom_fields(&client_for(&empty), "vdp").await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn every_program_extra_endpoint_maps_error_statuses() {
        assert_maps_error_statuses(
            "GET",
            "/v1/hackers/programs/acme/updates",
            |c| async move { updates(&c, "acme").await },
        )
        .await;
        assert_maps_error_statuses("GET", "/v1/hackers/programs/acme/policy_versions", |c| async move {
            policy_versions(&c, "acme").await
        })
        .await;
        assert_maps_error_statuses("GET", "/v1/hackers/programs/acme/custom_fields", |c| async move {
            custom_fields(&c, "acme").await
        })
        .await;
    }
}
