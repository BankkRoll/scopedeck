use serde::{Deserialize, Serialize};

use super::client::ApiClient;
use super::error::ApiError;
use super::jsonapi::{Document, Resource};
use super::rate_limit::Bucket;

/// The signed-in hacker's standing. Percentiles are percentile ranks: 95 means better than 95%
/// of hackers.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Profile {
    pub username: Option<String>,
    pub name: Option<String>,
    pub reputation: Option<i64>,
    pub signal: Option<f64>,
    pub signal_percentile: Option<f64>,
    pub impact: Option<f64>,
    pub impact_percentile: Option<f64>,
    pub rank: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct ProfileAttributes {
    username: Option<String>,
    name: Option<String>,
    reputation: Option<i64>,
    signal: Option<f64>,
    signal_percentile: Option<f64>,
    impact: Option<f64>,
    impact_percentile: Option<f64>,
    rank: Option<i64>,
}

impl From<ProfileAttributes> for Profile {
    fn from(a: ProfileAttributes) -> Self {
        Self {
            username: a.username,
            name: a.name,
            reputation: a.reputation,
            signal: a.signal,
            signal_percentile: a.signal_percentile,
            impact: a.impact,
            impact_percentile: a.impact_percentile,
            rank: a.rank,
        }
    }
}

pub(crate) async fn profile(client: &ApiClient) -> Result<Profile, ApiError> {
    let document: Document<Resource<ProfileAttributes>> =
        client.get(client.endpoint(&["me"]), &Vec::new(), Bucket::Read).await?;
    Ok(document.data.attributes.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::client::testing::{assert_maps_error_statuses, client_for};
    use serde_json::{Value, json};
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    async fn respond(body: Value) -> Result<Profile, ApiError> {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/v1/hackers/me"))
            .respond_with(ResponseTemplate::new(200).set_body_json(body))
            .mount(&server)
            .await;
        profile(&client_for(&server)).await
    }

    // Shape captured from the live endpoint, values replaced.
    fn live_shaped_body() -> Value {
        json!({ "data": { "id": "7", "type": "user", "attributes": {
            "username": "researcher", "name": "Ada", "disabled": false,
            "created_at": "2020-01-01T00:00:00.000Z",
            "profile_picture": { "62x62": "https://example.test/a.png", "260x260": "https://example.test/b.png" },
            "signal": 7, "impact": 18.333_333_333_333_332, "reputation": 251,
            "bio": "", "website": "", "location": "", "hackerone_triager": false, "user_type": "hacker",
            "rank": 7084, "signal_percentile": 95, "impact_percentile": 85
        } } })
    }

    #[tokio::test]
    async fn reads_the_live_profile_shape() {
        let profile = respond(live_shaped_body()).await.unwrap();
        assert_eq!(
            profile,
            Profile {
                username: Some("researcher".into()),
                name: Some("Ada".into()),
                reputation: Some(251),
                signal: Some(7.0),
                signal_percentile: Some(95.0),
                impact: Some(18.333_333_333_333_332),
                impact_percentile: Some(85.0),
                rank: Some(7084),
            }
        );
        let value = serde_json::to_value(&profile).unwrap();
        assert_eq!(value["signalPercentile"], json!(95.0));
        assert_eq!(value["impactPercentile"], json!(85.0));
    }

    #[tokio::test]
    async fn reads_null_standing_for_new_accounts() {
        let profile = respond(json!({ "data": { "id": "8", "type": "user", "attributes": {
            "username": "newcomer", "signal": null, "impact": null, "reputation": 0, "rank": null,
            "signal_percentile": null, "impact_percentile": null
        } } }))
        .await
        .unwrap();
        assert_eq!(profile.username.as_deref(), Some("newcomer"));
        assert_eq!((profile.signal, profile.rank, profile.signal_percentile), (None, None, None));
        assert_eq!(profile.reputation, Some(0));
    }

    #[tokio::test]
    async fn maps_error_statuses() {
        assert_maps_error_statuses("GET", "/v1/hackers/me", |c| async move { profile(&c).await }).await;
    }
}
