-- Insights, topics, trackers, data sources, crawled content, and worker task runs are deprecated.
-- Sources are now for articles only (article_source / article_source_link).
DROP TABLE IF EXISTS user_insight_status;
DROP TABLE IF EXISTS content_topic_match;
DROP TABLE IF EXISTS insight;
DROP TABLE IF EXISTS crawled_content;
DROP TABLE IF EXISTS insight_topic;
DROP TABLE IF EXISTS data_source;
DROP TABLE IF EXISTS task_run_event;
DROP TABLE IF EXISTS task_run_step;
DROP TABLE IF EXISTS task_run;
