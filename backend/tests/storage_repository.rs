use std::{env, error::Error, io};

use blog_backend::{
    database::{
        models::files::FileIndexRow,
        pool::{PgPool, create_pool},
    },
    schema::file_index,
};
use diesel::{Connection, ExpressionMethods, PgConnection, QueryDsl, SelectableHelper};
use diesel_async::RunQueryDsl;
use diesel_migrations::{EmbeddedMigrations, MigrationHarness, embed_migrations};
use secrecy::SecretString;
use serde_json::{Value, json};
use uuid::Uuid;

const MIGRATIONS: EmbeddedMigrations = embed_migrations!("migrations");
type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

fn test_pool() -> TestResult<PgPool> {
    let database_url = env::var("TEST_DATABASE_URL").map_err(|_| {
        io::Error::other(
            "TEST_DATABASE_URL is required for the storage_repository target; start the Docker PostgreSQL service and provide its URL",
        )
    })?;
    let mut migration_connection = PgConnection::establish(&database_url)?;
    migration_connection
        .run_pending_migrations(MIGRATIONS)
        .map_err(|error| io::Error::other(format!("storage test migration failed: {error}")))?;
    Ok(create_pool(&SecretString::from(database_url))?)
}

#[tokio::test]
async fn file_index_row_preserves_sql_null_empty_and_json_null_distinctions() -> TestResult {
    let pool = test_pool()?;
    let null_id = Uuid::new_v4();
    let empty_id = Uuid::new_v4();
    let json_null_id = Uuid::new_v4();
    let mut connection = pool.get().await?;
    diesel::insert_into(file_index::table)
        .values((
            file_index::id.eq(null_id),
            file_index::s3_key.eq(format!("storage-test/{null_id}")),
            file_index::filename.eq("null.txt"),
            file_index::directory_path.eq(None::<String>),
            file_index::file_type.eq(None::<String>),
            file_index::file_size.eq(None::<i64>),
            file_index::content_type.eq(None::<String>),
            file_index::meta_data.eq(None::<Value>),
        ))
        .execute(&mut connection)
        .await?;
    diesel::insert_into(file_index::table)
        .values((
            file_index::id.eq(empty_id),
            file_index::s3_key.eq(format!("storage-test/{empty_id}")),
            file_index::filename.eq("empty.txt"),
            file_index::directory_path.eq(Some(String::new())),
            file_index::file_type.eq(Some(String::new())),
            file_index::file_size.eq(Some(0_i64)),
            file_index::content_type.eq(Some(String::new())),
            file_index::meta_data.eq(Some(json!({}))),
        ))
        .execute(&mut connection)
        .await?;
    diesel::insert_into(file_index::table)
        .values((
            file_index::id.eq(json_null_id),
            file_index::s3_key.eq(format!("storage-test/{json_null_id}")),
            file_index::filename.eq("json-null.txt"),
            file_index::meta_data.eq(Some(Value::Null)),
        ))
        .execute(&mut connection)
        .await?;

    let null_row = file_index::table
        .find(null_id)
        .select(FileIndexRow::as_select())
        .first::<FileIndexRow>(&mut connection)
        .await?;
    assert_eq!(null_row.directory_path, None);
    assert_eq!(null_row.file_type, None);
    assert_eq!(null_row.file_size, None);
    assert_eq!(null_row.content_type, None);
    assert_eq!(null_row.meta_data, None);

    let empty_row = file_index::table
        .find(empty_id)
        .select(FileIndexRow::as_select())
        .first::<FileIndexRow>(&mut connection)
        .await?;
    assert_eq!(empty_row.directory_path.as_deref(), Some(""));
    assert_eq!(empty_row.file_type.as_deref(), Some(""));
    assert_eq!(empty_row.file_size, Some(0));
    assert_eq!(empty_row.content_type.as_deref(), Some(""));
    assert_eq!(empty_row.meta_data, Some(json!({})));

    let json_null_row = file_index::table
        .find(json_null_id)
        .select(FileIndexRow::as_select())
        .first::<FileIndexRow>(&mut connection)
        .await?;
    assert_eq!(json_null_row.meta_data, Some(Value::Null));

    diesel::delete(file_index::table.filter(file_index::id.eq_any([
        null_id,
        empty_id,
        json_null_id,
    ])))
    .execute(&mut connection)
    .await?;
    Ok(())
}

#[tokio::test]
async fn upload_ai_metadata_and_pgvector_cosine_search_rank_matches() -> TestResult {
    use blog_backend::{
        core::storage::{AiMetadataUpdate, UploadFile, UploadRepository},
        database::repository::upload::DieselUploadRepository,
    };
    use chrono::Utc;

    let pool = test_pool()?;
    let repo = DieselUploadRepository::new(pool);
    let prefix = format!("pgvec-test-{}", Uuid::new_v4());
    let sunset_id = Uuid::new_v4();
    let mountain_id = Uuid::new_v4();
    let sunset_key = format!("{prefix}/sunset.jpg");
    let mountain_key = format!("{prefix}/mountain.jpg");

    repo.upsert(UploadFile {
        id: sunset_id,
        s3_key: sunset_key.clone(),
        public_url: format!("http://localhost:9000/blog/{sunset_key}"),
        filename: "sunset.jpg".to_owned(),
        directory_path: prefix.clone(),
        content_type: "image/jpeg".to_owned(),
        byte_size: 4096,
        width: Some(1600),
        height: Some(900),
        blurhash: None,
        created_by: None,
        web: None,
        preview: None,
        alt_text: None,
        description: None,
        tags: Vec::new(),
        indexed_at: None,
        alt_text_edited: false,
        description_edited: false,
        tags_edited: false,
        enrichment_attempts: 0,
        enrichment_failed_at: None,
        archived_at: None,
    })
    .await?;
    repo.upsert(UploadFile {
        id: mountain_id,
        s3_key: mountain_key.clone(),
        public_url: format!("http://localhost:9000/blog/{mountain_key}"),
        filename: "mountain.jpg".to_owned(),
        directory_path: prefix.clone(),
        content_type: "image/jpeg".to_owned(),
        byte_size: 2048,
        width: Some(900),
        height: Some(1200),
        blurhash: None,
        created_by: None,
        web: None,
        preview: None,
        alt_text: None,
        description: None,
        tags: Vec::new(),
        indexed_at: None,
        alt_text_edited: false,
        description_edited: false,
        tags_edited: false,
        enrichment_attempts: 0,
        enrichment_failed_at: None,
        archived_at: None,
    })
    .await?;

    let mut sunset_vec = vec![0.0_f32; 1536];
    sunset_vec[0] = 1.0;
    let mut mountain_vec = vec![0.0_f32; 1536];
    mountain_vec[1] = 1.0;

    let updated = repo
        .update_ai_metadata(
            sunset_id,
            AiMetadataUpdate {
                caption: Some("Golden coastal sunset".to_owned()),
                description: Some("Warm ocean horizon at dusk".to_owned()),
                tags: vec!["sunset".to_owned(), "ocean".to_owned()],
                embedding: Some(sunset_vec.clone()),
                indexed_at: Some(Utc::now()),
                alt_text_edited: None,
                description_edited: None,
                tags_edited: None,
                clear_failure: true,
            },
        )
        .await?
        .ok_or_else(|| io::Error::other("sunset row missing after update"))?;
    assert_eq!(updated.alt_text.as_deref(), Some("Golden coastal sunset"));
    assert_eq!(updated.tags, vec!["sunset", "ocean"]);

    repo.update_ai_metadata(
        mountain_id,
        AiMetadataUpdate {
            caption: Some("Snowy mountain ridge".to_owned()),
            description: Some("Alpine summit under blue sky".to_owned()),
            tags: vec!["mountain".to_owned(), "snow".to_owned()],
            embedding: Some(mountain_vec),
            indexed_at: Some(Utc::now()),
            alt_text_edited: None,
            description_edited: None,
            tags_edited: None,
            clear_failure: true,
        },
    )
    .await?;

    let hits = repo.search_by_embedding(&prefix, &sunset_vec, 5).await?;
    assert_eq!(hits.len(), 2);
    assert_eq!(hits[0].listing.file.id, sunset_id);
    assert!(hits[0].similarity > 0.99);
    assert!(hits[1].similarity < 0.05);

    let similar = repo.find_similar(sunset_id, 4).await?;
    assert!(!similar.is_empty());
    assert!(similar.iter().all(|row| row.file.id != sunset_id));

    let archived = repo.set_archived(&[mountain_key.clone()], true).await?;
    assert_eq!(archived, vec![mountain_key.clone()]);
    repo.set_archived(&[mountain_key.clone()], false).await?;

    let counts = repo.reference_counts(&[sunset_id, mountain_id]).await?;
    assert!(counts.is_empty());

    repo.delete_by_key(&sunset_key).await?;
    repo.delete_by_key(&mountain_key).await?;
    Ok(())
}
