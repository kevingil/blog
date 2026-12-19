-- Recreate the structures removed by up.sql, copied from the migrations that
-- introduced them: 20260129000000_add_data_pipeline, 20260130000000_global_data_pipeline,
-- 20260315000000_add_task_runs, and 20261003000000_tracker_schedule.

CREATE TABLE data_source (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id UUID REFERENCES organization(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    url TEXT NOT NULL,
    feed_url TEXT,
    source_type VARCHAR(50) DEFAULT 'blog',
    crawl_frequency VARCHAR(50) DEFAULT 'daily',
    is_enabled BOOLEAN DEFAULT true,
    is_discovered BOOLEAN DEFAULT false,
    discovered_from_id UUID REFERENCES data_source(id) ON DELETE SET NULL,
    last_crawled_at TIMESTAMPTZ,
    next_crawl_at TIMESTAMPTZ,
    crawl_status VARCHAR(50) DEFAULT 'pending',
    error_message TEXT,
    content_count INTEGER DEFAULT 0,
    meta_data JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    user_id UUID REFERENCES account(id) ON DELETE CASCADE,
    subscriber_count INTEGER DEFAULT 1,
    CONSTRAINT data_source_owner_check CHECK (user_id IS NOT NULL OR organization_id IS NOT NULL)
);

CREATE INDEX idx_data_source_org ON data_source(organization_id);
CREATE INDEX idx_data_source_user ON data_source(user_id);
CREATE INDEX idx_data_source_next_crawl ON data_source(next_crawl_at) WHERE is_enabled = true;
CREATE INDEX idx_data_source_status ON data_source(crawl_status);
CREATE INDEX idx_data_source_url ON data_source(url);

CREATE TABLE insight_topic (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id UUID REFERENCES organization(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    keywords JSONB DEFAULT '[]',
    embedding vector(1536),
    is_auto_generated BOOLEAN DEFAULT false,
    content_count INTEGER DEFAULT 0,
    last_insight_at TIMESTAMPTZ,
    color VARCHAR(20),
    icon VARCHAR(50),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    check_frequency VARCHAR(50) NOT NULL DEFAULT 'daily',
    next_check_at TIMESTAMPTZ,
    is_enabled BOOLEAN NOT NULL DEFAULT true
);

CREATE INDEX idx_insight_topic_embedding ON insight_topic
    USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
CREATE INDEX idx_insight_topic_org ON insight_topic(organization_id);
CREATE INDEX idx_insight_topic_next_check ON insight_topic(next_check_at) WHERE is_enabled = true;

CREATE TABLE crawled_content (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    data_source_id UUID REFERENCES data_source(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    title VARCHAR(500),
    content TEXT NOT NULL,
    summary TEXT,
    author VARCHAR(255),
    published_at TIMESTAMPTZ,
    embedding vector(1536),
    meta_data JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    topic_id UUID REFERENCES insight_topic(id) ON DELETE CASCADE,
    UNIQUE(data_source_id, url),
    CONSTRAINT crawled_content_parent_check CHECK (data_source_id IS NOT NULL OR topic_id IS NOT NULL)
);

CREATE INDEX idx_crawled_content_embedding ON crawled_content
    USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
CREATE INDEX idx_crawled_content_data_source ON crawled_content(data_source_id);
CREATE INDEX idx_crawled_content_created ON crawled_content(created_at DESC);
CREATE INDEX idx_crawled_content_published ON crawled_content(published_at DESC);
CREATE UNIQUE INDEX idx_crawled_content_topic_url ON crawled_content(topic_id, url) WHERE topic_id IS NOT NULL;

CREATE TABLE content_topic_match (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    content_id UUID NOT NULL REFERENCES crawled_content(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL REFERENCES insight_topic(id) ON DELETE CASCADE,
    similarity_score FLOAT NOT NULL,
    is_primary BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(content_id, topic_id)
);

CREATE INDEX idx_content_topic_content ON content_topic_match(content_id);
CREATE INDEX idx_content_topic_topic ON content_topic_match(topic_id);
CREATE INDEX idx_content_topic_primary ON content_topic_match(topic_id) WHERE is_primary = true;

CREATE TABLE insight (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id UUID REFERENCES organization(id) ON DELETE CASCADE,
    topic_id UUID REFERENCES insight_topic(id) ON DELETE SET NULL,
    title VARCHAR(500) NOT NULL,
    summary TEXT NOT NULL,
    content TEXT,
    key_points JSONB DEFAULT '[]',
    source_content_ids UUID[] DEFAULT '{}',
    embedding vector(1536),
    generated_at TIMESTAMPTZ DEFAULT NOW(),
    period_start TIMESTAMPTZ,
    period_end TIMESTAMPTZ,
    is_read BOOLEAN DEFAULT false,
    is_pinned BOOLEAN DEFAULT false,
    is_used_in_article BOOLEAN DEFAULT false,
    meta_data JSONB DEFAULT '{}',
    data_source_id UUID REFERENCES data_source(id) ON DELETE SET NULL
);

CREATE INDEX idx_insight_embedding ON insight
    USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
CREATE INDEX idx_insight_topic ON insight(topic_id);
CREATE INDEX idx_insight_generated ON insight(generated_at DESC);
CREATE INDEX idx_insight_org ON insight(organization_id);
CREATE INDEX idx_insight_unread ON insight(organization_id) WHERE is_read = false;
CREATE INDEX idx_insight_data_source ON insight(data_source_id);

CREATE TABLE user_insight_status (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES account(id) ON DELETE CASCADE,
    insight_id UUID NOT NULL REFERENCES insight(id) ON DELETE CASCADE,
    is_read BOOLEAN DEFAULT false,
    is_pinned BOOLEAN DEFAULT false,
    is_used_in_article BOOLEAN DEFAULT false,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, insight_id)
);

CREATE INDEX idx_user_insight_status_user ON user_insight_status(user_id);
CREATE INDEX idx_user_insight_status_insight ON user_insight_status(insight_id);
CREATE INDEX idx_user_insight_status_unread ON user_insight_status(user_id) WHERE is_read = false;

CREATE TABLE task_run (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    kind VARCHAR(50) NOT NULL,
    task_name VARCHAR(120) NOT NULL,
    status VARCHAR(50) NOT NULL,
    organization_id UUID REFERENCES organization(id) ON DELETE CASCADE,
    user_id UUID REFERENCES account(id) ON DELETE CASCADE,
    triggered_by_user_id UUID REFERENCES account(id) ON DELETE SET NULL,
    trigger_source VARCHAR(50) NOT NULL DEFAULT 'manual',
    parent_run_id UUID REFERENCES task_run(id) ON DELETE SET NULL,
    summary TEXT,
    error_summary TEXT,
    input_payload JSONB DEFAULT '{}',
    output_summary JSONB DEFAULT '{}',
    metrics JSONB DEFAULT '{}',
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE task_run_step (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    task_run_id UUID NOT NULL REFERENCES task_run(id) ON DELETE CASCADE,
    step_key VARCHAR(120) NOT NULL,
    step_name VARCHAR(255) NOT NULL,
    status VARCHAR(50) NOT NULL,
    summary TEXT,
    error_summary TEXT,
    metrics JSONB DEFAULT '{}',
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(task_run_id, step_key)
);

CREATE TABLE task_run_event (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    task_run_id UUID NOT NULL REFERENCES task_run(id) ON DELETE CASCADE,
    task_run_step_id UUID REFERENCES task_run_step(id) ON DELETE CASCADE,
    event_type VARCHAR(120) NOT NULL,
    level VARCHAR(20) NOT NULL DEFAULT 'info',
    message TEXT NOT NULL,
    meta_data JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_task_run_created ON task_run(created_at DESC);
CREATE INDEX idx_task_run_task_name_created ON task_run(task_name, created_at DESC);
CREATE INDEX idx_task_run_status_created ON task_run(status, created_at DESC);
CREATE INDEX idx_task_run_org_created ON task_run(organization_id, created_at DESC);
CREATE INDEX idx_task_run_user_created ON task_run(user_id, created_at DESC);
CREATE INDEX idx_task_run_parent_run_id ON task_run(parent_run_id);
CREATE INDEX idx_task_run_step_run_created ON task_run_step(task_run_id, created_at ASC);
CREATE INDEX idx_task_run_event_run_created ON task_run_event(task_run_id, created_at ASC);
CREATE INDEX idx_task_run_event_step_created ON task_run_event(task_run_step_id, created_at ASC);
