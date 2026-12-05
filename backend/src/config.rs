use std::{net::IpAddr, str::FromStr};

use secrecy::SecretString;
use thiserror::Error;

use crate::constants::{DEFAULT_CORS_ORIGINS, DEFAULT_HOST, DEFAULT_PORT};

#[derive(Clone)]
pub struct Config {
    pub host: IpAddr,
    pub port: u16,
    pub database_url: SecretString,
    pub jwt_secret: SecretString,
    pub cors_origins: Vec<String>,
    pub openai_api_key: SecretString,
    pub openai_base_url: String,
    pub groq_api_key: SecretString,
    pub groq_base_url: String,
    pub exa_api_key: SecretString,
    pub exa_base_url: String,
    pub s3_endpoint: String,
    pub s3_access_key_id: SecretString,
    pub s3_secret_access_key: SecretString,
    pub s3_bucket: String,
    pub s3_url_prefix: String,
    pub public_api_url: String,
    pub public_app_url: String,
    pub workos: Option<WorkosSettings>,
}

/// WorkOS AuthKit. Absent when none of the four settings are provided.
/// `cookie_secret` signs the OAuth `state` value. The browser session is
/// still the existing bearer JWT, signed with `AUTH_SECRET`.
#[derive(Clone)]
pub struct WorkosSettings {
    pub client_id: String,
    pub api_key: SecretString,
    pub redirect_uri: String,
    pub cookie_secret: SecretString,
    pub api_base: String,
}

#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("DATABASE_URL is required")]
    MissingDatabaseUrl,
    #[error("AUTH_SECRET is required")]
    MissingJwtSecret,
    #[error("HOST must be a valid IP address")]
    InvalidHost,
    #[error("PORT must be a valid TCP port")]
    InvalidPort,
    #[error("{0} is required")]
    MissingStorageSetting(&'static str),
    #[error(
        "WORKOS_CLIENT_ID, WORKOS_API_KEY, WORKOS_REDIRECT_URI, and WORKOS_COOKIE_SECRET must all be set together"
    )]
    IncompleteWorkosConfig,
    #[error("WORKOS_REDIRECT_URI must be an absolute http(s) URL")]
    InvalidWorkosRedirectUri,
    #[error("WORKOS_COOKIE_SECRET must be at least 16 characters")]
    ShortWorkosCookieSecret,
    #[error("WORKOS_API_BASE must be an absolute http(s) origin")]
    InvalidWorkosApiBase,
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        let host = std::env::var("HOST").unwrap_or_else(|_| DEFAULT_HOST.to_owned());
        let port = std::env::var("PORT").unwrap_or_else(|_| DEFAULT_PORT.to_string());
        let database_url =
            std::env::var("DATABASE_URL").map_err(|_| ConfigError::MissingDatabaseUrl)?;
        let jwt_secret = std::env::var("AUTH_SECRET").map_err(|_| ConfigError::MissingJwtSecret)?;
        if jwt_secret.is_empty() {
            return Err(ConfigError::MissingJwtSecret);
        }
        let cors_origins = std::env::var("ALLOWED_ORIGINS")
            .unwrap_or_else(|_| DEFAULT_CORS_ORIGINS.to_owned())
            .split(',')
            .map(str::trim)
            .filter(|origin| !origin.is_empty())
            .map(ToOwned::to_owned)
            .collect();
        let s3_endpoint = required_env("S3_ENDPOINT")?;
        let s3_access_key_id = required_env("S3_ACCESS_KEY_ID")?;
        let s3_secret_access_key = required_env("S3_ACCESS_KEY_SECRET")?;
        let s3_bucket = required_env("S3_BUCKET")?;
        let s3_url_prefix = required_env("S3_URL_PREFIX")?;
        let workos = workos_from_env()?;

        Ok(Self {
            host: IpAddr::from_str(&host).map_err(|_| ConfigError::InvalidHost)?,
            port: port.parse().map_err(|_| ConfigError::InvalidPort)?,
            database_url: SecretString::from(database_url),
            jwt_secret: SecretString::from(jwt_secret),
            cors_origins,
            openai_api_key: SecretString::from(std::env::var("OPENAI_API_KEY").unwrap_or_default()),
            openai_base_url: std::env::var("OPENAI_BASE_URL")
                .unwrap_or_else(|_| "https://api.openai.com/v1".to_owned()),
            groq_api_key: SecretString::from(std::env::var("GROQ_API_KEY").unwrap_or_default()),
            groq_base_url: std::env::var("GROQ_BASE_URL")
                .unwrap_or_else(|_| "https://api.groq.com/openai/v1".to_owned()),
            exa_api_key: SecretString::from(std::env::var("EXA_API_KEY").unwrap_or_default()),
            exa_base_url: std::env::var("EXA_BASE_URL")
                .unwrap_or_else(|_| "https://api.exa.ai".to_owned()),
            s3_endpoint,
            s3_access_key_id: SecretString::from(s3_access_key_id),
            s3_secret_access_key: SecretString::from(s3_secret_access_key),
            s3_bucket,
            s3_url_prefix,
            public_api_url: std::env::var("PUBLIC_API_URL")
                .unwrap_or_else(|_| "http://localhost:8080".to_owned()),
            public_app_url: std::env::var("PUBLIC_APP_URL")
                .unwrap_or_else(|_| "http://localhost:3000".to_owned()),
            workos,
        })
    }
}

fn workos_from_env() -> Result<Option<WorkosSettings>, ConfigError> {
    let client_id = nonempty_env("WORKOS_CLIENT_ID");
    let api_key = nonempty_env("WORKOS_API_KEY");
    let redirect_uri = nonempty_env("WORKOS_REDIRECT_URI");
    let cookie_secret = nonempty_env("WORKOS_COOKIE_SECRET");
    let present = [
        client_id.is_some(),
        api_key.is_some(),
        redirect_uri.is_some(),
        cookie_secret.is_some(),
    ]
    .into_iter()
    .filter(|set| *set)
    .count();
    if present == 0 {
        return Ok(None);
    }
    if present != 4 {
        return Err(ConfigError::IncompleteWorkosConfig);
    }
    let client_id = client_id.unwrap_or_default();
    let api_key = api_key.unwrap_or_default();
    let redirect_uri = redirect_uri.unwrap_or_default();
    let cookie_secret = cookie_secret.unwrap_or_default();
    if cookie_secret.chars().count() < 16 {
        return Err(ConfigError::ShortWorkosCookieSecret);
    }
    if !absolute_http_url(&redirect_uri) {
        return Err(ConfigError::InvalidWorkosRedirectUri);
    }
    let api_base =
        nonempty_env("WORKOS_API_BASE").unwrap_or_else(|| "https://api.workos.com".to_owned());
    let api_base = api_base.trim_end_matches('/').to_owned();
    if !absolute_http_origin(&api_base) {
        return Err(ConfigError::InvalidWorkosApiBase);
    }
    Ok(Some(WorkosSettings {
        client_id,
        api_key: SecretString::from(api_key),
        redirect_uri,
        cookie_secret: SecretString::from(cookie_secret),
        api_base,
    }))
}

fn nonempty_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn absolute_http_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}

fn absolute_http_origin(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    absolute_http_url(value) && url.path() == "/" && url.query().is_none()
}

fn required_env(name: &'static str) -> Result<String, ConfigError> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.is_empty())
        .ok_or(ConfigError::MissingStorageSetting(name))
}

pub fn database_url_from_env() -> Result<SecretString, ConfigError> {
    std::env::var("DATABASE_URL")
        .map(SecretString::from)
        .map_err(|_| ConfigError::MissingDatabaseUrl)
}
