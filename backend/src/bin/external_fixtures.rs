use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::Arc,
};

use axum::{
    Json, Router,
    body::Body,
    extract::State,
    http::{Response, header::CONTENT_TYPE},
    response::IntoResponse,
    routing::{get, post},
};
use serde_json::{Value, json};
use tokio::{net::TcpListener, sync::Mutex};

#[derive(Clone, Default)]
struct FixtureState {
    requests: Arc<Mutex<Vec<Value>>>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let state = FixtureState::default();
    let app = Router::new()
        .route("/v1/embeddings", post(embeddings))
        .route("/v1/responses", post(responses))
        .route("/v1/images/generations", post(images))
        .route("/search", post(exa_search))
        .route("/findSimilar", post(exa_search))
        .route("/answer", post(exa_answer))
        .route("/fixture-image.svg", get(fixture_image))
        .route("/__fixture/requests", get(recorded_requests))
        .with_state(state);
    let address = SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 8090);
    let listener = TcpListener::bind(address).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

async fn embeddings(State(state): State<FixtureState>, Json(request): Json<Value>) -> Json<Value> {
    record(&state, "/v1/embeddings", &request).await;
    let dimensions = request
        .get("dimensions")
        .and_then(Value::as_u64)
        .and_then(|value| usize::try_from(value).ok())
        .unwrap_or(1536);
    let input = request
        .get("input")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let vector = semantic_fixture_embedding(input, dimensions);
    Json(json!({
        "data": [{"index": 0, "embedding": vector}],
        "model": request.get("model").cloned().unwrap_or(Value::String("fixture".to_owned())),
        "usage": {"prompt_tokens": 1, "total_tokens": 1}
    }))
}

fn semantic_fixture_embedding(text: &str, dimensions: usize) -> Vec<f32> {
    if dimensions == 0 {
        return Vec::new();
    }
    let mut vec = vec![0.0_f32; dimensions];
    let lower = text.to_ascii_lowercase();
    let tokens: Vec<&str> = lower
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|tok| tok.len() >= 2)
        .collect();

    const CONCEPTS: &[(&[&str], usize)] = &[
        (&["sunset", "sunrise", "golden", "amber", "dusk", "horizon", "evening", "warm", "glow"], 1),
        (&["ocean", "sea", "beach", "coast", "coastal", "waves", "cliff", "cliffs", "pacific", "water", "shore"], 2),
        (&["mountain", "mountains", "alpine", "peak", "peaks", "snow", "ridge", "summit", "yosemite", "hiking", "trail"], 3),
        (&["forest", "tree", "trees", "woods", "nature", "pine", "green", "outdoor", "landscape", "park"], 4),
        (&["coffee", "espresso", "latte", "cafe", "desk", "workspace", "laptop", "setup", "minimalist", "studio", "office", "keyboard"], 5),
        (&["city", "urban", "skyline", "architecture", "building", "street", "night", "neon", "downtown", "bridge"], 6),
        (&["code", "coding", "terminal", "diagram", "architecture", "system", "software", "rust", "react", "screenshot", "ui", "dashboard"], 7),
        (&["space", "galaxy", "nebula", "stars", "cosmos", "astronomy", "nightsky", "milky", "planet", "dark"], 8),
        (&["food", "ramen", "dinner", "kitchen", "dish", "meal", "cooking", "plate", "restaurant"], 9),
        (&["portrait", "person", "headshot", "team", "author", "avatar", "face", "profile"], 10),
    ];

    for token in &tokens {
        let bucket = fnv1a(token.as_bytes()) % dimensions;
        vec[bucket] += 1.0;
        let stem = token.trim_end_matches('s');
        if stem.len() >= 3 && stem != *token {
            let stem_bucket = fnv1a(stem.as_bytes()) % dimensions;
            vec[stem_bucket] += 0.6;
        }
        for (words, concept_id) in CONCEPTS {
            if words.iter().any(|w| *w == *token || *w == stem) {
                let base = (*concept_id * 17) % dimensions;
                vec[base] += 2.2;
                vec[(base + 1) % dimensions] += 1.5;
            }
        }
    }

    let norm = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 0.0 {
        for v in &mut vec {
            *v /= norm;
        }
    } else {
        vec.fill(0.125_f32);
    }
    vec
}

fn fnv1a(bytes: &[u8]) -> usize {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash as usize
}

async fn images(State(state): State<FixtureState>, Json(request): Json<Value>) -> Json<Value> {
    record(&state, "/v1/images/generations", &request).await;
    Json(json!({
        "created": 0,
        "data": [{
            "b64_json": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        }]
    }))
}

async fn responses(
    State(state): State<FixtureState>,
    Json(request): Json<Value>,
) -> Response<Body> {
    record(&state, "/v1/responses", &request).await;
    let decision = fixture_response(&request);
    if request.get("stream").and_then(Value::as_bool) == Some(true) {
        return sse_response(&decision);
    }
    Json(completed_response(&decision)).into_response()
}

async fn fixture_image() -> ([(&'static str, &'static str); 1], &'static str) {
    (
        [(CONTENT_TYPE.as_str(), "image/svg+xml")],
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="100%" height="100%" fill="#1f2937"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="white" font-size="48">Blog image fixture</text></svg>"##,
    )
}

async fn exa_search(
    State(state): State<FixtureState>,
    uri: axum::http::Uri,
    Json(request): Json<Value>,
) -> Json<Value> {
    record(&state, uri.path(), &request).await;
    let query = request
        .get("query")
        .or_else(|| request.get("url"))
        .and_then(Value::as_str)
        .unwrap_or("fixture");
    Json(json!({
        "requestId": "exa_fixture",
        "resolvedSearchType": "neural",
        "costDollars": {"total": 0.0},
        "results": [{
            "id": "exa_fixture_result",
            "title": format!("Fixture result for {query}"),
            "url": "https://fixture.example.com/article",
            "score": 0.95,
            "text": "Deterministic fixture article content.",
            "highlights": ["Deterministic fixture highlight."],
            "summary": "Deterministic fixture summary.",
            "favicon": "https://fixture.example.com/favicon.ico"
        }]
    }))
}

async fn exa_answer(State(state): State<FixtureState>, Json(request): Json<Value>) -> Json<Value> {
    record(&state, "/answer", &request).await;
    let question = request
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or("fixture");
    Json(json!({
        "answer": format!("Fixture answer for {question}"),
        "citations": [{
            "id": "exa_fixture_citation",
            "title": "Fixture citation",
            "url": "https://fixture.example.com/citation",
            "author": "Fixture Author",
            "publishedDate": "2026-07-27",
            "text": "Deterministic fixture citation content.",
            "favicon": "https://fixture.example.com/favicon.ico"
        }],
        "costDollars": {"total": 0.0}
    }))
}

async fn recorded_requests(State(state): State<FixtureState>) -> Json<Value> {
    Json(Value::Array(state.requests.lock().await.clone()))
}

async fn record(state: &FixtureState, path: &str, request: &Value) {
    state.requests.lock().await.push(json!({
        "path": path,
        "body": request,
    }));
}

fn response_input_text(request: &Value) -> String {
    if let Some(input) = request.get("input").and_then(Value::as_str) {
        return input.to_owned();
    }
    request
        .get("input")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|item| item.get("role").and_then(Value::as_str) == Some("user"))
        .flat_map(|item| {
            item.get("content")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
        })
        .filter(|part| part.get("type").and_then(Value::as_str) == Some("input_text"))
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n")
}

struct FixtureDecision {
    text: String,
    calls: Vec<FixtureCall>,
}

struct FixtureCall {
    id: &'static str,
    name: &'static str,
    arguments: String,
}

fn fixture_response(request: &Value) -> FixtureDecision {
    if has_image_input(request) {
        return vision_fixture_response(request);
    }
    if is_query_parser_request(request) {
        return query_parser_fixture_response(request);
    }
    if has_storage_search_tools(request) {
        return storage_agent_fixture_response(request);
    }
    if matches!(
        request.get("model").and_then(Value::as_str),
        Some("openai/gpt-oss-120b") | Some("gpt-6-luna")
    ) {
        return FixtureDecision {
            text: json!({
                "title": "Fixture insight",
                "summary": "A deterministic fixture summary.",
                "content": "Deterministic fixture insight content grounded in the supplied articles.",
                "key_points": [
                    "First fixture takeaway",
                    "Second fixture takeaway",
                    "Third fixture takeaway"
                ]
            })
            .to_string(),
            calls: Vec::new(),
        };
    }
    let input = response_input_text(request);
    let user_text = latest_user_text(request);
    let request_text = chat_request_text(&user_text);
    let calls = if tools_already_ran(request) {
        Vec::new()
    } else {
        let mut calls = plan_editor_tools(request_text);
        calls.extend(plan_insight_tools(request_text));
        calls
    };
    let text = if !calls.is_empty() {
        String::new()
    } else if tools_already_ran(request) && editor_edit_requested(request_text) {
        "Updated the article. The title and sources stay in their own fields, outside the body."
            .to_owned()
    } else if tools_already_ran(request)
        && (request_text.to_ascii_lowercase().contains("insight") || asks_what_to_write(&request_text))
    {
        "I read your insights. I can turn the key points from one of these briefings into a draft."
            .to_owned()
    } else {
        format!("Fixture response: {input}")
    };
    FixtureDecision { text, calls }
}

fn latest_user_text(request: &Value) -> String {
    if let Some(input) = request.get("input").and_then(Value::as_str) {
        return input.to_owned();
    }
    request
        .get("input")
        .and_then(Value::as_array)
        .and_then(|items| {
            items.iter().rev().find_map(|item| {
                (item.get("role").and_then(Value::as_str) == Some("user")).then(|| {
                    item.get("content")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter(|part| {
                            part.get("type").and_then(Value::as_str) == Some("input_text")
                        })
                        .filter_map(|part| part.get("text").and_then(Value::as_str))
                        .collect::<Vec<_>>()
                        .join("\n")
                })
            })
        })
        .unwrap_or_default()
}

fn chat_request_text(user_text: &str) -> &str {
    user_text
        .split("--- Document Context ---")
        .next()
        .unwrap_or(user_text)
        .trim()
}

fn has_image_input(request: &Value) -> bool {
    request
        .get("input")
        .and_then(Value::as_array)
        .is_some_and(|items| {
            items.iter().any(|item| {
                item.get("content")
                    .and_then(Value::as_array)
                    .is_some_and(|parts| {
                        parts.iter().any(|part| {
                            part.get("type").and_then(Value::as_str) == Some("input_image")
                        })
                    })
            })
        })
}

fn is_query_parser_request(request: &Value) -> bool {
    request
        .get("instructions")
        .and_then(Value::as_str)
        .is_some_and(|text| text.contains("parse file search sentences into structured filters"))
}

fn query_parser_fixture_response(request: &Value) -> FixtureDecision {
    let prompt = latest_user_text(request);
    let known_folders: Vec<String> = prompt
        .lines()
        .find_map(|line| line.strip_prefix("Known folders:"))
        .map(|rest| {
            rest.split(',')
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty() && s != "(none)")
                .collect()
        })
        .unwrap_or_default();
    let raw_query = prompt
        .lines()
        .find_map(|line| line.strip_prefix("Query:"))
        .map(str::trim)
        .unwrap_or(prompt.trim());
    let lower = raw_query.to_ascii_lowercase();
    let words: Vec<&str> = lower.split_whitespace().collect();

    let mut used: Option<bool> = None;
    let mut orientation: Option<&str> = None;
    let mut folder: Option<String> = None;
    let mut media_type: Option<&str> = None;
    let mut date_range: Option<&str> = None;
    let mut archived: Option<bool> = None;

    let mut remaining = Vec::new();
    let mut skip_next = false;
    for (idx, &word) in words.iter().enumerate() {
        if skip_next {
            skip_next = false;
            continue;
        }
        let clean = word.trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '_');
        if clean.is_empty() {
            continue;
        }
        if matches!(clean, "unused" | "orphaned" | "orphan" | "unreferenced") {
            used = Some(false);
            continue;
        }
        if clean == "not" && words.get(idx + 1).copied() == Some("used") {
            used = Some(false);
            skip_next = true;
            continue;
        }
        if clean == "in" && words.get(idx + 1).copied() == Some("use") {
            used = Some(true);
            skip_next = true;
            continue;
        }
        if clean == "used" {
            used = Some(true);
            continue;
        }
        if clean == "archived" {
            archived = Some(true);
            continue;
        }
        if matches!(clean, "wide" | "landscape" | "horizontal" | "banner") {
            orientation = Some("landscape");
            continue;
        }
        if matches!(clean, "portrait" | "vertical" | "tall") {
            orientation = Some("portrait");
            continue;
        }
        if clean == "square" {
            orientation = Some("square");
            continue;
        }
        if matches!(clean, "image" | "images" | "photo" | "photos" | "picture" | "pictures") {
            media_type = Some("images");
            continue;
        }
        if matches!(clean, "document" | "documents" | "pdf" | "pdfs") {
            media_type = Some("documents");
            continue;
        }
        if clean == "today" {
            date_range = Some("today");
            continue;
        }
        if clean == "week" {
            date_range = Some("7d");
            continue;
        }
        if clean == "month" {
            date_range = Some("30d");
            continue;
        }
        if folder.is_none() && known_folders.iter().any(|known| known == clean) {
            folder = Some(clean.to_owned());
            continue;
        }
        if matches!(clean, "of" | "the" | "a" | "an" | "in" | "from" | "with" | "for" | "files" | "file" | "last" | "this" | "show" | "me" | "find") {
            continue;
        }
        remaining.push(clean);
    }

    FixtureDecision {
        text: json!({
            "filters": {
                "used": used,
                "orientation": orientation,
                "folder": folder,
                "media_type": media_type,
                "date_range": date_range,
                "min_size": Value::Null,
                "max_size": Value::Null,
                "archived": archived
            },
            "free_text": remaining.join(" ")
        })
        .to_string(),
        calls: Vec::new(),
    }
}

fn has_storage_search_tools(request: &Value) -> bool {
    request
        .get("tools")
        .and_then(Value::as_array)
        .is_some_and(|tools| {
            tools.iter().any(|tool| {
                tool.get("name").and_then(Value::as_str) == Some("semantic_search_images")
            })
        })
        || request
            .get("instructions")
            .and_then(Value::as_str)
            .is_some_and(|text| text.contains("agentic media library search assistant"))
}

fn vision_fixture_response(request: &Value) -> FixtureDecision {
    let full_prompt = latest_user_text(request);
    // Match only against the `(filename: ..., folder: ...)` header, not boilerplate prompt words like "search".
    let prompt = full_prompt
        .split(')')
        .next()
        .unwrap_or(&full_prompt)
        .to_ascii_lowercase();
    let (caption, description, tags): (&str, &str, &[&str]) = if prompt.contains("sunset")
        || prompt.contains("coast")
        || prompt.contains("beach")
        || prompt.contains("ocean")
    {
        (
            "Golden sunset over dramatic Pacific coastal cliffs",
            "Warm amber and coral sunset light reflects across calm ocean waves below rugged coastal cliffs in a wide landscape composition.",
            &["sunset", "ocean", "coast", "cliffs", "golden-hour", "landscape", "warm"],
        )
    } else if prompt.contains("mountain")
        || prompt.contains("alpine")
        || prompt.contains("snow")
        || prompt.contains("yosemite")
        || prompt.contains("peak")
    {
        (
            "Snow-dusted alpine mountain ridge under crisp blue sky",
            "Granite mountain peaks and snow-covered ridges rise above evergreen valleys with sharp daylight contrast and clear mountain air.",
            &["mountain", "alpine", "snow", "peaks", "nature", "landscape", "outdoor"],
        )
    } else if prompt.contains("coffee")
        || prompt.contains("desk")
        || prompt.contains("workspace")
        || prompt.contains("setup")
        || prompt.contains("laptop")
    {
        (
            "Minimalist developer desk with laptop and pour-over coffee",
            "Clean wooden desk workspace featuring a sleek laptop, ceramic coffee mug, mechanical keyboard, and soft natural window light.",
            &["workspace", "desk", "coffee", "laptop", "minimalist", "studio", "indoor"],
        )
    } else if prompt.contains("galaxy")
        || prompt.contains("nebula")
        || prompt.contains("space")
        || prompt.contains("star")
        || prompt.contains("cosmos")
    {
        (
            "Deep space spiral galaxy glowing against dark cosmos",
            "Luminous violet and cyan starlight swirls across a dark astronomical nebula field with fine star clusters ideal for dark hero backgrounds.",
            &["space", "galaxy", "nebula", "stars", "dark", "cosmos", "hero"],
        )
    } else if prompt.contains("city")
        || prompt.contains("night")
        || prompt.contains("urban")
        || prompt.contains("skyline")
        || prompt.contains("tokyo")
        || prompt.contains("street")
    {
        (
            "Neon-lit city street skyline at twilight",
            "Architectural night photography of glowing urban towers and wet street reflections in moody indigo and warm amber tones.",
            &["city", "urban", "night", "architecture", "neon", "street", "dark"],
        )
    } else if prompt.contains("diagram")
        || prompt.contains("arch")
        || prompt.contains("code")
        || prompt.contains("system")
        || prompt.contains("chart")
    {
        (
            "Clean software architecture diagram with service boxes",
            "Structured technical illustration depicting API gateway, vector database, and object storage nodes connected with clear flow arrows.",
            &["diagram", "architecture", "software", "technical", "vector", "system"],
        )
    } else if prompt.contains("ramen")
        || prompt.contains("food")
        || prompt.contains("kitchen")
        || prompt.contains("espresso")
    {
        (
            "Steaming artisan ramen bowl on dark wood counter",
            "Close-up editorial food photography with rich broth, soft-boiled egg, scallions, and warm directional restaurant lighting.",
            &["food", "ramen", "editorial", "warm", "close-up", "culinary"],
        )
    } else {
        (
            "Uploaded visual asset in media library",
            "High-resolution visual asset cataloged for blog articles and project showcases with balanced lighting and clean framing.",
            &["photo", "media", "blog", "visual", "asset"],
        )
    };
    FixtureDecision {
        text: json!({
            "caption": caption,
            "description": description,
            "tags": tags,
        })
        .to_string(),
        calls: Vec::new(),
    }
}

fn storage_agent_fixture_response(request: &Value) -> FixtureDecision {
    let user_text = latest_user_text(request);
    let query = user_text
        .lines()
        .find_map(|line| line.strip_prefix("User query:"))
        .map(str::trim)
        .unwrap_or(user_text.trim());
    let lower = query.to_ascii_lowercase();

    if !tools_already_ran(request) {
        let mut calls = vec![
            FixtureCall {
                id: "call_storage_overview",
                name: "library_overview",
                arguments: json!({"prefix": null}).to_string(),
            },
            FixtureCall {
                id: "call_storage_semantic",
                name: "semantic_search_images",
                arguments: json!({
                    "query": query,
                    "prefix": null,
                    "limit": 10
                })
                .to_string(),
            },
        ];
        let wants_unused = lower.contains("unused") || lower.contains("delete") || lower.contains("orphan");
        let orientation = if lower.contains("landscape") || lower.contains("wide") || lower.contains("hero") || lower.contains("cover") {
            Some("landscape")
        } else if lower.contains("portrait") || lower.contains("vertical") {
            Some("portrait")
        } else if lower.contains("square") {
            Some("square")
        } else {
            None
        };
        if wants_unused || orientation.is_some() {
            calls.push(FixtureCall {
                id: "call_storage_filter",
                name: "filter_files",
                arguments: json!({
                    "prefix": null,
                    "tags": null,
                    "orientation": orientation,
                    "only_images": true,
                    "unused_only": wants_unused,
                    "min_width": null,
                    "min_size": null,
                    "max_size": null,
                    "limit": 12
                })
                .to_string(),
            });
        }
        return FixtureDecision {
            text: String::new(),
            calls,
        };
    }

    // Read tool outputs from the conversation history and ground selections in real keys!
    let mut hits: Vec<(String, String, f64, bool)> = Vec::new();
    if let Some(items) = request.get("input").and_then(Value::as_array) {
        for item in items {
            if item.get("type").and_then(Value::as_str) != Some("function_call_output") {
                continue;
            }
            let Some(raw) = item.get("output").and_then(Value::as_str) else {
                continue;
            };
            let Ok(parsed) = serde_json::from_str::<Value>(raw) else {
                continue;
            };
            if let Some(arr) = parsed.get("hits").and_then(Value::as_array) {
                for hit in arr {
                    let Some(key) = hit.get("key").and_then(Value::as_str) else {
                        continue;
                    };
                    let score = hit.get("score").and_then(Value::as_f64).unwrap_or(0.5);
                    let caption = hit
                        .get("alt_text")
                        .and_then(Value::as_str)
                        .unwrap_or("Matches query criteria");
                    let unused = hit.get("reference_count").and_then(Value::as_i64).unwrap_or(0) == 0;
                    if !hits.iter().any(|(existing, _, _, _)| existing == key) {
                        hits.push((key.to_owned(), caption.to_owned(), score, unused));
                    }
                }
            }
        }
    }
    let wants_unused = lower.contains("unused") || lower.contains("delete") || lower.contains("orphan");
    if wants_unused {
        hits.retain(|(_, _, _, unused)| *unused);
    }
    hits.sort_by(|a, b| b.2.total_cmp(&a.2));
    hits.truncate(8);

    let selections: Vec<Value> = hits
        .iter()
        .map(|(key, caption, score, unused)| {
            let extra = if wants_unused && *unused {
                " (unused, safe to delete)"
            } else {
                ""
            };
            json!({
                "key": key,
                "reason": format!("{caption}{extra} · {}% relevance", (score * 100.0).round() as i32)
            })
        })
        .collect();

    let answer = if selections.is_empty() {
        format!("I inspected your media library and ran semantic search for \"{query}\", but found no matching files.")
    } else {
        format!(
            "Found {} matching file{} for \"{query}\" by combining library overview, pgvector semantic similarity, and metadata checks.",
            selections.len(),
            if selections.len() == 1 { "" } else { "s" }
        )
    };
    FixtureDecision {
        text: json!({
            "answer": answer,
            "selections": selections
        })
        .to_string(),
        calls: Vec::new(),
    }
}

fn tools_already_ran(request: &Value) -> bool {
    let Some(items) = request.get("input").and_then(Value::as_array) else {
        return false;
    };
    let Some(last_user) = items
        .iter()
        .rposition(|item| item.get("role").and_then(Value::as_str) == Some("user"))
    else {
        return false;
    };
    items[last_user + 1..]
        .iter()
        .any(|item| item.get("type").and_then(Value::as_str) == Some("function_call_output"))
}

fn editor_edit_requested(text: &str) -> bool {
    requested_title(text).is_some() || !requested_sources(text).is_empty()
}

fn asks_what_to_write(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "what should i write",
        "what should we write",
        "what to write",
        "what can i write",
        "what can we write",
        "writing ideas",
        "content ideas",
        "content calendar",
        "ghostwrite",
    ]
    .iter()
    .any(|marker| lower.contains(marker))
}

fn plan_insight_tools(text: &str) -> Vec<FixtureCall> {
    let lower = text.to_ascii_lowercase();
    if !lower.contains("insight") && !asks_what_to_write(text) {
        return Vec::new();
    }
    let searching = [
        "search",
        "query",
        "find insight",
        "insights about",
        "insights on",
        "insights for",
    ]
    .iter()
    .any(|marker| lower.contains(marker));
    if searching {
        let query = insight_query(text).unwrap_or_else(|| "latest".to_owned());
        return vec![FixtureCall {
            id: "call_search_insights",
            name: "search_insights",
            arguments: insight_arguments(Some(&query), text),
        }];
    }
    vec![FixtureCall {
        id: "call_list_insights",
        name: "list_insights",
        arguments: insight_arguments(None, text),
    }]
}

fn insight_arguments(query: Option<&str>, text: &str) -> String {
    let mut args = serde_json::Map::new();
    args.insert("limit".to_owned(), json!(8));
    if let Some(query) = query {
        args.insert("query".to_owned(), json!(query));
    }
    let lower = text.to_ascii_lowercase();
    if lower.contains("unread") {
        args.insert("unread".to_owned(), json!(true));
    }
    if lower.contains("pinned") {
        args.insert("pinned".to_owned(), json!(true));
    }
    if lower.contains("unused") || lower.contains("not used") {
        args.insert("unused".to_owned(), json!(true));
    }
    if let Some(topic) = topic_phrase(text) {
        args.insert("topic".to_owned(), json!(topic));
    }
    Value::Object(args).to_string()
}

fn topic_phrase(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let markers = ["filter topic ", "in topic ", "topic "];
    let rest = markers.iter().find_map(|marker| {
        lower
            .find(marker)
            .map(|index| text[index + marker.len()..].trim())
    })?;
    let topic = rest
        .split(|character: char| matches!(character, '.' | '?' | ',' | '\n'))
        .next()?
        .trim()
        .trim_matches(|character: char| matches!(character, '"' | '\''));
    (!topic.is_empty()).then(|| topic.to_owned())
}

fn insight_query(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let markers = [
        "insights about ",
        "insights on ",
        "insights for ",
        "insight about ",
        "search insights for ",
        "query insights for ",
        "query insights about ",
    ];
    let rest = markers.iter().find_map(|marker| {
        lower
            .find(marker)
            .map(|index| text[index + marker.len()..].trim())
    })?;
    let query = rest
        .trim_matches(|character: char| matches!(character, '"' | '\'' | '.' | '?'))
        .trim();
    (!query.is_empty()).then(|| query.to_owned())
}

fn plan_editor_tools(text: &str) -> Vec<FixtureCall> {
    let mut calls = Vec::new();
    if let Some(title) = requested_title(text) {
        calls.push(FixtureCall {
            id: "call_title",
            name: "set_title",
            arguments:
                json!({"title": title, "reason": "The title is stored separately from the body."})
                    .to_string(),
        });
    }
    let sources = requested_sources(text);
    if !sources.is_empty() {
        let sources = sources
            .into_iter()
            .map(|(title, url)| json!({"id": null, "title": title, "url": url, "note": "Added from the editor request."}))
            .collect::<Vec<_>>();
        calls.push(FixtureCall {
            id: "call_sources",
            name: "update_sources",
            arguments: json!({"sources": sources, "remove_ids": []}).to_string(),
        });
    }
    calls
}

fn requested_title(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let marker = [
        "title to ",
        "rename the article to ",
        "rename it to ",
        "set title ",
    ]
    .iter()
    .find_map(|marker| lower.find(marker).map(|index| (index, marker.len())))?;
    let rest = text[marker.0 + marker.1..].trim_start();
    let title = if let Some(stripped) = rest.strip_prefix('"') {
        stripped.split('"').next().unwrap_or("").trim()
    } else if let Some(stripped) = rest.strip_prefix('\'') {
        stripped.split('\'').next().unwrap_or("").trim()
    } else {
        rest.split(" and ").next().unwrap_or(rest).trim()
    };
    let title = title
        .trim_matches(|character: char| matches!(character, '"' | '\'' | '.'))
        .trim();
    (!title.is_empty() && title.len() <= 180).then(|| title.to_owned())
}

fn requested_sources(text: &str) -> Vec<(String, String)> {
    let lower = text.to_ascii_lowercase();
    if !lower.contains("source") && !lower.contains("citation") && !lower.contains("reference") {
        return Vec::new();
    }
    let mut sources = Vec::new();
    let mut index = 0;
    while index < text.len() {
        let rest = &text[index..];
        let Some(relative) = rest.find("https://").or_else(|| rest.find("http://")) else {
            break;
        };
        let start = index + relative;
        let end = text[start..]
            .find(|character: char| {
                character.is_whitespace() || matches!(character, '"' | '\'' | ')' | ',' | '>' | ']')
            })
            .map(|offset| start + offset)
            .unwrap_or(text.len());
        let url = text[start..end].trim_end_matches('.').to_owned();
        if !url.is_empty() {
            let title = quoted_before(&text[..start]).unwrap_or_else(|| host_title(&url));
            sources.push((title, url));
        }
        index = end.max(start + 1);
    }
    if sources.is_empty()
        && let Some(title) = quoted_after_source_label(text)
    {
        sources.push((title, String::new()));
    }
    sources
}

fn quoted_before(text: &str) -> Option<String> {
    let window = text
        .chars()
        .rev()
        .take(160)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<String>();
    let (before_last, _) = window.rsplit_once('"')?;
    let (_, title) = before_last.rsplit_once('"')?;
    let title = title.trim();
    (!title.is_empty()).then(|| title.to_owned())
}

fn quoted_after_source_label(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let start = ["source titled ", "source called ", "source \""]
        .iter()
        .find_map(|marker| lower.find(marker).map(|index| index + marker.len()))?;
    let rest = text[start..].trim_start_matches('"');
    let title = rest.split(['"', '\n']).next().unwrap_or("").trim();
    (!title.is_empty() && title.len() <= 180).then(|| title.trim_matches('"').to_owned())
}

fn host_title(url: &str) -> String {
    url.trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or(url)
        .to_owned()
}

fn completed_response(decision: &FixtureDecision) -> Value {
    let output = if decision.calls.is_empty() {
        json!([{
            "type": "message",
            "id": "msg_fixture",
            "role": "assistant",
            "status": "completed",
            "content": [{"type": "output_text", "text": decision.text, "annotations": []}]
        }])
    } else {
        Value::Array(decision.calls.iter().map(function_call_item).collect())
    };
    json!({
        "id": "resp_fixture",
        "object": "response",
        "status": "completed",
        "output": output,
        "usage": {
            "input_tokens": 4,
            "output_tokens": 4,
            "input_tokens_details": {"cached_tokens": 0}
        }
    })
}

fn function_call_item(call: &FixtureCall) -> Value {
    json!({
        "type": "function_call",
        "id": format!("fc_{}", call.id),
        "call_id": call.id,
        "name": call.name,
        "arguments": call.arguments,
        "status": "completed",
    })
}

fn sse_response(decision: &FixtureDecision) -> Response<Body> {
    let mut events = Vec::new();
    if decision.calls.is_empty() {
        events.push(json!({"type": "response.output_text.delta", "delta": decision.text}));
    } else {
        for call in &decision.calls {
            let item = function_call_item(call);
            events.push(json!({"type": "response.output_item.added", "item": item}));
            events.push(json!({
                "type": "response.function_call_arguments.done",
                "item_id": format!("fc_{}", call.id),
                "arguments": call.arguments,
            }));
        }
    }
    events.push(json!({"type": "response.completed", "response": completed_response(decision)}));
    let mut stream = events
        .into_iter()
        .map(|event| format!("data: {event}"))
        .collect::<Vec<_>>()
        .join("\n\n");
    stream.push_str("\n\ndata: [DONE]\n\n");
    Response::builder()
        .header(CONTENT_TYPE, "text/event-stream")
        .body(Body::from(stream))
        .unwrap_or_else(|_| Response::new(Body::empty()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plans_title_and_sources_from_the_chat_request() {
        let request = json!({
            "input": [{
                "type": "message",
                "role": "user",
                "content": [{
                    "type": "input_text",
                    "text": "Set the title to \"RSI Is a Systems Problem\" and add a source \"GraalVM\" https://www.graalvm.org\n\n--- Document Context ---\nTitle: Old\nTitle is a separate field. Edit it with set_title."
                }]
            }]
        });
        let decision = fixture_response(&request);
        assert_eq!(decision.calls.len(), 2);
        assert_eq!(decision.calls[0].name, "set_title");
        assert!(
            decision.calls[0]
                .arguments
                .contains("RSI Is a Systems Problem")
        );
        assert_eq!(decision.calls[1].name, "update_sources");
        assert!(
            decision.calls[1]
                .arguments
                .contains("https://www.graalvm.org")
        );
        assert!(decision.calls[1].arguments.contains("GraalVM"));
    }

    #[test]
    fn document_context_does_not_trigger_editor_tools() {
        let request = json!({
            "input": "Tighten the intro\n\n--- Document Context ---\nTitle: Old\nTitle is a separate field. Edit it with set_title. Sources are separate objects."
        });
        let decision = fixture_response(&request);
        assert!(decision.calls.is_empty());
        assert!(decision.text.starts_with("Fixture response:"));
    }

    #[test]
    fn confirms_after_the_editor_tools_have_run() {
        let request = json!({
            "input": [
                {
                    "type": "message",
                    "role": "user",
                    "content": [{
                        "type": "input_text",
                        "text": "Set the title to \"RSI Is a Systems Problem\"\n\n--- Document Context ---\nTitle: Old"
                    }]
                },
                {"type": "function_call_output", "call_id": "call_title", "output": "{}"}
            ]
        });
        let decision = fixture_response(&request);
        assert!(decision.calls.is_empty());
        assert!(decision.text.contains("outside the body"));
    }

    #[test]
    fn a_later_request_still_edits_after_an_earlier_tool_turn() {
        let request = json!({
            "input": [
                {
                    "type": "message",
                    "role": "user",
                    "content": [{"type": "input_text", "text": "Set the title to \"First\"\n\n--- Document Context ---\nTitle: Old"}]
                },
                {"type": "function_call_output", "call_id": "call_title", "output": "{}"},
                {
                    "type": "message",
                    "role": "user",
                    "content": [{"type": "input_text", "text": "Set the title to \"Second Title\" and add a source \"OpenJDK\" https://openjdk.org\n\n--- Document Context ---\nTitle: First"}]
                }
            ]
        });
        let decision = fixture_response(&request);
        assert_eq!(decision.calls.len(), 2);
        assert!(decision.calls[0].arguments.contains("Second Title"));
        assert!(decision.calls[1].arguments.contains("https://openjdk.org"));
    }

    #[test]
    fn reads_latest_insights_and_queries_them() {
        let latest = fixture_response(&json!({
            "input": "Can you read our latest insights?"
        }));
        assert_eq!(latest.calls.len(), 1);
        assert_eq!(latest.calls[0].name, "list_insights");

        let searched = fixture_response(&json!({
            "input": "Search insights for systems design"
        }));
        assert_eq!(searched.calls.len(), 1);
        assert_eq!(searched.calls[0].name, "search_insights");
        assert!(searched.calls[0].arguments.contains("systems design"));

        let followed = fixture_response(&json!({
            "input": [
                {
                    "type": "message",
                    "role": "user",
                    "content": [{"type": "input_text", "text": "Can you read our latest insights?"}]
                },
                {"type": "function_call_output", "call_id": "call_list_insights", "output": "{}"}
            ]
        }));
        assert!(followed.calls.is_empty());
        assert!(followed.text.contains("I read your insights"));

        let ideas = fixture_response(&json!({
            "input": "What should we write this month?"
        }));
        assert_eq!(ideas.calls.len(), 1);
        assert_eq!(ideas.calls[0].name, "list_insights");

        let filtered = fixture_response(&json!({
            "input": "Search unread insights for systems design in topic Health"
        }));
        assert_eq!(filtered.calls[0].name, "search_insights");
        assert!(filtered.calls[0].arguments.contains("systems design"));
        assert!(filtered.calls[0].arguments.contains("\"unread\":true"));
        assert!(filtered.calls[0].arguments.contains("Health"));
    }

    #[test]
    fn insight_models_return_a_briefing() {
        for model in ["openai/gpt-oss-120b", "gpt-6-luna"] {
            let decision = fixture_response(&json!({"model": model, "input": "brief the tracker"}));
            assert!(decision.calls.is_empty(), "{model}");
            assert!(decision.text.contains("Fixture insight"), "{model}");
            assert!(decision.text.contains("First fixture takeaway"), "{model}");
        }
    }
}
