pub(super) fn resumed_size(
    response: &reqwest::Response,
    offset: u64,
    expected: Option<u64>,
) -> Option<u64> {
    if offset == 0 {
        return None;
    }
    let value = response
        .headers()
        .get(reqwest::header::CONTENT_RANGE)?
        .to_str()
        .ok()?;
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    let (start, end, total) = (
        start.parse::<u64>().ok()?,
        end.parse::<u64>().ok()?,
        total.parse::<u64>().ok()?,
    );
    if start != offset
        || end < start
        || end.checked_add(1)? != total
        || expected.is_some_and(|size| size != total)
    {
        return None;
    }
    if response
        .content_length()
        .is_some_and(|length| length != total - start)
    {
        return None;
    }
    Some(total)
}
