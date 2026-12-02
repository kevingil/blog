use chrono::{DateTime, Duration, NaiveDate, Timelike, Utc};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CountPoint {
    pub at: DateTime<Utc>,
    pub opens: i64,
    pub readers: i64,
}

pub fn fill_hours(end: DateTime<Utc>, rows: &[(DateTime<Utc>, i64, i64)]) -> Vec<CountPoint> {
    let end = end
        .with_minute(0)
        .and_then(|value| value.with_second(0))
        .and_then(|value| value.with_nanosecond(0))
        .unwrap_or(end);
    let start = end - Duration::hours(23);
    (0..24)
        .map(|offset| {
            let at = start + Duration::hours(offset);
            let (opens, readers) = rows
                .iter()
                .find(|(stamp, _, _)| hour_bucket(*stamp) == at)
                .map(|(_, opens, readers)| (*opens, *readers))
                .unwrap_or((0, 0));
            CountPoint { at, opens, readers }
        })
        .collect()
}

pub fn fill_days(today: NaiveDate, rows: &[(NaiveDate, i64, i64)]) -> Vec<(NaiveDate, i64, i64)> {
    (0..14)
        .map(|offset| {
            let day = today - Duration::days(13 - offset);
            let (opens, readers) = rows
                .iter()
                .find(|(stamp, _, _)| *stamp == day)
                .map(|(_, opens, readers)| (*opens, *readers))
                .unwrap_or((0, 0));
            (day, opens, readers)
        })
        .collect()
}

fn hour_bucket(stamp: DateTime<Utc>) -> DateTime<Utc> {
    stamp
        .with_minute(0)
        .and_then(|value| value.with_second(0))
        .and_then(|value| value.with_nanosecond(0))
        .unwrap_or(stamp)
}

#[cfg(test)]
mod tests {
    use chrono::{TimeZone, Utc};

    use super::{fill_days, fill_hours};

    #[test]
    fn hours_cover_a_full_day_and_keep_known_counts() {
        let end = Utc.with_ymd_and_hms(2026, 12, 1, 15, 42, 0).unwrap();
        let hit = Utc.with_ymd_and_hms(2026, 12, 1, 15, 10, 0).unwrap();
        let points = fill_hours(end, &[(hit, 4, 2)]);
        assert_eq!(points.len(), 24);
        assert_eq!(points[23].opens, 4);
        assert_eq!(points[23].readers, 2);
        assert_eq!(points[0].opens, 0);
    }

    #[test]
    fn days_cover_two_weeks() {
        let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
        let days = fill_days(today, &[(today, 3, 1)]);
        assert_eq!(days.len(), 14);
        assert_eq!(days[13], (today, 3, 1));
        assert_eq!(days[0].1, 0);
    }
}
