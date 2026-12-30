use super::*;

#[test]
fn download_kinds_preserve_api_1_policy_and_progress() {
    for (kind, connect, idle, plain, estimated) in [
        (
            ArtifactKind::Model,
            20,
            45,
            "Model: 42%",
            "Model: 42% (ETA: 168s)",
        ),
        #[cfg(feature = "ppocr")]
        (
            ArtifactKind::RecognitionPack,
            20,
            45,
            "Recognition pack: 42%",
            "Recognition pack: 42% (ETA: 168s)",
        ),
        (
            ArtifactKind::Acceleration { part: 2, total: 3 },
            5,
            10,
            "Acceleration 2/3: 42%",
            "Acceleration 2/3: 42% (ETA: 168s)",
        ),
    ] {
        assert_eq!(
            kind.timeouts(),
            (Duration::from_secs(connect), Duration::from_secs(idle))
        );
        assert_eq!(kind.progress_line(42, None).as_bytes(), plain.as_bytes());
        assert_eq!(
            kind.progress_line(42, Some(168)).as_bytes(),
            estimated.as_bytes()
        );
    }
}
