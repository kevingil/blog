use std::{
    collections::HashMap,
    error::Error,
    sync::{Arc, Mutex, MutexGuard},
};

use async_trait::async_trait;
use axum::{
    Router,
    body::Body,
    http::{Method, Request, StatusCode, header::CONTENT_TYPE},
};
use blog_backend::{
    api::auth::{AuthState, routes},
    core::auth::{
        Account, AccountId, AccountRepository, AuthService, WorkosAuthenticator, WorkosIdentity,
        workos::{sign_oauth_state, verify_oauth_state},
    },
    error::AppError,
};
use chrono::Utc;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &str = "test-secret-key-for-unit-tests-only";
const COOKIE_SECRET: &[u8] = b"test-cookie-secret-value";
type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

#[derive(Default)]
struct RepositoryState {
    accounts: Vec<Account>,
    links: HashMap<AccountId, String>,
    public_authors: Vec<AccountId>,
}

struct MockAccounts {
    state: Mutex<RepositoryState>,
}

impl MockAccounts {
    fn with_accounts(accounts: Vec<Account>) -> Self {
        Self {
            state: Mutex::new(RepositoryState {
                accounts,
                ..RepositoryState::default()
            }),
        }
    }

    fn state(&self) -> MutexGuard<'_, RepositoryState> {
        match self.state.lock() {
            Ok(state) => state,
            Err(poisoned) => poisoned.into_inner(),
        }
    }

    fn workos_user_id(&self, id: AccountId) -> Option<String> {
        self.state().links.get(&id).cloned()
    }
}

#[async_trait]
impl AccountRepository for MockAccounts {
    async fn find_by_id(&self, id: AccountId) -> Result<Option<Account>, AppError> {
        Ok(self
            .state()
            .accounts
            .iter()
            .find(|account| account.id == id)
            .cloned())
    }

    async fn find_by_email(&self, email: &str) -> Result<Option<Account>, AppError> {
        Ok(self
            .state()
            .accounts
            .iter()
            .find(|account| account.email == email)
            .cloned())
    }

    async fn find_by_email_ci(&self, email: &str) -> Result<Option<Account>, AppError> {
        let email = email.to_lowercase();
        Ok(self
            .state()
            .accounts
            .iter()
            .find(|account| account.email.to_lowercase() == email)
            .cloned())
    }

    async fn find_by_workos_user_id(
        &self,
        workos_user_id: &str,
    ) -> Result<Option<Account>, AppError> {
        let state = self.state();
        let Some(id) = state
            .links
            .iter()
            .find(|(_, linked)| linked.as_str() == workos_user_id)
            .map(|(id, _)| *id)
        else {
            return Ok(None);
        };
        Ok(state
            .accounts
            .iter()
            .find(|account| account.id == id)
            .cloned())
    }

    async fn create(&self, account: &Account) -> Result<(), AppError> {
        self.state().accounts.push(account.clone());
        Ok(())
    }

    async fn update_identity(
        &self,
        id: AccountId,
        name: &str,
        email: &str,
    ) -> Result<bool, AppError> {
        let mut state = self.state();
        let Some(account) = state.accounts.iter_mut().find(|account| account.id == id) else {
            return Ok(false);
        };
        account.name = name.to_owned();
        account.email = email.to_owned();
        Ok(true)
    }

    async fn workos_user_id(&self, id: AccountId) -> Result<Option<String>, AppError> {
        Ok(self.state().links.get(&id).cloned())
    }

    async fn update_password_if_current(
        &self,
        id: AccountId,
        expected_password_hash: &str,
        new_password_hash: &str,
    ) -> Result<bool, AppError> {
        let mut state = self.state();
        let Some(account) = state
            .accounts
            .iter_mut()
            .find(|account| account.id == id && account.password_hash == expected_password_hash)
        else {
            return Ok(false);
        };
        account.password_hash = new_password_hash.to_owned();
        Ok(true)
    }

    async fn delete_if_password_hash(
        &self,
        _id: AccountId,
        _expected_password_hash: &str,
    ) -> Result<bool, AppError> {
        Ok(false)
    }

    async fn count(&self) -> Result<i64, AppError> {
        Ok(i64::try_from(self.state().accounts.len()).unwrap_or(i64::MAX))
    }

    async fn assign_public_author(&self, id: AccountId) -> Result<(), AppError> {
        self.state().public_authors.push(id);
        Ok(())
    }

    async fn link_workos_user(
        &self,
        id: AccountId,
        workos_user_id: &str,
    ) -> Result<bool, AppError> {
        let mut state = self.state();
        if !state.accounts.iter().any(|account| account.id == id) {
            return Ok(false);
        }
        if let Some(owner) = state
            .links
            .iter()
            .find(|(_, linked)| linked.as_str() == workos_user_id)
            .map(|(owner, _)| *owner)
            && owner != id
        {
            return Err(AppError::Conflict(
                "account is linked to another WorkOS user".to_owned(),
            ));
        }
        if let Some(existing) = state.links.get(&id)
            && existing != workos_user_id
        {
            return Ok(false);
        }
        state.links.insert(id, workos_user_id.to_owned());
        Ok(true)
    }
}

struct MockWorkos {
    by_code: HashMap<String, WorkosIdentity>,
}

impl MockWorkos {
    fn new(by_code: HashMap<String, WorkosIdentity>) -> Self {
        Self { by_code }
    }
}

#[async_trait]
impl WorkosAuthenticator for MockWorkos {
    fn authorization_url(&self, provider: &str) -> Result<String, AppError> {
        let state = sign_oauth_state(COOKIE_SECRET, Utc::now().timestamp())?;
        Ok(format!(
            "https://api.workos.com/user_management/authorize?provider={provider}&state={state}"
        ))
    }

    fn verify_state(&self, state: &str) -> Result<(), AppError> {
        verify_oauth_state(COOKIE_SECRET, state, Utc::now().timestamp())
    }

    async fn exchange_code(
        &self,
        code: &str,
        _user_agent: Option<&str>,
    ) -> Result<WorkosIdentity, AppError> {
        self.by_code
            .get(code)
            .cloned()
            .ok_or_else(|| AppError::external("unknown authorization code"))
    }
}

fn identity(user_id: &str, email: &str, email_verified: bool) -> WorkosIdentity {
    WorkosIdentity {
        user_id: user_id.to_owned(),
        email: email.to_owned(),
        email_verified,
        first_name: Some("Ada".to_owned()),
        last_name: Some("Lovelace".to_owned()),
    }
}

async fn account(email: &str, password: &str) -> TestResult<Account> {
    let service = AuthService::new(Arc::new(MockAccounts::with_accounts(Vec::new())), SECRET)?;
    Ok(Account {
        id: AccountId(Uuid::new_v4()),
        name: "Ada Lovelace".to_owned(),
        email: email.to_owned(),
        password_hash: service.hash_password(password).await?,
        role: "admin".to_owned(),
        created_at: None,
        updated_at: None,
        bio: None,
        profile_image: None,
        email_public: None,
        social_links: None,
        meta_description: None,
        organization_id: None,
    })
}

fn app(
    repository: Arc<MockAccounts>,
    workos: Option<Arc<MockWorkos>>,
) -> TestResult<(Arc<AuthService>, Router)> {
    let service = Arc::new(AuthService::new(repository, SECRET)?);
    let mut state = AuthState::new(service.clone());
    if let Some(workos) = workos {
        state = state.with_workos(workos);
    }
    let router = routes::router::<AuthState>().with_state(state).into();
    Ok((service, router))
}

fn fresh_state() -> TestResult<String> {
    Ok(sign_oauth_state(COOKIE_SECRET, Utc::now().timestamp())?)
}

async fn callback(router: Router, code: &str, state: &str) -> TestResult<(StatusCode, Value)> {
    let request = Request::builder()
        .method(Method::POST)
        .uri("/auth/workos/callback")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({ "code": code, "state": state }).to_string(),
        ))?;
    let response = router.oneshot(request).await?;
    let status = response.status();
    let bytes = response.into_body().collect().await?.to_bytes();
    Ok((status, serde_json::from_slice(&bytes)?))
}

#[tokio::test]
async fn new_verified_oauth_login_creates_an_account_and_a_bearer_session() -> TestResult {
    let repository = Arc::new(MockAccounts::with_accounts(Vec::new()));
    let workos = Arc::new(MockWorkos::new(HashMap::from([(
        "new-code".to_owned(),
        identity("user_01NEW", "New.User@Example.com", true),
    )])));
    let (service, router) = app(repository.clone(), Some(workos))?;
    let (status, body) = callback(router, "new-code", &fresh_state()?).await?;
    assert_eq!(status, StatusCode::OK, "{body}");
    let token = body["data"]["token"].as_str().ok_or("missing token")?;
    let account = service.authenticate(token).await?;
    assert_eq!(account.email, "new.user@example.com");
    assert_eq!(account.name, "Ada Lovelace");
    assert_eq!(account.role, "admin");
    assert_eq!(
        repository.workos_user_id(account.id).as_deref(),
        Some("user_01NEW")
    );
    assert_eq!(body["data"]["user"]["id"], account.id.0.to_string());
    assert!(account.password_hash.starts_with("!workos:"));
    assert_eq!(repository.state().public_authors, vec![account.id]);
    Ok(())
}

#[tokio::test]
async fn verified_email_links_the_existing_account_and_clears_its_password() -> TestResult {
    let existing = account("ada@example.com", "correct-password").await?;
    let existing_hash = existing.password_hash.clone();
    let existing_id = existing.id;
    let repository = Arc::new(MockAccounts::with_accounts(vec![existing]));
    let workos = Arc::new(MockWorkos::new(HashMap::from([(
        "link-code".to_owned(),
        identity("user_01LINK", "Ada@Example.com", true),
    )])));
    let (service, router) = app(repository.clone(), Some(workos))?;
    let before_link = service.issue_token(&repository.state().accounts[0].clone())?;
    let (status, body) = callback(router, "link-code", &fresh_state()?).await?;
    assert_eq!(status, StatusCode::OK, "{body}");
    let token = body["data"]["token"].as_str().ok_or("missing token")?;
    let signed_in = service.authenticate(token).await?;
    assert_eq!(signed_in.id, existing_id);
    assert_eq!(signed_in.email, "ada@example.com");
    assert_ne!(signed_in.password_hash, existing_hash);
    assert!(signed_in.password_hash.starts_with("!workos:"));
    assert!(matches!(
        service.authenticate(&before_link).await,
        Err(AppError::Unauthorized)
    ));
    assert_eq!(
        repository.workos_user_id(existing_id).as_deref(),
        Some("user_01LINK")
    );
    let password_login = service
        .authenticate_credentials(blog_backend::core::auth::LoginInput {
            email: "ada@example.com".to_owned(),
            password: "correct-password".to_owned(),
        })
        .await;
    assert!(matches!(password_login, Err(AppError::Unauthorized)));
    assert_eq!(repository.state().accounts.len(), 1);
    Ok(())
}

#[tokio::test]
async fn account_linked_before_its_password_was_cleared_cannot_use_the_password() -> TestResult {
    let existing = account("ada@example.com", "correct-password").await?;
    let existing_id = existing.id;
    let repository = Arc::new(MockAccounts::with_accounts(vec![existing]));
    repository
        .state()
        .links
        .insert(existing_id, "user_01ADA".to_owned());
    let (service, _) = app(repository.clone(), None)?;
    let password_login = service
        .authenticate_credentials(blog_backend::core::auth::LoginInput {
            email: "ada@example.com".to_owned(),
            password: "correct-password".to_owned(),
        })
        .await;
    assert!(matches!(password_login, Err(AppError::Unauthorized)));
    Ok(())
}

#[tokio::test]
async fn next_workos_sign_in_clears_the_password_of_an_already_linked_account() -> TestResult {
    let existing = account("ada@example.com", "correct-password").await?;
    let existing_id = existing.id;
    let repository = Arc::new(MockAccounts::with_accounts(vec![existing]));
    repository
        .state()
        .links
        .insert(existing_id, "user_01ADA".to_owned());
    let workos = Arc::new(MockWorkos::new(HashMap::from([(
        "again".to_owned(),
        identity("user_01ADA", "ada@example.com", true),
    )])));
    let (_, router) = app(repository.clone(), Some(workos))?;
    let (status, body) = callback(router, "again", &fresh_state()?).await?;
    assert_eq!(status, StatusCode::OK, "{body}");
    let stored = repository.state().accounts[0].clone();
    assert!(stored.password_hash.starts_with("!workos:"));
    Ok(())
}

#[tokio::test]
async fn unverified_email_does_not_link_or_create_an_account() -> TestResult {
    let existing = account("ada@example.com", "correct-password").await?;
    let existing_id = existing.id;
    let existing_hash = existing.password_hash.clone();
    let repository = Arc::new(MockAccounts::with_accounts(vec![existing]));
    let workos = Arc::new(MockWorkos::new(HashMap::from([
        (
            "unverified-existing".to_owned(),
            identity("user_01ATTACK", "ada@example.com", false),
        ),
        (
            "unverified-new".to_owned(),
            identity("user_01OTHER", "nobody@example.com", false),
        ),
    ])));
    let (service, router) = app(repository.clone(), Some(workos.clone()))?;
    let (status, body) = callback(router, "unverified-existing", &fresh_state()?).await?;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["code"], "INVALID_INPUT");
    assert_eq!(body["error"], "Email is not verified");
    assert!(repository.workos_user_id(existing_id).is_none());
    let still_there = service
        .authenticate_credentials(blog_backend::core::auth::LoginInput {
            email: "ada@example.com".to_owned(),
            password: "correct-password".to_owned(),
        })
        .await?;
    assert_eq!(still_there.password_hash, existing_hash);

    let (_, router) = app(repository.clone(), Some(workos))?;
    let (status, body) = callback(router, "unverified-new", &fresh_state()?).await?;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["error"], "Email is not verified");
    assert_eq!(repository.state().accounts.len(), 1);
    assert!(repository.state().links.is_empty());
    Ok(())
}

#[tokio::test]
async fn tampered_state_is_rejected_before_the_code_is_exchanged() -> TestResult {
    let repository = Arc::new(MockAccounts::with_accounts(Vec::new()));
    let workos = Arc::new(MockWorkos::new(HashMap::from([(
        "new-code".to_owned(),
        identity("user_01NEW", "new@example.com", true),
    )])));
    let (_, router) = app(repository.clone(), Some(workos))?;
    let (status, body) = callback(
        router,
        "new-code",
        "v1.1.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.00",
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    assert!(repository.state().accounts.is_empty());
    Ok(())
}

#[tokio::test]
async fn authorize_url_uses_google_when_asked_and_503_when_unset() -> TestResult {
    let repository = Arc::new(MockAccounts::with_accounts(Vec::new()));
    let workos = Arc::new(MockWorkos::new(HashMap::new()));
    let (_, router) = app(repository.clone(), Some(workos))?;
    let request = Request::builder()
        .method(Method::GET)
        .uri("/auth/workos/authorize?provider=Google")
        .body(Body::empty())?;
    let response = router.oneshot(request).await?;
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = response.into_body().collect().await?.to_bytes();
    let body: Value = serde_json::from_slice(&bytes)?;
    let url = body["data"]["authorizationUrl"]
        .as_str()
        .ok_or("missing authorization url")?;
    assert!(url.contains("provider=GoogleOAuth"));
    assert!(url.starts_with("https://api.workos.com/user_management/authorize?"));

    let (_, router) = app(repository, None)?;
    let request = Request::builder()
        .method(Method::GET)
        .uri("/auth/workos/authorize")
        .body(Body::empty())?;
    let response = router.oneshot(request).await?;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    Ok(())
}

#[tokio::test]
async fn linked_account_takes_the_new_verified_workos_email_on_sign_in() -> TestResult {
    let existing = account("ada@example.com", "correct-password").await?;
    let existing_id = existing.id;
    let repository = Arc::new(MockAccounts::with_accounts(vec![existing]));
    repository
        .state()
        .links
        .insert(existing_id, "user_01ADA".to_owned());
    let workos = Arc::new(MockWorkos::new(HashMap::from([
        (
            "moved".to_owned(),
            identity("user_01ADA", "Ada@New.example", true),
        ),
        (
            "unverified".to_owned(),
            identity("user_01ADA", "other@new.example", false),
        ),
    ])));
    let (_, router) = app(repository.clone(), Some(workos))?;

    let (status, body) = callback(router.clone(), "moved", &fresh_state()?).await?;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["user"]["email"], "ada@new.example");

    let (status, body) = callback(router, "unverified", &fresh_state()?).await?;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["user"]["email"], "ada@new.example");
    Ok(())
}

#[tokio::test]
async fn linked_account_keeps_its_email_when_another_account_has_the_new_one() -> TestResult {
    let ada = account("ada@example.com", "correct-password").await?;
    let ada_id = ada.id;
    let other = account("taken@example.com", "correct-password").await?;
    let repository = Arc::new(MockAccounts::with_accounts(vec![ada, other]));
    repository
        .state()
        .links
        .insert(ada_id, "user_01ADA".to_owned());
    let workos = Arc::new(MockWorkos::new(HashMap::from([(
        "taken".to_owned(),
        identity("user_01ADA", "taken@example.com", true),
    )])));
    let (_, router) = app(repository, Some(workos))?;
    let (status, body) = callback(router, "taken", &fresh_state()?).await?;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["user"]["email"], "ada@example.com");
    Ok(())
}

#[tokio::test]
async fn linked_account_cannot_change_its_email_in_the_app() -> TestResult {
    let existing = account("ada@example.com", "correct-password").await?;
    let existing_id = existing.id;
    let repository = Arc::new(MockAccounts::with_accounts(vec![existing.clone()]));
    repository
        .state()
        .links
        .insert(existing_id, "user_01ADA".to_owned());
    let (service, router) = app(repository.clone(), None)?;
    let token = service.issue_token(&existing)?;

    let request = Request::builder()
        .method(Method::GET)
        .uri("/auth/account")
        .header("authorization", format!("Bearer {token}"))
        .body(Body::empty())?;
    let response = router.clone().oneshot(request).await?;
    assert_eq!(response.status(), StatusCode::OK);
    let body: Value = serde_json::from_slice(&response.into_body().collect().await?.to_bytes())?;
    assert_eq!(body["data"]["workosLinked"], true);
    assert_eq!(body["data"]["email"], "ada@example.com");

    let request = Request::builder()
        .method(Method::PUT)
        .uri("/auth/account")
        .header("authorization", format!("Bearer {token}"))
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({
                "name": "Ada Lovelace",
                "email": "elsewhere@example.com",
                "currentPassword": "correct-password"
            })
            .to_string(),
        ))?;
    let response = router.oneshot(request).await?;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let stored = repository
        .state()
        .accounts
        .first()
        .cloned()
        .ok_or("account missing")?;
    assert_eq!(stored.email, "ada@example.com");
    Ok(())
}
