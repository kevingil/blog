use std::{
    error::Error,
    sync::{Arc, Mutex, MutexGuard},
};

use async_trait::async_trait;
use axum::{
    Router,
    body::Body,
    extract::FromRef,
    http::{Method, Request, StatusCode, header::CONTENT_TYPE},
};
use blog_backend::{
    api::{
        auth::AuthState,
        storage::{self, StorageState},
    },
    core::{
        auth::{Account, AccountId, AccountRepository, AuthService},
        storage::{
            ObjectListing, ObjectStore, RemoteImage, RemoteImageSource, StorageService,
            UploadLinkSigner,
        },
    },
    error::AppError,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;
use tower::ServiceExt;
use uuid::Uuid;

const TEST_SECRET: &str = "support-http-secret";

/// Serves a fixed image for one URL and refuses everything else.
struct FixedRemoteImage;

#[async_trait]
impl RemoteImageSource for FixedRemoteImage {
    async fn fetch_image(&self, url: &str) -> Result<RemoteImage, AppError> {
        if url == "https://images.example.test/cat.gif" {
            Ok(RemoteImage {
                bytes: b"GIF89a-cat".to_vec(),
                content_type: "image/gif".to_owned(),
                extension: "gif".to_owned(),
            })
        } else {
            Err(AppError::InvalidInput(
                "that link is not a supported image".to_owned(),
            ))
        }
    }
}
type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

#[derive(Clone)]
struct HttpState {
    auth: AuthState,
    storage: StorageState,
}

impl FromRef<HttpState> for AuthState {
    fn from_ref(state: &HttpState) -> Self {
        state.auth.clone()
    }
}

impl FromRef<HttpState> for StorageState {
    fn from_ref(state: &HttpState) -> Self {
        state.storage.clone()
    }
}

#[derive(Default)]
struct Accounts {
    values: Mutex<Vec<Account>>,
}

impl Accounts {
    fn state(&self) -> MutexGuard<'_, Vec<Account>> {
        self.values
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

#[async_trait]
impl AccountRepository for Accounts {
    async fn find_by_id(&self, id: AccountId) -> Result<Option<Account>, AppError> {
        Ok(self
            .state()
            .iter()
            .find(|account| account.id == id)
            .cloned())
    }

    async fn find_by_email(&self, email: &str) -> Result<Option<Account>, AppError> {
        Ok(self
            .state()
            .iter()
            .find(|account| account.email == email)
            .cloned())
    }

    async fn create(&self, account: &Account) -> Result<(), AppError> {
        self.state().push(account.clone());
        Ok(())
    }

    async fn update_identity(
        &self,
        _id: AccountId,
        _name: &str,
        _email: &str,
    ) -> Result<bool, AppError> {
        Ok(false)
    }

    async fn update_password_if_current(
        &self,
        _id: AccountId,
        _expected_password_hash: &str,
        _new_password_hash: &str,
    ) -> Result<bool, AppError> {
        Ok(false)
    }

    async fn delete_if_password_hash(
        &self,
        _id: AccountId,
        _expected_password_hash: &str,
    ) -> Result<bool, AppError> {
        Ok(false)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum StorageOperation {
    List(String, Option<String>),
    Put(String, Vec<u8>),
    Delete(String),
    Copy(String, String),
}

#[derive(Default)]
struct Store {
    operations: Mutex<Vec<StorageOperation>>,
    objects: Mutex<std::collections::HashMap<String, Vec<u8>>>,
}

impl Store {
    fn state(&self) -> MutexGuard<'_, Vec<StorageOperation>> {
        self.operations
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

#[async_trait]
impl ObjectStore for Store {
    async fn list(&self, prefix: &str, delimiter: Option<&str>) -> Result<ObjectListing, AppError> {
        self.state().push(StorageOperation::List(
            prefix.to_owned(),
            delimiter.map(str::to_owned),
        ));
        Ok(ObjectListing::default())
    }

    async fn put(&self, key: &str, data: Vec<u8>) -> Result<(), AppError> {
        self.objects
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(key.to_owned(), data.clone());
        self.state()
            .push(StorageOperation::Put(key.to_owned(), data));
        Ok(())
    }

    async fn get(&self, key: &str) -> Result<Vec<u8>, AppError> {
        self.objects
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(key)
            .cloned()
            .ok_or(AppError::NotFound)
    }

    async fn delete(&self, key: &str) -> Result<(), AppError> {
        self.state().push(StorageOperation::Delete(key.to_owned()));
        Ok(())
    }

    async fn copy(&self, source_key: &str, destination_key: &str) -> Result<(), AppError> {
        self.state().push(StorageOperation::Copy(
            source_key.to_owned(),
            destination_key.to_owned(),
        ));
        Ok(())
    }
}

struct Fixture {
    router: Router,
    bearer: String,
    store: Arc<Store>,
}

fn fixture() -> TestResult<Fixture> {
    let account_id = AccountId(Uuid::new_v4());
    let organization_id = Uuid::new_v4();
    let accounts = Arc::new(Accounts::default());
    let user = Account {
        id: account_id,
        name: "Support User".to_owned(),
        email: "support@example.com".to_owned(),
        password_hash: String::new(),
        role: "user".to_owned(),
        created_at: None,
        updated_at: None,
        bio: None,
        profile_image: None,
        email_public: None,
        social_links: None,
        meta_description: None,
        organization_id: Some(organization_id),
    };
    accounts.state().push(user.clone());
    let auth_service = Arc::new(AuthService::new(accounts, TEST_SECRET)?);
    let bearer = format!("Bearer {}", auth_service.issue_token(&user)?);

    let store = Arc::new(Store::default());

    let state = HttpState {
        auth: AuthState::new(auth_service),
        storage: StorageState::new(Arc::new(StorageService::new(
            store.clone(),
            "https://cdn.example.test",
            CancellationToken::new(),
        )))
        .with_remote_images(Arc::new(FixedRemoteImage))
        .with_upload_links(
            UploadLinkSigner::new(TEST_SECRET.as_bytes()),
            "https://api.example.test/".to_owned(),
        ),
    };
    let router: Router = storage::router::<HttpState>().with_state(state).into();
    Ok(Fixture {
        router,
        bearer,
        store,
    })
}

async fn call(
    router: Router,
    method: Method,
    path: &str,
    content_type: Option<&str>,
    body: impl Into<Body>,
    bearer: Option<&str>,
) -> TestResult<(StatusCode, Value)> {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(content_type) = content_type {
        builder = builder.header(CONTENT_TYPE, content_type);
    }
    if let Some(bearer) = bearer {
        builder = builder.header("authorization", bearer);
    }
    let response = router.oneshot(builder.body(body.into())?).await?;
    let status = response.status();
    let body = response.into_body().collect().await?.to_bytes();
    Ok((status, serde_json::from_slice(&body)?))
}

#[tokio::test]
async fn storage_routes_preserve_multipart_keys_urls_and_folder_methods() -> TestResult {
    let fixture = fixture()?;
    let (status, listed) = call(
        fixture.router.clone(),
        Method::GET,
        "/storage/files?prefix=images%2F",
        None,
        Body::empty(),
        Some(&fixture.bearer),
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{listed}");
    assert_eq!(listed["data"]["files"], json!([]));
    assert_eq!(listed["data"]["folders"], json!([]));

    let boundary = "support-http-boundary";
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"key\"\r\n\r\nimages/post.txt\r\n\
         --{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"post.txt\"\r\n\
         Content-Type: text/plain\r\n\r\nhello\r\n--{boundary}--\r\n"
    );
    let (status, uploaded) = call(
        fixture.router.clone(),
        Method::POST,
        "/storage/upload",
        Some(&format!("multipart/form-data; boundary={boundary}")),
        body,
        Some(&fixture.bearer),
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{uploaded}");
    assert_eq!(uploaded["data"]["key"], "images/post.txt");
    assert_eq!(
        uploaded["data"]["url"],
        "https://cdn.example.test/images/post.txt"
    );

    for (method, path, body) in [
        (
            Method::POST,
            "/storage/folders",
            json!({"path":"drafts"}).to_string(),
        ),
        (
            Method::PUT,
            "/storage/folders",
            json!({"oldPath":"drafts/","newPath":"published/"}).to_string(),
        ),
        (Method::DELETE, "/storage/post.txt", String::new()),
    ] {
        let (status, response) = call(
            fixture.router.clone(),
            method,
            path,
            Some("application/json"),
            body,
            Some(&fixture.bearer),
        )
        .await?;
        assert_eq!(status, StatusCode::OK, "{response}");
        assert_eq!(response["data"]["success"], true);
    }
    assert_eq!(fixture.store.state().as_slice(), [
        StorageOperation::Put("images/post.txt".to_owned(), b"hello".to_vec()),
        StorageOperation::Put("drafts/".to_owned(), Vec::new()),
        StorageOperation::List("drafts/".to_owned(), None),
        // Renaming a folder also moves its web and preview renditions.
        StorageOperation::List(".variants/web/drafts/".to_owned(), None),
        StorageOperation::List(".variants/preview/drafts/".to_owned(), None),
        StorageOperation::Delete("post.txt".to_owned()),
    ]);
    Ok(())
}

#[tokio::test]
async fn upload_links_and_url_import_store_files_without_multipart_from_the_agent() -> TestResult {
    let fixture = fixture()?;
    let (status, link) = call(
        fixture.router.clone(),
        Method::POST,
        "/storage/upload-links",
        Some("application/json"),
        json!({"key": "blog/post/figure.txt"}).to_string(),
        Some(&fixture.bearer),
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{link}");
    assert_eq!(link["data"]["key"], "blog/post/figure.txt");
    let upload_url = link["data"]["upload_url"].as_str().unwrap_or_default();
    let path = upload_url
        .strip_prefix("https://api.example.test")
        .unwrap_or_default()
        .to_owned();
    assert!(path.starts_with("/storage/upload-links/"), "{upload_url}");

    let boundary = "link-boundary";
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"f.txt\"\r\n\
         Content-Type: text/plain\r\n\r\nfigure\r\n--{boundary}--\r\n"
    );
    let multipart = format!("multipart/form-data; boundary={boundary}");
    let (status, uploaded) = call(
        fixture.router.clone(),
        Method::POST,
        &path,
        Some(&multipart),
        body.clone(),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{uploaded}");
    assert_eq!(
        uploaded["data"]["url"],
        "https://cdn.example.test/blog/post/figure.txt"
    );

    let (status, refused) = call(
        fixture.router.clone(),
        Method::POST,
        &format!("{path}x"),
        Some(&multipart),
        body.clone(),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{refused}");

    let (status, refused) = call(
        fixture.router.clone(),
        Method::POST,
        "/storage/upload-links",
        Some("application/json"),
        json!({"key": "../escape.txt"}).to_string(),
        Some(&fixture.bearer),
    )
    .await?;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");

    let (status, imported) = call(
        fixture.router.clone(),
        Method::POST,
        "/storage/import",
        Some("application/json"),
        json!({
            "url": "https://images.example.test/cat.gif",
            "key": "blog/post/cat",
            "alt_text": "Playful tabby cat",
            "description": "Animated tabby cat peering over a keyboard.",
            "tags": ["Cat", "Desk", "GIF"]
        })
        .to_string(),
        Some(&fixture.bearer),
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{imported}");
    assert_eq!(imported["data"]["key"], "blog/post/cat.gif");
    assert_eq!(imported["data"]["alt_text"], "Playful tabby cat");
    assert_eq!(
        imported["data"]["description"],
        "Animated tabby cat peering over a keyboard."
    );
    assert_eq!(imported["data"]["tags"], json!(["cat", "desk", "gif"]));

    // Upload link carrying prefilled metadata round-trips through curl-style multipart upload.
    let (status, meta_link) = call(
        fixture.router.clone(),
        Method::POST,
        "/storage/upload-links",
        Some("application/json"),
        json!({
            "key": "blog/post/diagram.txt",
            "alt_text": "System diagram",
            "description": "Diagram showing API and database flow.",
            "tags": ["diagram", "api"],
            "classify": false
        })
        .to_string(),
        Some(&fixture.bearer),
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{meta_link}");
    let meta_path = meta_link["data"]["upload_url"]
        .as_str()
        .unwrap_or_default()
        .strip_prefix("https://api.example.test")
        .unwrap_or_default()
        .to_owned();
    let (status, meta_uploaded) = call(
        fixture.router.clone(),
        Method::POST,
        &meta_path,
        Some(&multipart),
        body,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{meta_uploaded}");
    assert_eq!(meta_uploaded["data"]["alt_text"], "System diagram");
    assert_eq!(
        meta_uploaded["data"]["description"],
        "Diagram showing API and database flow."
    );
    assert_eq!(meta_uploaded["data"]["tags"], json!(["diagram", "api"]));

    let (status, _) = call(
        fixture.router.clone(),
        Method::POST,
        "/storage/import",
        Some("application/json"),
        json!({"url": "https://images.example.test/cat.gif", "key": "x.gif", "classify": true})
            .to_string(),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    assert_eq!(
        fixture.store.state().as_slice(),
        [
            StorageOperation::Put("blog/post/figure.txt".to_owned(), b"figure".to_vec()),
            StorageOperation::Put("blog/post/cat.gif".to_owned(), b"GIF89a-cat".to_vec()),
            StorageOperation::Put("blog/post/diagram.txt".to_owned(), b"figure".to_vec()),
        ]
    );
    Ok(())
}

#[tokio::test]
async fn storage_blurhash_route_encodes_a_stored_image() -> TestResult {
    let fixture = fixture()?;
    let image = image::RgbaImage::from_pixel(8, 8, image::Rgba([220, 40, 40, 255]));
    let mut bytes = Vec::new();
    image::DynamicImage::ImageRgba8(image)
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Png,
        )
        .unwrap();
    fixture.store.put("images/red.png", bytes).await.unwrap();
    let (status, generated) = call(
        fixture.router.clone(),
        Method::POST,
        "/storage/blurhash",
        Some("application/json"),
        json!({"key": "images/red.png"}).to_string(),
        Some(&fixture.bearer),
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{generated}");
    assert_eq!(
        generated["data"]["blurhash"],
        "LTPJVz|_fQ|_|_sofQsofQfQfQfQ"
    );
    assert_eq!(generated["data"]["width"], 8);
    assert_eq!(generated["data"]["height"], 8);
    assert_eq!(generated["data"]["key"], "images/red.png");
    Ok(())
}

#[tokio::test]
async fn storage_upload_accepts_files_larger_than_the_default_multipart_limit() -> TestResult {
    let fixture = fixture()?;
    let payload = vec![b'a'; 2_500_000];
    let boundary = "support-http-large";
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"key\"\r\n\r\nimages/large.bin\r\n\
         --{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"large.bin\"\r\n\
         Content-Type: application/octet-stream\r\n\r\n"
    )
    .into_bytes();
    body.extend(payload);
    body.extend(format!("\r\n--{boundary}--\r\n").into_bytes());
    let (status, uploaded) = call(
        fixture.router.clone(),
        Method::POST,
        "/storage/upload",
        Some(&format!("multipart/form-data; boundary={boundary}")),
        body,
        Some(&fixture.bearer),
    )
    .await?;
    assert_eq!(status, StatusCode::OK, "{uploaded}");
    assert_eq!(uploaded["data"]["key"], "images/large.bin");
    assert_eq!(uploaded["data"]["byte_size"], 2_500_000);
    assert_eq!(uploaded["data"]["content_type"], "application/octet-stream");
    Ok(())
}

#[test]
fn support_openapi_has_stable_operations_security_and_multipart_contract() -> TestResult {
    let (_, document) = storage::router::<HttpState>().split_for_parts();
    let document = serde_json::to_value(document)?;
    let operations = [
        ("/storage/files", "get", "listStorageFiles"),
        ("/storage/upload", "post", "uploadStorageFile"),
        ("/storage/blurhash", "post", "generateStorageBlurhash"),
        ("/storage/{key}", "delete", "deleteStorageFile"),
        ("/storage/folders", "post", "createStorageFolder"),
        ("/storage/folders", "put", "updateStorageFolder"),
    ];
    for (path, method, operation_id) in operations {
        let operation = &document["paths"][path][method];
        assert_eq!(operation["operationId"], operation_id);
        assert_eq!(operation["security"][0]["bearerAuth"], json!([]));
    }
    assert!(
        document["paths"]["/storage/upload"]["post"]["requestBody"]["content"]
            ["multipart/form-data"]
            .is_object()
    );
    Ok(())
}
