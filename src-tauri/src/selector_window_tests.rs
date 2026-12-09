use super::*;

fn decode_png(png_bytes: &[u8]) -> (Vec<u8>, u32, u32) {
    let decoder = png::Decoder::new(std::io::Cursor::new(png_bytes));
    let mut reader = decoder.read_info().expect("png header");
    let mut pixels = vec![0u8; reader.output_buffer_size().expect("png output buffer size")];
    let info = reader.next_frame(&mut pixels).expect("png frame");
    pixels.truncate(info.buffer_size());

    (pixels, info.width, info.height)
}

/// The capture backends hand back BGRA to match the Windows APIs; a PNG that
/// keeps that order renders with red and blue swapped. The alpha byte is
/// dropped, so the snapshot is opaque whatever value the backend left there.
#[test]
fn bgra_capture_bytes_are_written_as_opaque_rgb() {
    // A red pixel with alpha 255 and a blue pixel with alpha 0, in BGRA.
    let capture = CaptureResult::new(vec![0, 0, 255, 255, 255, 0, 0, 0], 2, 1);

    let png = encode_snapshot(capture).expect("encode");
    let (pixels, width, height) = decode_png(&png);

    assert_eq!((width, height), (2, 1));
    assert_eq!(pixels, vec![255, 0, 0, 0, 0, 255]);
}

#[test]
fn a_frame_smaller_than_its_declared_size_is_refused_rather_than_encoded() {
    // Two pixels of data described as a 2x2 frame.
    let capture = CaptureResult::new(vec![0; 8], 2, 2);

    let error = match encode_snapshot(capture) {
        Err(error) => error,
        Ok(_) => panic!("a short frame should not encode"),
    };

    assert!(
        error.starts_with("PNG encoding failed:"),
        "unexpected error: {error}"
    );
}

/// The IPC payload names where to load the image; the PNG itself never
/// crosses IPC.
#[test]
fn the_snapshot_payload_carries_a_url_not_the_image() {
    let value = serde_json::to_value(SelectorSnapshot::new(17, vec![1, 2, 3], 3, 4))
        .expect("serialize snapshot");

    assert_eq!(
        value,
        serde_json::json!({
            "selectionId": 17,
            "imageUrl": "http://selector-snapshot.localhost/17.png",
            "width": 3,
            "height": 4,
        })
    );
}

#[test]
fn a_failed_capture_has_no_image_url() {
    assert_eq!(SelectorSnapshot::new(17, Vec::new(), 3, 4).image_url, "");
}

#[test]
fn the_protocol_serves_the_current_selection_png_uncached() {
    let slot: SnapshotSlot = Mutex::new(Some(SelectorSnapshot::new(17, vec![1, 2, 3], 3, 4)));

    let response = snapshot_response(&slot, "/17.png");

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(response.body(), &vec![1, 2, 3]);
}

/// A page still holding an earlier selection's URL must not get that image
/// back, and a closed selector serves nothing.
#[test]
fn the_protocol_refuses_other_selections_and_an_empty_slot() {
    let slot: SnapshotSlot = Mutex::new(Some(SelectorSnapshot::new(17, vec![1, 2, 3], 3, 4)));
    assert_eq!(
        snapshot_response(&slot, "/16.png").status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        snapshot_response(&slot, "/").status(),
        StatusCode::NOT_FOUND
    );

    let failed: SnapshotSlot = Mutex::new(Some(SelectorSnapshot::new(18, Vec::new(), 3, 4)));
    assert_eq!(
        snapshot_response(&failed, "/18.png").status(),
        StatusCode::NOT_FOUND
    );

    let closed: SnapshotSlot = Mutex::new(None);
    assert_eq!(
        snapshot_response(&closed, "/17.png").status(),
        StatusCode::NOT_FOUND
    );
}
