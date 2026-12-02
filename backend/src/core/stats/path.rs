pub fn article_key_from_path(path: &str) -> Option<&str> {
    let path = path.split(['?', '#']).next().unwrap_or(path);
    let mut parts = path.split('/').filter(|part| !part.is_empty());
    if parts.next() != Some("blog") {
        return None;
    }
    let slug = parts.next()?;
    if parts.next().is_some() || slug == "new" {
        return None;
    }
    Some(slug)
}

#[cfg(test)]
mod tests {
    use super::article_key_from_path;

    #[test]
    fn reads_a_public_article_path() {
        assert_eq!(
            article_key_from_path("/blog/verification-note"),
            Some("verification-note")
        );
        assert_eq!(
            article_key_from_path("/blog/verification-note/?ref=slack"),
            Some("verification-note")
        );
        assert_eq!(
            article_key_from_path("/blog/eadf019d-310e-495d-b31e-70096a457eea"),
            Some("eadf019d-310e-495d-b31e-70096a457eea")
        );
    }

    #[test]
    fn ignores_other_routes() {
        assert_eq!(article_key_from_path("/blog"), None);
        assert_eq!(article_key_from_path("/blog/new"), None);
        assert_eq!(article_key_from_path("/dashboard/blog/edit/note"), None);
        assert_eq!(article_key_from_path("/about"), None);
    }
}
