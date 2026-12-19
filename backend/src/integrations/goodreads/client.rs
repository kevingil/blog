use std::collections::BTreeMap;
use std::time::Duration;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use reqwest::Client;

use crate::{
    core::book::{GoodreadsBookEntry, GoodreadsFeedClient},
    error::AppError,
};

#[derive(Clone)]
pub struct GoodreadsHttpClient {
    http: Client,
}

impl GoodreadsHttpClient {
    pub fn new() -> Result<Self, AppError> {
        let http = Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent("kevingil-blog/1.0 (+https://kevingil.com)")
            .build()
            .map_err(|error| AppError::internal(format!("failed to build goodreads http client: {error}")))?;
        Ok(Self { http })
    }
}

#[async_trait]
impl GoodreadsFeedClient for GoodreadsHttpClient {
    async fn fetch_shelf_books(
        &self,
        profile_url: &str,
    ) -> Result<Vec<GoodreadsBookEntry>, AppError> {
        let feed_urls = resolve_goodreads_rss_urls(profile_url)?;
        let mut by_id: BTreeMap<String, GoodreadsBookEntry> = BTreeMap::new();

        for (shelf_hint, url) in feed_urls {
            let response = self.http.get(&url).send().await.map_err(|error| {
                AppError::External(format!("failed to fetch Goodreads RSS feed: {error}"))
            })?;
            if !response.status().is_success() {
                return Err(AppError::External(format!(
                    "Goodreads RSS feed returned HTTP {}",
                    response.status()
                )));
            }
            let body = response.text().await.map_err(|error| {
                AppError::External(format!("failed to read Goodreads RSS body: {error}"))
            })?;
            for entry in parse_goodreads_rss(&body, shelf_hint) {
                by_id
                    .entry(entry.goodreads_book_id.clone())
                    .and_modify(|existing| {
                        // Prefer currently-reading over read, and read over to-read, and merge favorites.
                        if shelf_priority(&entry.shelf) > shelf_priority(&existing.shelf) {
                            existing.shelf = entry.shelf.clone();
                        }
                        if entry.is_favorite_shelf {
                            existing.is_favorite_shelf = true;
                        }
                        if existing.rating.is_none() && entry.rating.is_some() {
                            existing.rating = entry.rating;
                        }
                        if existing.read_at.is_none() && entry.read_at.is_some() {
                            existing.read_at = entry.read_at;
                        }
                        if existing.goodreads_review.is_empty() && !entry.goodreads_review.is_empty() {
                            existing.goodreads_review = entry.goodreads_review.clone();
                        }
                    })
                    .or_insert(entry);
            }
        }

        Ok(by_id.into_values().collect())
    }
}

fn shelf_priority(shelf: &str) -> u8 {
    match shelf {
        "currently-reading" => 3,
        "read" => 2,
        _ => 1,
    }
}

/// Validates a public Goodreads profile link, shelf link, RSS URL, or numeric user ID
/// and returns the Goodreads public RSS feed URL(s) to sync.
pub fn resolve_goodreads_rss_urls(
    input: &str,
) -> Result<Vec<(Option<&'static str>, String)>, AppError> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "Goodreads profile URL is required".to_owned(),
        ));
    }

    // Raw numeric Goodreads user ID.
    if trimmed.chars().all(|c| c.is_ascii_digit()) && !trimmed.is_empty() {
        return Ok(user_id_feeds(trimmed));
    }

    let parsed = reqwest::Url::parse(trimmed).map_err(|_| {
        AppError::InvalidInput(
            "Enter a valid public Goodreads profile URL (e.g. https://www.goodreads.com/user/show/12345-name)".to_owned(),
        )
    })?;

    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(AppError::InvalidInput(
            "Goodreads URL must use http or https".to_owned(),
        ));
    }

    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if host != "goodreads.com" && host != "www.goodreads.com" {
        return Err(AppError::InvalidInput(
            "URL must be on goodreads.com".to_owned(),
        ));
    }

    let path = parsed.path();
    // Direct RSS feed URL already supplied by the user.
    if path.starts_with("/review/list_rss/") {
        return Ok(vec![(None, trimmed.to_owned())]);
    }

    // Extract leading numeric user ID from `/user/show/<id>...` or `/review/list/<id>...`.
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let candidate = match segments.as_slice() {
        ["user", "show", slug, ..] | ["review", "list", slug, ..] => Some(*slug),
        _ => None,
    };

    if let Some(slug) = candidate {
        let digits: String = slug.chars().take_while(|c| c.is_ascii_digit()).collect();
        if !digits.is_empty() {
            return Ok(user_id_feeds(&digits));
        }
    }

    Err(AppError::InvalidInput(
        "Could not find a Goodreads user ID in that URL. Paste your profile URL like https://www.goodreads.com/user/show/12345-name or an RSS feed URL.".to_owned(),
    ))
}

fn user_id_feeds(user_id: &str) -> Vec<(Option<&'static str>, String)> {
    vec![
        (
            Some("currently-reading"),
            format!("https://www.goodreads.com/review/list_rss/{user_id}?shelf=currently-reading&per_page=100"),
        ),
        (
            Some("read"),
            format!("https://www.goodreads.com/review/list_rss/{user_id}?shelf=read&per_page=100"),
        ),
    ]
}

/// Parses Goodreads shelf RSS XML into structured book entries without panicking on malformed input.
pub fn parse_goodreads_rss(xml: &str, shelf_hint: Option<&str>) -> Vec<GoodreadsBookEntry> {
    let mut entries = Vec::new();
    let mut rest = xml;

    while let Some(item_start) = rest.find("<item>") {
        let after_start = &rest[item_start + 6..];
        let Some(item_end) = after_start.find("</item>") else {
            break;
        };
        let block = &after_start[..item_end];
        rest = &after_start[item_end + 7..];

        let title = extract_tag(block, "title").unwrap_or_default();
        if title.is_empty() {
            continue;
        }
        let book_id = extract_tag(block, "book_id")
            .filter(|v| !v.is_empty())
            .or_else(|| extract_tag(block, "guid").filter(|v| !v.is_empty()))
            .unwrap_or_else(|| title.clone());
        let author = extract_tag(block, "author_name").unwrap_or_default();
        let isbn = extract_tag(block, "isbn").filter(|v| !v.is_empty());

        let raw_cover = extract_tag(block, "book_large_image_url")
            .filter(|v| !v.is_empty())
            .or_else(|| extract_tag(block, "book_medium_image_url").filter(|v| !v.is_empty()))
            .or_else(|| extract_tag(block, "book_image_url").filter(|v| !v.is_empty()))
            .unwrap_or_default();
        let cover_url = upgrade_cover_url(&raw_cover);

        let goodreads_url = if book_id.chars().all(|c| c.is_ascii_digit()) {
            format!("https://www.goodreads.com/book/show/{book_id}")
        } else {
            extract_tag(block, "link").unwrap_or_default()
        };

        let raw_shelves = extract_tag(block, "user_shelves").unwrap_or_default();
        let shelf_tokens: Vec<String> = raw_shelves
            .split(',')
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .collect();
        let is_favorite_shelf = shelf_tokens
            .iter()
            .any(|s| s == "favorites" || s == "favorite" || s == "favourites" || s == "all-time-favorites");

        let shelf = if shelf_tokens.iter().any(|s| s == "currently-reading") {
            "currently-reading".to_owned()
        } else if shelf_tokens.iter().any(|s| s == "to-read") {
            "to-read".to_owned()
        } else if let Some(hint) = shelf_hint {
            hint.to_owned()
        } else {
            "read".to_owned()
        };

        let rating = extract_tag(block, "user_rating")
            .and_then(|v| v.parse::<i16>().ok())
            .filter(|&r| (1..=5).contains(&r));

        let read_at = extract_tag(block, "user_read_at")
            .and_then(|v| parse_rfc2822_utc(&v))
            .or_else(|| extract_tag(block, "user_date_added").and_then(|v| parse_rfc2822_utc(&v)));

        let goodreads_review = extract_tag(block, "user_review")
            .map(|v| strip_html_to_text(&v))
            .unwrap_or_default();

        entries.push(GoodreadsBookEntry {
            goodreads_book_id: book_id,
            title,
            author,
            isbn,
            cover_url,
            goodreads_url,
            shelf,
            rating,
            read_at,
            goodreads_review,
            is_favorite_shelf,
        });
    }

    entries
}

fn extract_tag(block: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = block.find(&open)? + open.len();
    let end = block[start..].find(&close)? + start;
    let raw = block[start..end].trim();
    let unwrapped = if let Some(inner) = raw.strip_prefix("<![CDATA[") {
        inner.strip_suffix("]]>").unwrap_or(inner)
    } else {
        raw
    };
    let decoded = decode_xml_entities(unwrapped.trim());
    Some(decoded)
}

fn decode_xml_entities(value: &str) -> String {
    value
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
}

fn strip_html_to_text(html: &str) -> String {
    let with_breaks = html
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("<br>", "\n")
        .replace("</p>", "\n\n");
    let mut out = String::with_capacity(with_breaks.len());
    let mut in_tag = false;
    for ch in with_breaks.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    decode_xml_entities(&out).trim().to_owned()
}

fn parse_rfc2822_utc(raw: &str) -> Option<DateTime<Utc>> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    DateTime::parse_from_rfc2822(trimmed)
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

/// Upgrades small Goodreads thumbnail suffixes (`._SX50_`, `._SY75_`, `._SX98_`)
/// to crisp larger cover images when possible.
fn upgrade_cover_url(url: &str) -> String {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.contains("nophoto") {
        return String::new();
    }
    for suffix in ["._SX50_", "._SY75_", "._SX98_", "._SY160_"] {
        if trimmed.contains(suffix) {
            return trimmed.replace(suffix, "._SY475_");
        }
    }
    trimmed.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_profile_url_and_rejects_other_hosts() {
        let urls = resolve_goodreads_rss_urls("https://www.goodreads.com/user/show/123456-kevin-gil")
            .unwrap_or_default();
        assert_eq!(urls.len(), 2);
        assert!(urls[0].1.contains("/review/list_rss/123456?shelf=currently-reading"));
        assert!(urls[1].1.contains("/review/list_rss/123456?shelf=read"));

        let direct = resolve_goodreads_rss_urls("https://www.goodreads.com/review/list_rss/999?shelf=all")
            .unwrap_or_default();
        assert_eq!(direct.len(), 1);
        assert_eq!(direct[0].1, "https://www.goodreads.com/review/list_rss/999?shelf=all");

        assert!(resolve_goodreads_rss_urls("https://example.com/user/show/123").is_err());
        assert!(resolve_goodreads_rss_urls("http://169.254.169.254/latest").is_err());
    }

    #[test]
    fn parses_goodreads_rss_items_with_cdata_and_reviews() {
        let sample = r#"
        <rss><channel>
          <item>
            <book_id>20518872</book_id>
            <title><![CDATA[The Three-Body Problem]]></title>
            <author_name>Cixin Liu</author_name>
            <isbn>0765382032</isbn>
            <book_large_image_url><![CDATA[https://i.gr-assets.com/images/S/book._SX98_.jpg]]></book_large_image_url>
            <user_shelves>favorites, sci-fi</user_shelves>
            <user_rating>5</user_rating>
            <user_read_at>Sat, 15 Nov 2025 00:00:00 -0800</user_read_at>
            <user_review><![CDATA[Astounding scale.<br/>Hard sci-fi at its best &amp; boldest.]]></user_review>
          </item>
          <item>
            <book_id>40961427</book_id>
            <title><![CDATA[1984]]></title>
            <author_name>George Orwell</author_name>
            <book_image_url><![CDATA[https://s.gr-assets.com/assets/nophoto/book/111x148.png]]></book_image_url>
            <user_shelves>currently-reading</user_shelves>
            <user_rating>0</user_rating>
            <user_review><![CDATA[]]></user_review>
          </item>
        </channel></rss>
        "#;

        let books = parse_goodreads_rss(sample, Some("read"));
        assert_eq!(books.len(), 2);

        assert_eq!(books[0].goodreads_book_id, "20518872");
        assert_eq!(books[0].title, "The Three-Body Problem");
        assert_eq!(books[0].author, "Cixin Liu");
        assert_eq!(books[0].cover_url, "https://i.gr-assets.com/images/S/book._SY475_.jpg");
        assert_eq!(books[0].shelf, "read");
        assert!(books[0].is_favorite_shelf);
        assert_eq!(books[0].rating, Some(5));
        assert!(books[0].read_at.is_some());
        assert_eq!(books[0].goodreads_review, "Astounding scale.\nHard sci-fi at its best & boldest.");

        assert_eq!(books[1].shelf, "currently-reading");
        assert_eq!(books[1].rating, None);
        assert_eq!(books[1].cover_url, "");
    }
}
