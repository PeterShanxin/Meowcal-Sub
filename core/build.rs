fn main() {
    const ARCHIVE: &str = "MEOWCAL_BUNDLED_RUNTIME_ARCHIVE";
    println!("cargo:rerun-if-env-changed={ARCHIVE}");
    println!("cargo:rustc-check-cfg=cfg(meowcal_bundled_runtime)");
    if let Ok(path) = std::env::var(ARCHIVE) {
        println!("cargo:rerun-if-changed={path}");
        println!("cargo:rustc-env={ARCHIVE}={path}");
        println!("cargo:rustc-cfg=meowcal_bundled_runtime");
    }
}
