use std::{net::SocketAddr, panic::AssertUnwindSafe, sync::Arc};

use diesel_async::RunQueryDsl;
use futures_util::FutureExt;
use secrecy::ExposeSecret;
use tokio::{
    net::TcpListener,
    task::JoinSet,
    time::{Duration, timeout},
};
use tokio_util::sync::CancellationToken;

use crate::{
    api::{
        article::ArticleState,
        auth::AuthState,
        book::BookState,
        image::ImageState,
        organization::OrganizationState,
        page::PageState,
        profile::ProfileState,
        project::ProjectState,
        source::SourceState,
        stats::StatsState,
        storage::StorageState,
        websocket::{EmptyWorkerStatusProvider, WebSocketConfig, WebSocketSupervisor},
    },
    app::{self, AppDependencies, AppState},
    config::Config,
    constants::BACKGROUND_SHUTDOWN_TIMEOUT,
    core::{
        article::{ArticleRepository, ArticleService, ObjectImageCache},
        auth::AuthService,
        book::BookService,
        image::ImageService,
        organization::OrganizationService,
        page::PageService,
        profile::ProfileService,
        project::ProjectService,
        source::SourceService,
        storage::{
            EnrichmentQueue, EnrichmentWorker, StorageService, UploadLinkSigner, UploadRepository,
        },
    },
    database::pool::create_pool,
    database::repository::{
        account::DieselAccountRepository, article::DieselArticleRepository,
        book::DieselBookRepository, image::DieselImageRepository,
        organization::DieselOrganizationRepository, page::DieselPageRepository,
        project::DieselProjectRepository, site_settings::DieselSiteSettingsRepository,
        source::DieselSourceRepository, tag::DieselTagRepository, upload::DieselUploadRepository,
    },
    integrations::{
        fetch::{HttpExternalPages, HttpFetchExtract},
        github::GithubClient,
        goodreads::GoodreadsHttpClient,
        openai::OpenAiClient,
        s3::S3ObjectStore,
        workos::WorkosHttpClient,
    },
    runtime::{AgentQueueWorker, ImageQueueWorker, RuntimeAgentQueue, RuntimeImageQueue},
    server,
};

pub struct Application {
    address: SocketAddr,
    router: axum::Router,
    cancellation: CancellationToken,
    tasks: JoinSet<anyhow::Result<()>>,
    articles: Arc<DieselArticleRepository>,
    agent_worker: Option<AgentQueueWorker>,
    image_worker: Option<ImageQueueWorker>,
    enrichment_worker: Option<EnrichmentWorker>,
    websocket: WebSocketSupervisor,
}

pub async fn build(config: Config) -> anyhow::Result<Application> {
    let pool = create_pool(&config.database_url)?;
    let mut connection = pool
        .get()
        .await
        .map_err(|error| anyhow::anyhow!("failed to connect to PostgreSQL: {error}"))?;
    diesel::sql_query("SELECT 1")
        .execute(&mut connection)
        .await
        .map_err(|error| anyhow::anyhow!("PostgreSQL startup check failed: {error}"))?;
    drop(connection);
    let cancellation = CancellationToken::new();
    let accounts = Arc::new(DieselAccountRepository::new(pool.clone()));
    let mut auth = AuthState::with_public_base_url(
        Arc::new(AuthService::new(
            accounts.clone(),
            config.jwt_secret.expose_secret(),
        )?),
        config.public_api_url.clone(),
    )
    .with_public_app_url(config.public_app_url.clone());
    if let Some(settings) = config.workos.clone() {
        auth = auth.with_workos(Arc::new(WorkosHttpClient::new(settings)?));
    }
    let articles = Arc::new(DieselArticleRepository::new(pool.clone()));
    let tags = Arc::new(DieselTagRepository::new(pool.clone()));
    let openai = Arc::new(OpenAiClient::with_base_url(
        config.openai_api_key.expose_secret(),
        config.openai_base_url.clone(),
    )?);
    let object_store = Arc::new(
        S3ObjectStore::for_s3_compatible(
            config.s3_endpoint.clone(),
            config.s3_access_key_id.expose_secret(),
            config.s3_secret_access_key.expose_secret(),
            config.s3_bucket.clone(),
        )
        .await?,
    );

    let uploads: Arc<dyn UploadRepository> = Arc::new(DieselUploadRepository::new(pool.clone()));
    let (enrichment_queue, enrichment_rx) = EnrichmentQueue::channel();
    let storage_service = Arc::new(
        StorageService::new(
            object_store.clone(),
            config.s3_url_prefix.clone(),
            cancellation.child_token(),
        )
        .with_uploads(uploads.clone())
        .with_vision_analyzer(openai.clone())
        .with_embedding_provider(openai.clone())
        .with_agentic_search_planner(openai.clone())
        .with_query_parser(openai.clone())
        .with_enrichment_queue(enrichment_queue),
    );
    let enrichment_worker = EnrichmentWorker::new(enrichment_rx, storage_service.clone());
    let article_service = Arc::new(
        ArticleService::new(articles.clone(), accounts.clone(), tags.clone())
            .with_embedding_provider(openai.clone())
            .with_context_writer(openai.clone())
            .with_uploads(uploads.clone())
            .with_external_blogs(
                Arc::new(HttpExternalPages::new()?),
                Arc::new(ObjectImageCache::new(storage_service.clone())),
            ),
    );
    let (article_generation_queue, agent_worker) =
        RuntimeAgentQueue::new(article_service.clone(), openai.clone());
    let article = ArticleState::new(article_service.clone(), article_generation_queue.clone());

    let fetch = Arc::new(HttpFetchExtract::new()?);

    let image_service = Arc::new(ImageService::new(Arc::new(DieselImageRepository::new(
        pool.clone(),
    ))));
    let (image_queue, image_worker) = RuntimeImageQueue::new(
        image_service.clone(),
        article_service,
        openai.clone(),
        storage_service.clone(),
    );
    let image = ImageState::new(image_service, image_queue);

    let organizations = Arc::new(DieselOrganizationRepository::new(pool.clone()));
    let organization = OrganizationState::new(Arc::new(OrganizationService::new(
        organizations.clone(),
        organizations.clone(),
    )));
    let book = BookState::new(Arc::new(
        BookService::new(Arc::new(DieselBookRepository::new(pool.clone())))
            .with_goodreads(Arc::new(GoodreadsHttpClient::new()?)),
    ));
    let page = PageState::new(Arc::new(PageService::new(Arc::new(
        DieselPageRepository::new(pool.clone()),
    ))));
    let site_settings = Arc::new(DieselSiteSettingsRepository::new(pool.clone()));
    let profile = ProfileState::new(Arc::new(
        ProfileService::new(
            site_settings.clone(),
            site_settings.clone(),
            site_settings,
            organizations,
        )
        .with_uploads(uploads.clone()),
    ));
    let project = ProjectState::new(Arc::new(ProjectService::new(
        Arc::new(DieselProjectRepository::new(pool.clone())),
        tags,
    )))
    .with_github(Arc::new(GithubClient::new()?));
    let source_service = Arc::new(SourceService::new(
        Arc::new(DieselSourceRepository::new(pool.clone())),
        articles.clone(),
        openai.clone(),
        fetch,
    ));
    let source = SourceState::new(source_service);
    let stats = StatsState::new(Arc::new(crate::core::stats::StatsService::new(
        crate::database::repository::stats::DieselStatsRepository::new(pool.clone()),
    )));
    let storage = StorageState::new(storage_service)
        .with_remote_images(Arc::new(HttpExternalPages::new()?))
        .with_upload_links(
            UploadLinkSigner::new(config.jwt_secret.expose_secret().as_bytes()),
            config.public_api_url.clone(),
        );

    let websocket_config = WebSocketConfig {
        shutdown_wait: BACKGROUND_SHUTDOWN_TIMEOUT.saturating_sub(Duration::from_secs(1)),
        ..WebSocketConfig::default()
    };
    let (websocket_handle, websocket) = WebSocketSupervisor::new(
        websocket_config,
        article_generation_queue,
        Arc::new(EmptyWorkerStatusProvider),
    )
    .map_err(|error| anyhow::anyhow!("invalid WebSocket configuration: {error}"))?;
    let state = AppState::new(
        pool,
        auth,
        websocket_handle,
        AppDependencies {
            article,
            book,
            image,
            organization,
            page,
            profile,
            project,
            source,
            stats,
            storage,
        },
    );

    let tasks = JoinSet::new();

    Ok(Application {
        address: SocketAddr::new(config.host, config.port),
        router: app::router(state, &config.cors_origins)?,
        cancellation,
        tasks,
        articles,
        agent_worker: Some(agent_worker),
        image_worker: Some(image_worker),
        enrichment_worker: Some(enrichment_worker),
        websocket,
    })
}

impl Application {
    pub async fn serve(mut self) -> anyhow::Result<()> {
        let listener = TcpListener::bind(self.address).await?;
        let cancellation = self.cancellation.clone();
        tracing::info!(address = %self.address, "server listening");

        let signal_cancellation = cancellation.clone();
        self.tasks.spawn(async move {
            shutdown_signal(signal_cancellation).await;
            Ok(())
        });
        let agent_worker = self
            .agent_worker
            .take()
            .ok_or_else(|| anyhow::anyhow!("agent queue worker missing"))?;
        let agent_cancellation = cancellation.child_token();
        self.tasks
            .spawn(async move { agent_worker.run(agent_cancellation).await });
        let image_worker = self
            .image_worker
            .take()
            .ok_or_else(|| anyhow::anyhow!("image queue worker missing"))?;
        let image_cancellation = cancellation.child_token();
        self.tasks
            .spawn(async move { image_worker.run(image_cancellation).await });
        let enrichment_worker = self
            .enrichment_worker
            .take()
            .ok_or_else(|| anyhow::anyhow!("file enrichment worker missing"))?;
        let enrichment_cancellation = cancellation.child_token();
        self.tasks
            .spawn(async move { enrichment_worker.run(enrichment_cancellation).await });
        let websocket_cancellation = cancellation.child_token();
        let websocket_failure_cancellation = cancellation.clone();
        let websocket = self.websocket;
        self.tasks.spawn(async move {
            match AssertUnwindSafe(websocket.run(websocket_cancellation))
                .catch_unwind()
                .await
            {
                Ok(Ok(())) if websocket_failure_cancellation.is_cancelled() => Ok(()),
                Ok(Ok(())) => {
                    websocket_failure_cancellation.cancel();
                    Err(anyhow::anyhow!("WebSocket supervisor stopped unexpectedly"))
                }
                Ok(Err(error)) => {
                    websocket_failure_cancellation.cancel();
                    Err(anyhow::anyhow!("WebSocket supervisor failed: {error}"))
                }
                Err(_) => {
                    websocket_failure_cancellation.cancel();
                    Err(anyhow::anyhow!("WebSocket supervisor panicked"))
                }
            }
        });
        let server_result = server::serve(
            listener,
            self.router,
            cancellation.clone(),
            BACKGROUND_SHUTDOWN_TIMEOUT,
        )
        .await;

        cancellation.cancel();
        let task_errors =
            drain_application_tasks(&mut self.tasks, BACKGROUND_SHUTDOWN_TIMEOUT).await;
        let article_result = self
            .articles
            .shutdown_background_tasks(BACKGROUND_SHUTDOWN_TIMEOUT)
            .await;

        let mut errors = Vec::new();
        if let Err(error) = server_result {
            errors.push(error.to_string());
        }
        if let Err(error) = article_result {
            errors.push(format!("article repository shutdown failed: {error}"));
        }
        errors.extend(task_errors);
        if errors.is_empty() {
            Ok(())
        } else {
            Err(anyhow::anyhow!(errors.join("; ")))
        }
    }
}

async fn drain_application_tasks(
    tasks: &mut JoinSet<anyhow::Result<()>>,
    shutdown_timeout: Duration,
) -> Vec<String> {
    let drain = async {
        let mut errors = Vec::new();
        while let Some(result) = tasks.join_next().await {
            match result {
                Ok(Ok(())) => {}
                Ok(Err(error)) => errors.push(format!("application task failed: {error}")),
                Err(error) => errors.push(format!("application task join failed: {error}")),
            }
        }
        errors
    };

    match timeout(shutdown_timeout, drain).await {
        Ok(errors) => errors,
        Err(_) => {
            tasks.abort_all();
            let abort_wait = async { while tasks.join_next().await.is_some() {} };
            let mut errors = vec![format!(
                "application tasks exceeded the {} second shutdown deadline",
                shutdown_timeout.as_secs()
            )];
            if timeout(Duration::from_secs(1), abort_wait).await.is_err() {
                errors.push("application tasks did not stop after cancellation".to_owned());
            }
            errors
        }
    }
}

async fn shutdown_signal(cancellation: CancellationToken) {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};

        let mut terminate = match signal(SignalKind::terminate()) {
            Ok(signal) => signal,
            Err(error) => {
                tracing::error!(%error, "failed to register SIGTERM handler");
                cancellation.cancel();
                return;
            }
        };
        tokio::select! {
            result = tokio::signal::ctrl_c() => {
                if let Err(error) = result {
                    tracing::error!(%error, "failed to receive ctrl-c");
                }
            }
            _ = terminate.recv() => {}
            _ = cancellation.cancelled() => {}
        }
    }

    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }

    cancellation.cancel();
}
