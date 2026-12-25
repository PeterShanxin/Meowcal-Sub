//! A transfer that goes on from what another source or an earlier try left.
use super::*;

const HALF: usize = PACKAGE_SIZE / 2;

/// A source that sends the first half and then stops answering.
async fn half_then_down() -> Url {
    serve(|index, _| match index {
        0 => whole(&package(), HALF),
        _ => status("503 Service Unavailable"),
    })
    .await
    .0
}

fn started(event: Option<&DownloadEvent>) -> (Option<u64>, u64) {
    match event {
        Some(DownloadEvent::Started {
            content_length,
            received,
        }) => (*content_length, *received),
        other => panic!("expected Started, got {other:?}"),
    }
}

#[tokio::test]
async fn another_source_goes_on_from_the_part_that_arrived() {
    let mut partial = Partial::default();
    let first = half_then_down().await;
    let (failed, events) = go_on(&first, &mut partial).await;
    assert!(matches!(failed, Err(TransferError::GaveUp { .. })));
    assert_eq!(started(events.last()).1, HALF as u64);

    let (second, requests) =
        serve(|_, request| rest(&package(), range_start(request).expect("a range"))).await;
    let (result, events) = go_on(&second, &mut partial).await;

    assert_eq!(result.unwrap(), package());
    let size = PACKAGE_SIZE as u64;
    assert_eq!(started(events.first()), (Some(size), HALF as u64));
    assert_eq!(received(&events), PACKAGE_SIZE - HALF);
    assert_eq!(events.last(), Some(&DownloadEvent::Finished));
    let requests = requests.lock().unwrap();
    assert_eq!(requests.len(), 1);
    // The first source's tag says nothing about the second source's file.
    assert!(!requests[0].to_ascii_lowercase().contains("if-range"));
}

#[tokio::test]
async fn a_later_try_goes_on_at_the_same_source() {
    let (url, requests) = serve(|index, request| match (index, range_start(request)) {
        (0, _) => whole(&package(), HALF),
        (1..=3, _) => status("503 Service Unavailable"),
        (_, Some(start)) => rest(&package(), start),
        _ => status("500 Internal Server Error"),
    })
    .await;
    let mut partial = Partial::default();
    assert!(go_on(&url, &mut partial).await.0.is_err());

    assert_eq!(go_on(&url, &mut partial).await.0.unwrap(), package());
    let requests = requests.lock().unwrap();
    assert_eq!(requests.len(), 5);
    assert!(requests[4].to_ascii_lowercase().contains("if-range"));
}

#[tokio::test]
async fn a_source_without_ranges_starts_from_zero() {
    let mut partial = Partial::default();
    let _ = go_on(&half_then_down().await, &mut partial).await;
    let (url, _) = serve(|_, _| whole(&package(), PACKAGE_SIZE)).await;

    let (result, events) = go_on(&url, &mut partial).await;

    assert_eq!(result.unwrap(), package());
    assert_eq!(started(events.get(1)), (Some(PACKAGE_SIZE as u64), 0));
    assert_eq!(received(&events), PACKAGE_SIZE);
}

#[tokio::test]
async fn a_file_of_another_size_does_not_continue_the_part() {
    let mut partial = Partial::default();
    let _ = go_on(&half_then_down().await, &mut partial).await;
    let (url, requests) = serve(|index, request| match index {
        0 => {
            let longer = [package(), vec![0]].concat();
            rest(&longer, range_start(request).expect("a range"))
        }
        _ => whole(&package(), PACKAGE_SIZE),
    })
    .await;

    assert_eq!(go_on(&url, &mut partial).await.0.unwrap(), package());
    assert_eq!(range_start(&requests.lock().unwrap()[1]), None);
}

#[tokio::test]
async fn a_joined_package_that_fails_its_check_is_fetched_again_whole() {
    let mut partial = Partial::default();
    let _ = go_on(&half_then_down().await, &mut partial).await;
    let (url, requests) = serve(|_, request| match range_start(request) {
        // The right size and the wrong bytes.
        Some(start) => rest(&vec![7; PACKAGE_SIZE], start),
        None => whole(&package(), PACKAGE_SIZE),
    })
    .await;

    let (result, events) = go_on(&url, &mut partial).await;

    assert_eq!(result.unwrap(), package());
    assert_eq!(requests.lock().unwrap().len(), 2);
    let finished = events
        .iter()
        .filter(|event| matches!(event, DownloadEvent::Finished));
    assert_eq!(finished.count(), 1);
}

#[tokio::test]
async fn a_package_that_fails_its_check_is_neither_returned_nor_kept() {
    let (url, requests) = serve(|_, _| whole(&vec![7; PACKAGE_SIZE], PACKAGE_SIZE)).await;
    let mut partial = Partial::default();

    let (result, events) = go_on(&url, &mut partial).await;

    assert_eq!(result, Err(TransferError::Unverified));
    assert_eq!(started(events.last()), (None, 0));
    assert!(partial.bytes.is_empty());
    assert_eq!(requests.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn a_restart_that_fails_early_does_not_cost_the_longer_part() {
    let mut partial = Partial::default();
    let _ = go_on(&half_then_down().await, &mut partial).await;
    let (url, _) = serve(|index, _| match index {
        0 => whole(&package(), 100),
        1 => status("416 Range Not Satisfiable"),
        _ => status("503 Service Unavailable"),
    })
    .await;

    let (failed, events) = go_on(&url, &mut partial).await;

    assert!(failed.is_err());
    assert_eq!(
        started(events.last()),
        (Some(PACKAGE_SIZE as u64), HALF as u64)
    );
}

#[tokio::test]
async fn a_whole_file_that_fails_its_check_is_not_fetched_twice() {
    let mut partial = Partial::default();
    let _ = go_on(&half_then_down().await, &mut partial).await;
    let (url, requests) = serve(|_, _| whole(&vec![7; PACKAGE_SIZE], PACKAGE_SIZE)).await;

    let (result, events) = go_on(&url, &mut partial).await;

    assert_eq!(result, Err(TransferError::Unverified));
    assert_eq!(requests.lock().unwrap().len(), 1);
    assert_eq!(started(events.last()), (None, 0));
    assert!(partial.bytes.is_empty());
}
