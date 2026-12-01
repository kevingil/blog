pub fn zone_point(zone: &str) -> Option<(f64, f64, &'static str)> {
    let zone = zone.trim();
    if zone.len() > 64
        || !zone
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '/' | '_' | '-' | '+'))
    {
        return None;
    }
    Some(match zone {
        "America/Los_Angeles" => (34.05, -118.24, "Los Angeles"),
        "America/Vancouver" => (49.28, -123.12, "Vancouver"),
        "America/Tijuana" => (32.51, -117.04, "Tijuana"),
        "America/Denver" => (39.74, -104.99, "Denver"),
        "America/Phoenix" => (33.45, -112.07, "Phoenix"),
        "America/Chicago" => (41.88, -87.63, "Chicago"),
        "America/Mexico_City" => (19.43, -99.13, "Mexico City"),
        "America/New_York" => (40.71, -74.01, "New York"),
        "America/Toronto" => (43.65, -79.38, "Toronto"),
        "America/Sao_Paulo" => (-23.55, -46.63, "São Paulo"),
        "America/Argentina/Buenos_Aires" => (-34.60, -58.38, "Buenos Aires"),
        "Europe/London" => (51.51, -0.13, "London"),
        "Europe/Dublin" => (53.35, -6.26, "Dublin"),
        "Europe/Lisbon" => (38.72, -9.14, "Lisbon"),
        "Europe/Paris" => (48.86, 2.35, "Paris"),
        "Europe/Berlin" => (52.52, 13.40, "Berlin"),
        "Europe/Madrid" => (40.42, -3.70, "Madrid"),
        "Europe/Rome" => (41.90, 12.50, "Rome"),
        "Europe/Amsterdam" => (52.37, 4.90, "Amsterdam"),
        "Europe/Stockholm" => (59.33, 18.07, "Stockholm"),
        "Europe/Helsinki" => (60.17, 24.94, "Helsinki"),
        "Europe/Athens" => (37.98, 23.73, "Athens"),
        "Europe/Moscow" => (55.76, 37.62, "Moscow"),
        "Europe/Istanbul" => (41.01, 28.98, "Istanbul"),
        "Africa/Cairo" => (30.04, 31.24, "Cairo"),
        "Africa/Lagos" => (6.52, 3.38, "Lagos"),
        "Africa/Johannesburg" => (-26.20, 28.05, "Johannesburg"),
        "Asia/Dubai" => (25.20, 55.27, "Dubai"),
        "Asia/Kolkata" | "Asia/Calcutta" => (19.08, 72.88, "Mumbai"),
        "Asia/Bangkok" => (13.76, 100.50, "Bangkok"),
        "Asia/Jakarta" => (-6.21, 106.85, "Jakarta"),
        "Asia/Singapore" => (1.35, 103.82, "Singapore"),
        "Asia/Hong_Kong" => (22.32, 114.17, "Hong Kong"),
        "Asia/Shanghai" => (31.23, 121.47, "Shanghai"),
        "Asia/Taipei" => (25.03, 121.57, "Taipei"),
        "Asia/Tokyo" => (35.68, 139.69, "Tokyo"),
        "Asia/Seoul" => (37.57, 126.98, "Seoul"),
        "Australia/Sydney" => (-33.87, 151.21, "Sydney"),
        "Australia/Melbourne" => (-37.81, 144.96, "Melbourne"),
        "Pacific/Auckland" => (-36.85, 174.76, "Auckland"),
        "Pacific/Honolulu" => (21.31, -157.86, "Honolulu"),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::zone_point;

    #[test]
    fn maps_a_known_zone_and_rejects_noise() {
        assert_eq!(
            zone_point(" America/Los_Angeles "),
            Some((34.05, -118.24, "Los Angeles"))
        );
        assert_eq!(zone_point("Europe/Helsinki").map(|point| point.2), Some("Helsinki"));
        assert_eq!(zone_point("UTC"), None);
        assert_eq!(zone_point("America/Los_Angeles;drop"), None);
    }
}
