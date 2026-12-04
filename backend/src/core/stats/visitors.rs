use crate::error::AppError;

const DEFAULT_LIMIT: i64 = 25;
const MAX_LIMIT: i64 = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VisitorSort {
    Visits,
    Days,
    FirstSeen,
    LastSeen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SortDirection {
    Asc,
    Desc,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VisitorListRequest {
    pub sort: VisitorSort,
    pub direction: SortDirection,
    pub page: i64,
    pub limit: i64,
    pub offset: i64,
}

impl VisitorSort {
    pub fn order_by(self, direction: SortDirection) -> &'static str {
        match (self, direction) {
            (Self::Visits, SortDirection::Desc) => "visits DESC, last_seen DESC, id ASC",
            (Self::Visits, SortDirection::Asc) => "visits ASC, last_seen ASC, id ASC",
            (Self::Days, SortDirection::Desc) => "days DESC, visits DESC, id ASC",
            (Self::Days, SortDirection::Asc) => "days ASC, visits ASC, id ASC",
            (Self::FirstSeen, SortDirection::Desc) => "first_seen DESC, id ASC",
            (Self::FirstSeen, SortDirection::Asc) => "first_seen ASC, id ASC",
            (Self::LastSeen, SortDirection::Desc) => "last_seen DESC, id ASC",
            (Self::LastSeen, SortDirection::Asc) => "last_seen ASC, id ASC",
        }
    }
}

impl VisitorListRequest {
    pub fn parse(
        page: Option<i64>,
        limit: Option<i64>,
        sort: Option<&str>,
        order: Option<&str>,
    ) -> Result<Self, AppError> {
        let page = page.unwrap_or(1);
        if page < 1 {
            return Err(AppError::InvalidInput("page must be at least 1".to_owned()));
        }
        let limit = limit.unwrap_or(DEFAULT_LIMIT);
        if !(1..=MAX_LIMIT).contains(&limit) {
            return Err(AppError::InvalidInput(format!(
                "limit must be from 1 to {MAX_LIMIT}"
            )));
        }
        let offset = (page - 1)
            .checked_mul(limit)
            .ok_or_else(|| AppError::InvalidInput("page is too large".to_owned()))?;
        Ok(Self {
            sort: parse_sort(sort)?,
            direction: parse_direction(order)?,
            page,
            limit,
            offset,
        })
    }
}

fn parse_sort(value: Option<&str>) -> Result<VisitorSort, AppError> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(VisitorSort::Visits),
        Some("visits") => Ok(VisitorSort::Visits),
        Some("days") => Ok(VisitorSort::Days),
        Some("first_seen") => Ok(VisitorSort::FirstSeen),
        Some("last_seen") => Ok(VisitorSort::LastSeen),
        Some(_) => Err(AppError::InvalidInput(
            "sort must be visits, days, first_seen, or last_seen".to_owned(),
        )),
    }
}

fn parse_direction(value: Option<&str>) -> Result<SortDirection, AppError> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        None | Some("desc") => Ok(SortDirection::Desc),
        Some("asc") => Ok(SortDirection::Asc),
        Some(_) => Err(AppError::InvalidInput(
            "order must be asc or desc".to_owned(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::{SortDirection, VisitorListRequest, VisitorSort};

    #[test]
    fn defaults_to_top_visitors() {
        let request = VisitorListRequest::parse(None, None, None, None).expect("default query");
        assert_eq!(request.sort, VisitorSort::Visits);
        assert_eq!(request.direction, SortDirection::Desc);
        assert_eq!(request.page, 1);
        assert_eq!(request.limit, 25);
        assert_eq!(request.offset, 0);
        assert_eq!(
            request.sort.order_by(request.direction),
            "visits DESC, last_seen DESC, id ASC"
        );
    }

    #[test]
    fn repeat_visitors_sort_by_distinct_days() {
        let request = VisitorListRequest::parse(Some(2), Some(10), Some("days"), Some("asc"))
            .expect("days query");
        assert_eq!(request.sort, VisitorSort::Days);
        assert_eq!(request.direction, SortDirection::Asc);
        assert_eq!(request.offset, 10);
        assert_eq!(
            request.sort.order_by(request.direction),
            "days ASC, visits ASC, id ASC"
        );
    }

    #[test]
    fn rejects_unknown_sort_and_bad_paging() {
        assert!(VisitorListRequest::parse(None, None, Some("country"), None).is_err());
        assert!(VisitorListRequest::parse(Some(0), None, None, None).is_err());
        assert!(VisitorListRequest::parse(None, Some(0), None, None).is_err());
        assert!(VisitorListRequest::parse(None, Some(101), None, None).is_err());
        assert!(VisitorListRequest::parse(None, None, None, Some("sideways")).is_err());
    }
}
