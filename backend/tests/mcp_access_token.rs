use std::{env, error::Error, io, sync::Arc};

use async_trait::async_trait;
use axum::{
    Router,
    body::Body,
    extract::FromRef,
    http::{Method, Request, StatusCode, header::CONTENT_TYPE},
};
use blog_backend::{
    api::{
        article::{
            ArticleGenerationQueue, ArticleState, GenerationRequest, router as article_router,
        },
        auth::{AuthState, router as auth_router},
    },
    core::{
        article::ArticleService,
        auth::{Account, AccountId, AccountRepository, AuthService, mcp_token_hash},
    },
    database::{
        pool::{PgPool, create_pool},
        repository::{
            account::DieselAccountRepository, article::DieselArticleRepository,
            tag::DieselTagRepository,
        },
    },
    schema::mcp_access_token,
};
use chrono::{DateTime, Utc};
use diesel::{Connection, ExpressionMethods, PgConnection, QueryDsl};
use diesel_async::RunQueryDsl;
use diesel_migrations::{EmbeddedMigrations, MigrationHarness, embed_migrations};
use http_body_util::BodyExt;
use secrecy::SecretString;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

const MIGRATIONS: EmbeddedMigrations = embed_migrations!("migrations");
const TEST_SECRET: &str = "mcp-access-token-test-secret";
const PASSWORD: &str = "test-password";
type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

struct RejectingGenerationQueue;

#[async_trait]
impl ArticleGenerationQueue for RejectingGenerationQueue {
    async fn submit(
        &self,
        _request: GenerationRequest,
    ) -> Result<String, blog_backend::error::AppError> {
        Err(blog_backend::error::AppError::external(
            "no underlying error was recorded",
        ))
    }
}

#[derive(Clone)]
struct TestState {
    article: ArticleState,
    auth: AuthState,
}

impl FromRef<TestState> for ArticleState {
    fn from_ref(state: &TestState) -> Self {
        state.article.clone()
    }
}

impl FromRef<TestState> for AuthState {
    fn from_ref(state: &TestState) -> Self {
        state.auth.clone()
    }
}

fn test_pool() -> TestResult<PgPool> {
    let database_url = env::var("TEST_DATABASE_URL").map_err(|_| {
        io::Error::other(
            "TEST_DATABASE_URL is required for the mcp_access_token target; start the Docker test PostgreSQL service and provide its URL",
        )
    })?;
    let mut connection = PgConnection::establish(&database_url)?;
    connection
        .run_pending_migrations(MIGRATIONS)
        .map_err(|error| io::Error::other(format!("mcp token migration failed: {error}")))?;
    Ok(create_pool(&SecretString::from(database_url))?)
}

async fn call(
    router: Router,
    method: Method,
    path: &str,
    body: impl Into<Body>,
    bearer: Option<&str>,
) -> TestResult<(StatusCode, Value)> {
    let mut builder = Request::builder()
        .method(method)
        .uri(path)
        .header(CONTENT_TYPE, "application/json");
    if let Some(bearer) = bearer {
        builder = builder.header("authorization", bearer);
    }
    let response = router.oneshot(builder.body(body.into())?).await?;
    let status = response.status();
    let bytes = response.into_body().collect().await?.to_bytes();
    if bytes.is_empty() {
        return Ok((status, Value::Null));
    }
    Ok((status, serde_json::from_slice(&bytes)?))
}

async fn stored_token(
    pool: &PgPool,
    id: Uuid,
) -> TestResult<(String, String, Option<DateTime<Utc>>, Option<DateTime<Utc>>)> {
    let mut connection = pool.get().await.map_err(io::Error::other)?;
    Ok(mcp_access_token::table
        .filter(mcp_access_token::id.eq(id))
        .select((
            mcp_access_token::token_hash,
            mcp_access_token::token_prefix,
            mcp_access_token::last_used_at,
            mcp_access_token::revoked_at,
        ))
        .first(&mut connection)
        .await?)
}

fn bearer(token: &str) -> String {
    format!("Bearer {token}")
}

#[tokio::test]
async fn personal_mcp_tokens_are_retired_and_token_routes_need_an_admin_session() -> TestResult {
    let pool = test_pool()?;
    let accounts = Arc::new(DieselAccountRepository::new(pool.clone()));
    let articles = Arc::new(DieselArticleRepository::new(pool.clone()));
    let tags = Arc::new(DieselTagRepository::new(pool.clone()));
    let auth_service = Arc::new(AuthService::new(accounts.clone(), TEST_SECRET)?);
    let state = TestState {
        article: ArticleState::new(
            Arc::new(ArticleService::new(articles, accounts.clone(), tags)),
            Arc::new(RejectingGenerationQueue),
        ),
        auth: AuthState::new(auth_service.clone()),
    };
    let router: Router = auth_router::<TestState>()
        .merge(article_router::<TestState>())
        .with_state(state)
        .into();

    let admin_id = AccountId(Uuid::new_v4());
    let admin = Account {
        id: admin_id,
        name: "MCP Token Admin".to_owned(),
        email: format!("mcp-token-{}@example.com", admin_id.0),
        password_hash: auth_service.hash_password(PASSWORD).await?,
        role: "admin".to_owned(),
        created_at: None,
        updated_at: None,
        bio: None,
        profile_image: None,
        email_public: None,
        social_links: None,
        meta_description: None,
        organization_id: None,
    };
    accounts.create(&admin).await?;
    let admin_jwt = bearer(&auth_service.issue_token(&admin)?);

    let member_id = AccountId(Uuid::new_v4());
    let member = Account {
        id: member_id,
        name: "MCP Token Member".to_owned(),
        email: format!("mcp-member-{}@example.com", member_id.0),
        password_hash: auth_service.hash_password(PASSWORD).await?,
        role: "user".to_owned(),
        created_at: None,
        updated_at: None,
        bio: None,
        profile_image: None,
        email_public: None,
        social_links: None,
        meta_description: None,
        organization_id: None,
    };
    accounts.create(&member).await?;
    let member_jwt = bearer(&auth_service.issue_token(&member)?);

    let (status, listed_missing) = call(
        router.clone(),
        Method::GET,
        "/auth/mcp-tokens",
        Body::empty(),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{listed_missing}");

    let (status, revoked_missing) = call(
        router.clone(),
        Method::DELETE,
        &format!("/auth/mcp-tokens/{}", Uuid::new_v4()),
        Body::empty(),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{revoked_missing}");

    let (status, listed_member) = call(
        router.clone(),
        Method::GET,
        "/auth/mcp-tokens",
        Body::empty(),
        Some(&member_jwt),
    )
    .await?;
    assert_eq!(status, StatusCode::FORBIDDEN, "{listed_member}");

    // Minting a personal token is gone: MCP sign-in is OAuth only.
    let (status, minted) = call(
        router.clone(),
        Method::POST,
        "/auth/mcp-tokens",
        json!({"name": "cursor"}).to_string(),
        Some(&admin_jwt),
    )
    .await?;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{minted}");

    // A live row left from the retired route (no OAuth client) does not authenticate.
    let plaintext = format!("mcp_{}", "ef".repeat(32));
    let token_id = Uuid::new_v4();
    {
        let mut connection = pool.get().await.map_err(io::Error::other)?;
        diesel::insert_into(mcp_access_token::table)
            .values((
                mcp_access_token::id.eq(token_id),
                mcp_access_token::account_id.eq(admin_id.0),
                mcp_access_token::name.eq("cursor"),
                mcp_access_token::token_hash.eq(mcp_token_hash(&plaintext)),
                mcp_access_token::token_prefix.eq(&plaintext[..12]),
            ))
            .execute(&mut connection)
            .await?;
    }
    let (_, _, last_used_at, revoked_at) = stored_token(&pool, token_id).await?;
    assert!(last_used_at.is_none());
    assert!(revoked_at.is_none());

    let (status, draft) = call(
        router.clone(),
        Method::POST,
        "/blog/drafts",
        json!({"title": format!("Personal {}", Uuid::new_v4()), "markdown": "no"}).to_string(),
        Some(&bearer(&plaintext)),
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{draft}");
    assert_eq!(draft["code"], "UNAUTHORIZED");
    let (_, _, last_used_at, _) = stored_token(&pool, token_id).await?;
    assert!(last_used_at.is_none());
    assert!(auth_service.authenticate_bearer(&plaintext).await.is_err());

    // The admin still sees and can revoke it.
    let (status, revoked) = call(
        router.clone(),
        Method::DELETE,
        &format!("/auth/mcp-tokens/{token_id}"),
        Body::empty(),
        Some(&admin_jwt),
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{revoked}");
    assert!(revoked["data"]["revokedAt"].is_string());
    assert!(!revoked.to_string().contains(&plaintext));

    Ok(())
}
