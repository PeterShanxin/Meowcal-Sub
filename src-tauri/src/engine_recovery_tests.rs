use super::*;

#[test]
fn candidates_prefer_and_deduplicate_the_recorded_root() {
    let default = PathBuf::from(r"C:\cache");
    assert_eq!(
        candidate_roots(Some(r"D:\models"), &default),
        vec![PathBuf::from(r"D:\models"), default.clone()]
    );
    assert_eq!(candidate_roots(Some(r"C:\cache"), &default), vec![default]);
}

#[test]
fn core_install_path_is_persisted_as_the_unversioned_base() {
    let mut engine = LocalEngineConfig::default();
    let status = serde_json::from_value(serde_json::json!({
        "storageRoot":r"D:\shared\production\0.1.0\x86_64",
        "managedConfig":{"kind":"hy-mt","port":1,"executablePath":"server","modelPath":"model"},
        "model":"test","version":"1","installed":true,"ready":true
    }))
    .unwrap();
    apply_status(&mut engine, status).unwrap();
    assert_eq!(engine.engine_cache_root.as_deref(), Some(r"D:\shared"));
}

#[test]
fn recorded_legacy_root_becomes_an_unverified_migration_record() {
    let mut config = LocalEngineConfig {
        engine_cache_root: Some(r"D:\old-cache".to_string()),
        ..LocalEngineConfig::default()
    };
    assert!(add_migration_record(&mut config, Path::new(r"C:\default")));
    let runtime = config.managed_runtime.expect("migration record");
    assert!(runtime
        .executable_path
        .contains(r"D:\old-cache\meowcal-sub"));
}
