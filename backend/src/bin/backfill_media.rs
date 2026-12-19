//! One-off media backfill. Run by hand against a database and bucket; it is
//! not part of the API, the release command, or CI.
//!
//! Three independent passes, each idempotent and each a dry run unless `--apply`:
//!
//! 1. `inventory`: insert an `upload_files` row for every object already in
//!    the bucket, except renditions under `.variants/`. Rows that already
//!    exist are not updated. This pass lists object metadata only. It does
//!    not download, write, or delete object bytes.
//! 2. `urls`: rewrite stored image URLs from a legacy public prefix (the
//!    `pub-….r2.dev` bucket URL) to the site's media prefix
//!    (`https://kevingil.com/media`). Covers `upload_files.public_url`, article,
//!    article version, page, and project image fields and markdown bodies,
//!    profile images, organization logos, and generated-image outputs.
//! 3. `variants`: for every image in the bucket, build the blurhash plus the
//!    web and preview renditions and record them in `upload_files`. Images
//!    that predate the `upload_files` table get a row. Rows that already have
//!    `variants_generated_at` are skipped unless `--force`.
//!
//! See docs/media.md for the full runbook.

use std::{collections::BTreeSet, sync::Arc, time::Instant};

use clap::{Parser, ValueEnum};
use diesel::{Connection, PgConnection, QueryableByName, RunQueryDsl, sql_types::BigInt};
use secrecy::{ExposeSecret, SecretString};
use tokio_util::sync::CancellationToken;

use blog_backend::{
    config::database_url_from_env,
    core::storage::{StorageService, UploadRepository, VARIANTS_PREFIX, is_rendition_key},
    database::{pool::create_pool, repository::upload::DieselUploadRepository},
    integrations::{openai::OpenAiClient, s3::S3ObjectStore},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
enum Pass {
    Inventory,
    Urls,
    Variants,
    Enrich,
    All,
}

#[derive(Debug, Parser)]
#[command(
    name = "backfill-media",
    about = "Record bucket objects in upload_files, rewrite legacy image URLs, and generate renditions. Dry run unless --apply."
)]
struct Args {
    /// Which pass to run.
    #[arg(long, value_enum, default_value_t = Pass::All)]
    pass: Pass,
    /// Write changes. Without it every pass only reports what it would do.
    #[arg(long)]
    apply: bool,
    /// Legacy public prefix to replace, e.g. https://pub-<id>.r2.dev. Repeatable.
    #[arg(long = "old-prefix")]
    old_prefixes: Vec<String>,
    /// New public prefix. Defaults to S3_URL_PREFIX.
    #[arg(long, env = "S3_URL_PREFIX")]
    new_prefix: String,
    /// Only consider object keys under this prefix.
    #[arg(long, default_value = "")]
    key_prefix: String,
    /// Regenerate renditions even for rows that already have them.
    #[arg(long)]
    force: bool,
    /// Stop after this many images (0 = no limit). Useful for a trial run.
    #[arg(long, default_value_t = 0)]
    limit: usize,
    #[arg(long, env = "S3_ENDPOINT")]
    s3_endpoint: Option<String>,
    #[arg(long, env = "S3_ACCESS_KEY_ID", hide_env_values = true)]
    s3_access_key_id: Option<String>,
    #[arg(long, env = "S3_ACCESS_KEY_SECRET", hide_env_values = true)]
    s3_access_key_secret: Option<String>,
    #[arg(long, env = "S3_BUCKET")]
    s3_bucket: Option<String>,
    #[arg(long, env = "OPENAI_API_KEY", hide_env_values = true)]
    openai_api_key: Option<String>,
    #[arg(long, env = "OPENAI_BASE_URL", default_value = "https://api.openai.com/v1")]
    openai_base_url: String,
}

/// Every column that can hold a public image URL, and whether it holds a bare
/// URL or markdown/HTML that embeds URLs. Both are rewritten with `replace`.
const URL_COLUMNS: &[(&str, &str)] = &[
    ("upload_files", "public_url"),
    ("article", "draft_image_url"),
    ("article", "published_image_url"),
    ("article", "draft_content"),
    ("article", "published_content"),
    ("article_version", "image_url"),
    ("article_version", "content"),
    ("page", "image_url"),
    ("page", "content"),
    ("project", "image_url"),
    ("project", "content"),
    ("account", "profile_image"),
    ("organization", "logo_url"),
    ("imagen_request", "output_url"),
];

#[derive(QueryableByName)]
struct Count {
    #[diesel(sql_type = BigInt)]
    count: i64,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    let args = Args::parse();
    let mode = if args.apply { "APPLY" } else { "DRY RUN" };
    println!("backfill-media: {mode}, pass {:?}", args.pass);
    let database_url = database_url_from_env()?;
    if matches!(args.pass, Pass::Inventory) {
        inventory(&database_url, &args).await?;
    }
    if matches!(args.pass, Pass::Urls | Pass::All) {
        rewrite_urls(&database_url, &args)?;
    }
    if matches!(args.pass, Pass::Variants | Pass::All) {
        generate_variants(&database_url, &args).await?;
    }
    if matches!(args.pass, Pass::Enrich) {
        enrich_existing(&database_url, &args).await?;
    }
    if !args.apply {
        println!("Dry run only. Re-run with --apply to write.");
    }
    Ok(())
}

fn normalized(prefix: &str) -> String {
    format!("{}/", prefix.trim().trim_end_matches('/'))
}

fn rewrite_urls(database_url: &SecretString, args: &Args) -> anyhow::Result<()> {
    if args.old_prefixes.is_empty() {
        println!("urls: no --old-prefix given, skipping");
        return Ok(());
    }
    let new = normalized(&args.new_prefix);
    anyhow::ensure!(
        new.starts_with("https://") || new.starts_with("http://"),
        "new prefix must be an absolute URL, got {new}"
    );
    let mut connection = PgConnection::establish(database_url.expose_secret())?;
    connection.transaction::<_, anyhow::Error, _>(|connection| {
        for old in &args.old_prefixes {
            let old = normalized(old);
            anyhow::ensure!(old != new, "old and new prefix are the same: {old}");
            println!("urls: {old} -> {new}");
            for (table, column) in URL_COLUMNS {
                let count = diesel::sql_query(format!(
                    "SELECT count(*) AS count FROM {table} WHERE strpos({column}, $1) > 0"
                ))
                .bind::<diesel::sql_types::Text, _>(&old)
                .get_result::<Count>(connection)?
                .count;
                if count == 0 {
                    continue;
                }
                if args.apply {
                    diesel::sql_query(format!(
                        "UPDATE {table} SET {column} = replace({column}, $1, $2) \
                         WHERE strpos({column}, $1) > 0"
                    ))
                    .bind::<diesel::sql_types::Text, _>(&old)
                    .bind::<diesel::sql_types::Text, _>(&new)
                    .execute(connection)?;
                    println!("  {table}.{column}: rewrote {count} rows");
                } else {
                    println!("  {table}.{column}: {count} rows would change");
                }
            }
        }
        Ok(())
    })
}

struct BucketCredentials {
    endpoint: String,
    key_id: String,
    secret: String,
    bucket: String,
}

fn bucket_credentials(args: &Args, pass: &str) -> anyhow::Result<BucketCredentials> {
    let (Some(endpoint), Some(key_id), Some(secret), Some(bucket)) = (
        args.s3_endpoint.clone(),
        args.s3_access_key_id.clone(),
        args.s3_access_key_secret.clone(),
        args.s3_bucket.clone(),
    ) else {
        anyhow::bail!(
            "{pass} pass needs S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_ACCESS_KEY_SECRET, S3_BUCKET"
        );
    };
    Ok(BucketCredentials {
        endpoint,
        key_id,
        secret,
        bucket,
    })
}

async fn inventory(database_url: &SecretString, args: &Args) -> anyhow::Result<()> {
    anyhow::ensure!(
        !args.new_prefix.trim().is_empty(),
        "inventory pass needs S3_URL_PREFIX so new rows get a public URL"
    );
    if args.new_prefix.contains("r2.dev") {
        eprintln!(
            "inventory: S3_URL_PREFIX is an r2.dev URL. New rows will use it. Set S3_URL_PREFIX=https://kevingil.com/media for the site."
        );
    }
    let credentials = bucket_credentials(args, "inventory")?;
    let store = Arc::new(
        S3ObjectStore::for_s3_compatible(
            credentials.endpoint,
            credentials.key_id,
            credentials.secret,
            credentials.bucket,
        )
        .await?,
    );
    let pool = create_pool(database_url)?;
    let uploads = Arc::new(DieselUploadRepository::new(pool));
    let cancellation = CancellationToken::new();
    let ctrl_c = cancellation.clone();
    let signal = tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            eprintln!("interrupted; stopping after the current object");
            ctrl_c.cancel();
        }
    });
    let storage = StorageService::new(store.clone(), args.new_prefix.clone(), cancellation.clone())
        .with_uploads(uploads.clone());

    let objects = store.list_all_keys(&args.key_prefix).await?;
    let mut candidates = Vec::new();
    let mut skipped_renditions = 0usize;
    for object in objects {
        if object.key.is_empty() || is_rendition_key(&object.key) {
            skipped_renditions += 1;
            continue;
        }
        candidates.push(object);
    }
    println!(
        "inventory: {} objects to consider ({} renditions skipped)",
        candidates.len(),
        skipped_renditions
    );

    let mut missing = Vec::new();
    for chunk in candidates.chunks(500) {
        let keys: Vec<String> = chunk.iter().map(|object| object.key.clone()).collect();
        let recorded = uploads.find_by_keys(&keys).await?;
        for object in chunk {
            if recorded.iter().all(|row| row.s3_key != object.key) {
                missing.push(object.clone());
            }
        }
    }
    let missing_total = missing.len();
    if args.limit > 0 {
        missing.truncate(args.limit);
    }
    println!(
        "inventory: {} already recorded, {} missing",
        candidates.len() - missing_total,
        missing_total
    );
    if args.limit > 0 {
        println!(
            "inventory: this run inserts at most {} (--limit {})",
            missing.len(),
            args.limit
        );
    }
    if !args.apply {
        for object in missing.iter().take(20) {
            println!("  would record {} ({} bytes)", object.key, object.size);
        }
        if missing.len() > 20 {
            println!("  … and {} more", missing.len() - 20);
        }
        signal.abort();
        return Ok(());
    }
    let started = Instant::now();
    let mut inserted = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;
    for (index, object) in missing.iter().enumerate() {
        if cancellation.is_cancelled() {
            break;
        }
        match storage.record_existing_object(object).await {
            Ok(true) => {
                inserted += 1;
                println!("[{}/{}] recorded {}", index + 1, missing.len(), object.key);
            }
            Ok(false) => skipped += 1,
            Err(error) => {
                failed += 1;
                eprintln!(
                    "[{}/{}] {}: FAILED {error}",
                    index + 1,
                    missing.len(),
                    object.key
                );
            }
        }
    }
    signal.abort();
    let _ = signal.await;
    println!(
        "inventory: {inserted} inserted, {skipped} already present, {failed} failed in {:.1}s",
        started.elapsed().as_secs_f64()
    );
    Ok(())
}

async fn generate_variants(database_url: &SecretString, args: &Args) -> anyhow::Result<()> {
    let credentials = bucket_credentials(args, "variants")?;
    let store = Arc::new(
        S3ObjectStore::for_s3_compatible(
            credentials.endpoint,
            credentials.key_id,
            credentials.secret,
            credentials.bucket,
        )
        .await?,
    );
    let pool = create_pool(database_url)?;
    let uploads = Arc::new(DieselUploadRepository::new(pool));
    let cancellation = CancellationToken::new();
    let ctrl_c = cancellation.clone();
    // Owned by main: stops the loop at the next image on Ctrl-C and ends when
    // the process does.
    let signal = tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            eprintln!("interrupted; finishing the current image");
            ctrl_c.cancel();
        }
    });
    let storage = StorageService::new(store.clone(), args.new_prefix.clone(), cancellation.clone())
        .with_uploads(uploads.clone());

    let objects = store.list_all_keys(&args.key_prefix).await?;
    let mut keys = BTreeSet::new();
    for object in objects {
        if object.key.starts_with(VARIANTS_PREFIX) || object.key.ends_with('/') {
            continue;
        }
        if is_image_key(&object.key) {
            keys.insert(object.key);
        }
    }
    println!("variants: {} image objects in the bucket", keys.len());

    let mut todo = Vec::new();
    let key_list: Vec<String> = keys.into_iter().collect();
    for chunk in key_list.chunks(500) {
        let recorded = uploads.find_by_keys(chunk).await?;
        for key in chunk {
            let row = recorded.iter().find(|row| &row.s3_key == key);
            // Small images and GIFs legitimately keep only the original.
            let done = row.is_some_and(|row| {
                row.blurhash.is_some()
                    && (row.web.is_some()
                        || row.preview.is_some()
                        || row.byte_size <= 200 * 1024
                        || key.to_ascii_lowercase().ends_with(".gif"))
            });
            if args.force || !done {
                todo.push((key.clone(), row.is_none()));
            }
        }
    }
    if args.limit > 0 {
        todo.truncate(args.limit);
    }
    let unrecorded = todo.iter().filter(|(_, missing)| *missing).count();
    println!(
        "variants: {} to process ({} have no upload_files row yet)",
        todo.len(),
        unrecorded
    );
    if !args.apply {
        for (key, missing) in todo.iter().take(20) {
            println!(
                "  would process {key}{}",
                if *missing { " (new row)" } else { "" }
            );
        }
        if todo.len() > 20 {
            println!("  … and {} more", todo.len() - 20);
        }
        signal.abort();
        return Ok(());
    }
    let started = Instant::now();
    let mut ok = 0usize;
    let mut failed = 0usize;
    for (index, (key, _)) in todo.iter().enumerate() {
        if cancellation.is_cancelled() {
            break;
        }
        match storage.generate_blurhash(key).await {
            Ok(recorded) => {
                ok += 1;
                println!(
                    "[{}/{}] {key}: web={} preview={}",
                    index + 1,
                    todo.len(),
                    recorded.web.as_ref().map_or("-".to_owned(), |v| format!(
                        "{}x{} {}B",
                        v.width, v.height, v.byte_size
                    )),
                    recorded
                        .preview
                        .as_ref()
                        .map_or("-".to_owned(), |v| format!(
                            "{}x{} {}B",
                            v.width, v.height, v.byte_size
                        )),
                );
            }
            Err(error) => {
                failed += 1;
                eprintln!("[{}/{}] {key}: FAILED {error}", index + 1, todo.len());
            }
        }
    }
    signal.abort();
    let _ = signal.await;
    println!(
        "variants: {ok} processed, {failed} failed in {:.1}s",
        started.elapsed().as_secs_f64()
    );
    Ok(())
}

async fn enrich_existing(database_url: &SecretString, args: &Args) -> anyhow::Result<()> {
    let credentials = bucket_credentials(args, "enrich")?;
    let api_key = args
        .openai_api_key
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| anyhow::anyhow!("enrich pass needs OPENAI_API_KEY"))?;
    let store = Arc::new(
        S3ObjectStore::for_s3_compatible(
            credentials.endpoint,
            credentials.key_id,
            credentials.secret,
            credentials.bucket,
        )
        .await?,
    );
    let openai = Arc::new(OpenAiClient::with_base_url(api_key, &args.openai_base_url)?);
    let pool = create_pool(database_url)?;
    let uploads = Arc::new(DieselUploadRepository::new(pool));
    let cancellation = CancellationToken::new();
    let ctrl_c = cancellation.clone();
    let signal = tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            eprintln!("interrupted; finishing the current file");
            ctrl_c.cancel();
        }
    });
    let storage = StorageService::new(store, args.new_prefix.clone(), cancellation.clone())
        .with_uploads(uploads.clone())
        .with_vision_analyzer(openai.clone())
        .with_embedding_provider(openai);

    let rows = uploads.list_tree(&args.key_prefix).await?;
    let mut todo = Vec::new();
    for row in rows {
        if row.file.s3_key.ends_with('/') || !is_image_key(&row.file.s3_key) {
            continue;
        }
        if args.force || row.file.indexed_at.is_none() {
            todo.push(row.file);
        }
    }
    if args.limit > 0 {
        todo.truncate(args.limit);
    }
    println!("enrich: {} image rows to describe & embed", todo.len());
    if !args.apply {
        for file in todo.iter().take(20) {
            println!("  would enrich {}", file.s3_key);
        }
        if todo.len() > 20 {
            println!("  … and {} more", todo.len() - 20);
        }
        signal.abort();
        return Ok(());
    }
    let started = Instant::now();
    let mut ok = 0usize;
    let mut failed = 0usize;
    for (index, file) in todo.iter().enumerate() {
        if cancellation.is_cancelled() {
            break;
        }
        match storage.enrich_upload_by_id(file.id).await {
            Ok(updated) => {
                ok += 1;
                println!(
                    "[{}/{}] {}: {:?}",
                    index + 1,
                    todo.len(),
                    file.s3_key,
                    updated.alt_text.as_deref().unwrap_or("")
                );
            }
            Err(error) => {
                failed += 1;
                eprintln!("[{}/{}] {}: FAILED {error}", index + 1, todo.len(), file.s3_key);
            }
        }
    }
    signal.abort();
    let _ = signal.await;
    println!(
        "enrich: {ok} enriched, {failed} failed in {:.1}s",
        started.elapsed().as_secs_f64()
    );
    Ok(())
}

fn is_image_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"]
        .iter()
        .any(|extension| lower.ends_with(extension))
}
