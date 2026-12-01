/// Identity of an article source. Scheme, host, and path are compared without
/// case, fragments are dropped, and a trailing slash does not make a new source.
pub fn source_url_key(url: &str) -> Option<String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return None;
    }
    let without_fragment = trimmed.split('#').next().unwrap_or(trimmed);
    let bare = without_fragment.trim_end_matches('/');
    let key = bare.to_ascii_lowercase();
    if key.is_empty() { None } else { Some(key) }
}

#[cfg(test)]
mod tests {
    use super::source_url_key;

    #[test]
    fn folds_case_fragment_and_trailing_slash() {
        assert_eq!(
            source_url_key(" https://Example.com/one/ "),
            source_url_key("https://example.com/ONE")
        );
        assert_eq!(
            source_url_key("https://example.com/one#section"),
            source_url_key("https://example.com/one")
        );
        assert_eq!(source_url_key("   "), None);
    }
}
