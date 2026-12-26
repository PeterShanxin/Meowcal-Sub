use super::*;

#[test]
fn directx_layout_requires_the_whole_pair_in_either_order() {
    let tall = CaptureRegion::new(0, 0, 960, 160);
    let short = CaptureRegion::new(0, 0, 960, 120);
    let wide = CaptureRegion::new(0, 400, 1152, 150);
    for crop in [short, tall] {
        assert!(directx_layout([crop, wide].into_iter()));
        assert!(directx_layout([wide, crop].into_iter()));
        assert!(!directx_layout([crop, crop].into_iter()));
        assert!(!directx_layout([crop].into_iter()));
        assert!(!directx_layout([crop, wide, tall].into_iter()));
    }
    let near = CaptureRegion::new(0, 0, 960, 159);
    assert!(!directx_layout([near, wide].into_iter()));
    assert!(!directx_layout([short, tall].into_iter()));
    assert!(!directx_layout([wide, wide].into_iter()));
}

#[test]
fn directx_layout_tracks_active_physical_crops_after_edits() {
    let mut crops = [CaptureRegion::new(0, 0, 1024, 150); 6];
    for n in 0..=6 {
        assert_eq!(directx_layout(crops[..n].iter().copied()), n == 4);
    }
    crops[2].height += 1;
    assert!(!directx_layout(crops[..4].iter().copied()));
    crops[2].height -= 1;
    crops[2].width -= 1;
    assert!(!directx_layout(crops[..4].iter().copied()));
    crops[2].width += 1;
    assert!(directx_layout(crops[..4].iter().copied()));
}
