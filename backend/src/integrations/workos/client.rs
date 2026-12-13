use std::time::Duration;

use async_trait::async_trait;
use reqwest::{Client, StatusCode, Url};
use secrecy::{ExposeSecret, SecretString};
use serde::{Deserialize, Serialize};

use crate::{
    config::WorkosSettings,
    core::auth::{
        WorkosAuthenticator, WorkosIdentity,
        workos::{sign_oauth_state, verify_oauth_state},
    },
    error::AppError,
};

const MAX_BODY_BYTES: usize = 64 * 1024;

pub struct WorkosHttpClient {
    http: Client,
    api_base: String,
    client_id: String,
    api_key: SecretString,
    redirect_uri: String,
    cookie_secret: SecretString,
}

impl WorkosHttpClient {
    pub fn new(settings: WorkosSettings) -> Result<Self, AppError> {
        let http = Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("blog-backend")
            .build()
            .map_err(AppError::internal)?;
        Ok(Self {
            http,
            api_base: settings.api_base,
            client_id: settings.client_id,
            api_key: settings.api_key,
            redirect_uri: settings.redirect_uri,
            cookie_secret: settings.cookie_secret,
        })
    }

    /// Test and local overrides. `api_base` is the origin only, without a path.
    pub fn with_api_base(
        settings: WorkosSettings,
        api_base: impl Into<String>,
    ) -> Result<Self, AppError> {
        let mut client = Self::new(settings)?;
        let api_base = api_base.into().trim_end_matches('/').to_owned();
        if api_base.is_empty() {
            return Err(AppError::internal("WorkOS API base URL is empty"));
        }
        client.api_base = api_base;
        Ok(client)
    }
}

#[async_trait]
impl WorkosAuthenticator for WorkosHttpClient {
    fn authorization_url(&self, provider: &str) -> Result<String, AppError> {
        let state = sign_oauth_state(
            self.cookie_secret.expose_secret().as_bytes(),
            chrono::Utc::now().timestamp(),
        )?;
        let mut url = Url::parse(&format!("{}/user_management/authorize", self.api_base))
            .map_err(AppError::internal)?;
        url.query_pairs_mut()
            .append_pair("client_id", &self.client_id)
            .append_pair("redirect_uri", &self.redirect_uri)
            .append_pair("response_type", "code")
            .append_pair("provider", provider)
            .append_pair("state", &state);
        Ok(url.to_string())
    }

    fn verify_state(&self, state: &str) -> Result<(), AppError> {
        verify_oauth_state(
            self.cookie_secret.expose_secret().as_bytes(),
            state,
            chrono::Utc::now().timestamp(),
        )
    }

    async fn exchange_code(
        &self,
        code: &str,
        user_agent: Option<&str>,
    ) -> Result<WorkosIdentity, AppError> {
        let url = format!("{}/user_management/authenticate", self.api_base);
        let body = AuthenticateRequest {
            client_id: &self.client_id,
            client_secret: self.api_key.expose_secret(),
            grant_type: "authorization_code",
            code,
            user_agent,
        };
        let response = self
            .http
            .post(&url)
            .json(&body)
            .send()
            .await
            .map_err(AppError::external)?;
        if let Some(host) = response.url().host_str()
            && let Ok(expected) = Url::parse(&self.api_base)
            && expected.host_str() != Some(host)
        {
            return Err(AppError::external(
                "WorkOS response came from an unexpected host",
            ));
        }
        let status = response.status();
        let bytes = response.bytes().await.map_err(AppError::external)?;
        if bytes.len() > MAX_BODY_BYTES {
            return Err(AppError::external(
                "WorkOS response exceeded the size limit",
            ));
        }
        if status == StatusCode::OK {
            return parse_authenticate_body(&bytes);
        }
        let failure: WorkosFailure = serde_json::from_slice(&bytes).unwrap_or_default();
        if failure.code.as_deref() == Some("email_verification_required") {
            return Err(AppError::InvalidInput("Email is not verified".to_owned()));
        }
        let code = failure.code.unwrap_or_else(|| status.to_string());
        Err(AppError::external(format!(
            "WorkOS authentication failed ({code})"
        )))
    }
}

fn parse_authenticate_body(bytes: &[u8]) -> Result<WorkosIdentity, AppError> {
    let response: AuthenticateResponse =
        serde_json::from_slice(bytes).map_err(AppError::external)?;
    let user = response.user;
    if user.id.trim().is_empty() || user.email.trim().is_empty() {
        return Err(AppError::external("WorkOS user is missing an id or email"));
    }
    Ok(WorkosIdentity {
        user_id: user.id,
        email: user.email,
        email_verified: user.email_verified,
        first_name: user.first_name,
        last_name: user.last_name,
    })
}

#[derive(Serialize)]
struct AuthenticateRequest<'a> {
    client_id: &'a str,
    client_secret: &'a str,
    grant_type: &'a str,
    code: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    user_agent: Option<&'a str>,
}

#[derive(Deserialize)]
struct AuthenticateResponse {
    user: WorkosUserBody,
}

#[derive(Deserialize)]
struct WorkosUserBody {
    id: String,
    email: String,
    #[serde(default)]
    email_verified: bool,
    first_name: Option<String>,
    last_name: Option<String>,
}

#[derive(Default, Deserialize)]
struct WorkosFailure {
    code: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::{WorkosHttpClient, parse_authenticate_body};
    use crate::{
        config::WorkosSettings,
        core::auth::{WorkosAuthenticator, workos::verify_oauth_state},
        error::AppError,
    };
    use axum::{Json, Router, http::StatusCode, routing::post};
    use secrecy::SecretString;
    use serde_json::{Value, json};
    use std::time::Duration;

    fn settings() -> WorkosSettings {
        WorkosSettings {
            client_id: "client_test".to_owned(),
            api_key: SecretString::from("sk_test_secret"),
            redirect_uri: "http://localhost:3000/login/callback".to_owned(),
            cookie_secret: SecretString::from("test-cookie-secret-value"),
            api_base: "https://api.workos.com".to_owned(),
        }
    }

    #[test]
    fn missing_email_verified_is_treated_as_unverified() {
        let identity = parse_authenticate_body(
            br#"{"user":{"id":"user_01","email":"ada@example.com","first_name":"Ada","last_name":null}}"#,
        )
        .expect("profile");
        assert!(!identity.email_verified);
        assert_eq!(identity.user_id, "user_01");
        assert_eq!(identity.email, "ada@example.com");
    }

    #[test]
    fn authorization_url_targets_authkit_on_the_configured_host() {
        let client = WorkosHttpClient::new(settings()).expect("client");
        let url = client.authorization_url("GoogleOAuth").expect("url");
        assert!(url.starts_with("https://api.workos.com/user_management/authorize?"));
        assert!(url.contains("provider=GoogleOAuth"));
        assert!(url.contains("client_id=client_test"));
        assert!(url.contains("redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Flogin%2Fcallback"));
        let state = url
            .split("state=")
            .nth(1)
            .and_then(|value| value.split('&').next())
            .expect("state");
        let state = urlencoding_lossy(state);
        assert!(
            verify_oauth_state(
                b"test-cookie-secret-value",
                &state,
                chrono::Utc::now().timestamp()
            )
            .is_ok()
        );
    }

    fn urlencoding_lossy(value: &str) -> String {
        let mut output = String::new();
        let bytes = value.as_bytes();
        let mut index = 0;
        while index < bytes.len() {
            if bytes[index] == b'%' && index + 2 < bytes.len() {
                let hex = &value[index + 1..index + 3];
                if let Ok(byte) = u8::from_str_radix(hex, 16) {
                    output.push(byte as char);
                    index += 3;
                    continue;
                }
            }
            output.push(bytes[index] as char);
            index += 1;
        }
        output
    }

    #[tokio::test]
    async fn exchange_code_reads_the_mock_workos_server() {
        let app = Router::new().route("/user_management/authenticate", post(authenticate));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let address = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        tokio::time::sleep(Duration::from_millis(50)).await;
        let client = WorkosHttpClient::with_api_base(settings(), format!("http://{address}"))
            .expect("client");
        let verified = client
            .exchange_code("verified-code", Some("blog-test"))
            .await
            .expect("verified");
        assert!(verified.email_verified);
        assert_eq!(verified.email, "ada@example.com");
        assert_eq!(verified.user_id, "user_01verified");
        let unverified = client.exchange_code("unverified-code", None).await;
        assert!(matches!(
            unverified,
            Err(AppError::InvalidInput(message)) if message == "Email is not verified"
        ));
    }

    async fn authenticate(Json(body): Json<Value>) -> (StatusCode, Json<Value>) {
        assert_eq!(body["client_id"], "client_test");
        assert_eq!(body["client_secret"], "sk_test_secret");
        assert_eq!(body["grant_type"], "authorization_code");
        if body["code"] == "unverified-code" {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({
                    "code": "email_verification_required",
                    "message": "Email ownership must be verified before authentication."
                })),
            );
        }
        (
            StatusCode::OK,
            Json(json!({
                "user": {
                    "id": "user_01verified",
                    "email": "ada@example.com",
                    "email_verified": true,
                    "first_name": "Ada",
                    "last_name": "Lovelace"
                }
            })),
        )
    }
}
