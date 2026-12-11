use crate::automatic::Backend;
use crate::completion::{self, CompletionParams};
use crate::engine_manifest::EngineManifest;
use crate::hy_mt_runtime::{self, HyMtInstallPaths};
use crate::protocol::{Error, Request, API_VERSION, CORE_VERSION};
use crate::storage::{self, Lease};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Hello {
    client: String,
    profile: String,
    expected_version: String,
    #[serde(default)]
    force_cpu: bool,
    storage_root: Option<PathBuf>,
    #[serde(default)]
    legacy_roots: Vec<PathBuf>,
}

struct Session {
    manifest: EngineManifest,
    paths: HyMtInstallPaths,
    legacy_roots: Vec<PathBuf>,
    lease: Option<Lease>,
    endpoint: Option<String>,
    backend: Option<Backend>,
    npu_timed_out: bool,
    offline_scan: Option<tokio::task::JoinHandle<bool>>,
    inference: crate::inference_health::InferenceHealth,
    reclaimed: bool,
    cpu_worker: Option<hy_mt_runtime::RecoveryWorker>,
    cpu_worker_reap: Option<hy_mt_runtime::RecoveryWorkerReap>,
}

#[derive(Default)]
pub struct Service {
    session: Option<Session>,
    ocr: crate::ocr_service::OcrService,
}

impl Service {
    pub async fn handle(
        &mut self,
        request: Request,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<Value, Error> {
        if request.api != API_VERSION {
            return Err(Error::new("API_MISMATCH", "Unsupported Core API version"));
        }
        if request.payload_bytes != request.payload.len() as u64
            || (request.method != "ocrRecognizeBgra" && !request.payload.is_empty())
        {
            return Err(Error::new(
                "INVALID_REQUEST",
                "Unexpected or incomplete request body",
            ));
        }
        if request.method == "hello" {
            return self.hello(request.params);
        }
        if request.method == "shutdown" {
            empty_params(&request.params)?;
            self.shutdown();
            return Ok(json!({"stopped":true}));
        }
        let session = self
            .session
            .as_mut()
            .ok_or_else(|| Error::new("NOT_INITIALIZED", "Call hello before using Core"))?;
        match request.method.as_str() {
            "status" => {
                empty_params(&request.params)?;
                Ok(session.status().await)
            }
            "install" => {
                empty_params(&request.params)?;
                session.install_online(progress).await
            }
            "checkRepair" => session.check_repair(request.params, progress).await,
            "automaticProfile" => {
                empty_params(&request.params)?;
                Ok(session.profile().await)
            }
            "configureAutomatic" => session.configure_automatic(request.params, progress).await,
            "languages" => {
                empty_params(&request.params)?;
                Ok(crate::language_catalog::reply())
            }
            "ready" => {
                empty_params(&request.params)?;
                match tokio::time::timeout(crate::protocol::READY_BUDGET, session.ready(progress))
                    .await
                {
                    Ok(Ok(())) => {}
                    Ok(Err(error)) => {
                        session.stop();
                        return Err(error);
                    }
                    Err(_) => {
                        return Err(Error::new(
                            "READY_TIMEOUT",
                            "Engine readiness exceeded its startup budget; use install or repair",
                        ))
                    }
                }
                Ok(session.status().await)
            }
            "recoverInference" => {
                let report = serde_json::from_value(Value::Object(request.params))
                    .map_err(|_| Error::new("INVALID_REPORT", "Invalid inference report"))?;
                session.recover_inference(report, progress).await
            }
            "complete" => {
                let params: CompletionParams =
                    serde_json::from_value(Value::Object(request.params)).map_err(|_| {
                        Error::new("INVALID_COMPLETION", "Invalid completion parameters")
                    })?;
                completion::validate(&params, &session.manifest.model.id)?;
                session.complete(&params).await
            }
            "ocrLanguages" | "ocrInitialize" | "ocrRecognizeBgra" => {
                self.ocr
                    .dispatch(&request.method, &request.params, request.payload)
                    .await
            }
            _ => Err(Error::new("UNKNOWN_METHOD", "Unknown Core method")),
        }
    }

    fn hello(&mut self, params: serde_json::Map<String, Value>) -> Result<Value, Error> {
        if self.session.is_some() {
            return Err(Error::new(
                "ALREADY_INITIALIZED",
                "Core session is already initialized",
            ));
        }
        let hello: Hello = serde_json::from_value(Value::Object(params))
            .map_err(|_| Error::new("INVALID_HELLO", "Invalid Core initialization parameters"))?;
        if hello.expected_version != CORE_VERSION {
            return Err(Error::new(
                "VERSION_MISMATCH",
                "Core version does not match the consumer pin",
            ));
        }
        if !crate::storage_partitions::CLIENTS.contains(&hello.client.as_str())
            || hello.legacy_roots.len() > 8
        {
            return Err(Error::new(
                "INVALID_HELLO",
                "Unsupported client or legacy root count",
            ));
        }
        for root in &hello.legacy_roots {
            storage::validate_absolute(root)?;
        }
        let root =
            storage::resolve_root(&hello.client, &hello.profile, hello.storage_root.as_deref())?;
        let manifest = EngineManifest::shipped().map_err(|error| Error::from(error.to_string()))?;
        let runtime = manifest
            .runtime_for_current_arch()
            .map_err(|error| Error::from(error.to_string()))?;
        let paths = HyMtInstallPaths::from_cache_root(root, &manifest, runtime);
        if hello.force_cpu {
            hy_mt_runtime::lock_cpu();
        }
        let capabilities = crate::protocol::capabilities();
        let result = json!({"version":CORE_VERSION,"api":API_VERSION,"capabilities":capabilities,"model":manifest.model.id,"storageRoot":paths.root});
        self.session = Some(Session {
            manifest,
            paths,
            legacy_roots: hello.legacy_roots,
            lease: None,
            endpoint: None,
            backend: None,
            npu_timed_out: false,
            offline_scan: None,
            inference: Default::default(),
            reclaimed: false,
            cpu_worker: None,
            cpu_worker_reap: None,
        });
        Ok(result)
    }

    pub fn shutdown(&mut self) {
        if let Some(session) = self.session.as_mut() {
            session.stop();
        }
        hy_mt_runtime::shutdown_owned();
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl Session {
    fn reject_npu(&self) {
        if self.backend == Some(Backend::Npu) {
            crate::snapdragon::quarantine(&self.paths);
        }
    }

    fn stop(&mut self) {
        hy_mt_runtime::shutdown_owned();
        self.inference.reset_engine();
        self.endpoint = None;
        self.cpu_worker = None;
        if let Some(reap) = self.cpu_worker_reap.take() {
            reap.finish();
        }
        self.backend = None;
        self.npu_timed_out = false;
        self.lease = None;
    }

    async fn sample_worker(&self) -> bool {
        let Some(endpoint) = self.endpoint.as_deref() else {
            return false;
        };
        completion::sample_is_healthy(endpoint, &self.manifest.model.id).await
    }

    async fn ready(&mut self, progress: &(dyn Fn(String) + Send + Sync)) -> Result<(), Error> {
        self.start_ready(progress, true).await
    }

    // Check & Repair always tests the final endpoint, including warm workers.
    // Let that single check cover a cold CPU launch as well.
    async fn ready_before_sample(
        &mut self,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<(), Error> {
        self.start_ready(progress, false).await
    }

    async fn start_ready(
        &mut self,
        progress: &(dyn Fn(String) + Send + Sync),
        verify_locked_cpu: bool,
    ) -> Result<(), Error> {
        let skip = std::fs::remove_file(self.paths.root.join("automatic-defer-once")).is_ok();
        let config = self.paths.managed_config(&self.manifest);
        if self.endpoint.is_some() && hy_mt_runtime::is_healthy(&config).await {
            return Ok(());
        }
        self.reject_npu();
        self.stop();
        self.lease_assets(progress).await?;
        let result = hy_mt_runtime::ensure_automatic(
            &self.paths,
            &config,
            &self.manifest,
            Duration::from_secs(90),
            progress,
            false,
            skip,
        )
        .await;
        match result {
            Ok(endpoint) => {
                if verify_locked_cpu && hy_mt_runtime::cpu_locked() {
                    let valid =
                        completion::sample_is_healthy(&endpoint, &self.manifest.model.id).await;
                    if !valid {
                        self.stop();
                        return Err(Error::new(
                            "INFERENCE_FAILED",
                            "CPU inference check failed; retry the engine explicitly",
                        ));
                    }
                }
                self.backend = hy_mt_runtime::owned_backend();
                self.endpoint = Some(endpoint);
                if !std::mem::replace(&mut self.reclaimed, true) {
                    let (paths, manifest) = (self.paths.clone(), self.manifest.clone());
                    tokio::spawn(async move {
                        crate::storage_reclaim::reclaim(&paths, &manifest).await
                    });
                }
                Ok(())
            }
            Err(error) => {
                hy_mt_runtime::shutdown_owned();
                self.lease = None;
                Err(error.into())
            }
        }
    }

    /// The scan runs off the request task and a reply waits for it at most one
    /// second, so a slow or disconnected legacy volume cannot hold status past
    /// the client's five-second timeout. A scan still running is picked up by
    /// the next status request instead of starting another one.
    async fn assets_available_offline(&mut self) -> bool {
        const BUDGET: Duration = Duration::from_secs(1);
        let mut scan = self.offline_scan.take().unwrap_or_else(|| {
            let (paths, roots, manifest) = (
                self.paths.clone(),
                self.legacy_roots.clone(),
                self.manifest.clone(),
            );
            tokio::task::spawn_blocking(move || {
                crate::engine_import_sources::assets_available_offline(&paths, &roots, &manifest)
            })
        });
        match tokio::time::timeout(BUDGET, &mut scan).await {
            Ok(result) => result.unwrap_or(false),
            Err(_) => {
                self.offline_scan = Some(scan);
                false
            }
        }
    }

    async fn status(&mut self) -> Value {
        let runtime = self.manifest.runtime_for_current_arch();
        // Readiness imports verified assets from earlier Core versions and
        // `legacy_roots` without a download, so those count as installed (#216).
        let installed = runtime
            .is_ok_and(|runtime| self.paths.is_complete(&self.manifest, runtime))
            || self.assets_available_offline().await;
        let config = self.paths.managed_config(&self.manifest);
        let ready = self.endpoint.is_some() && hy_mt_runtime::is_healthy(&config).await;
        if self.endpoint.is_some() && !ready {
            self.reject_npu();
            self.stop();
        }
        json!({"installed":installed,"ready":ready,"model":self.manifest.model.id,"version":CORE_VERSION,
            "storageRoot":self.paths.root,"managedConfig":config,"installPaths":self.paths,
            "acceleration":hy_mt_runtime::owned_backend(),"cpuLocked":hy_mt_runtime::cpu_locked()})
    }
}

fn empty_params(params: &serde_json::Map<String, Value>) -> Result<(), Error> {
    if params.is_empty() {
        Ok(())
    } else {
        Err(Error::new(
            "INVALID_PARAMS",
            "Method does not accept parameters",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn languages_returns_the_catalog_and_rejects_parameters() {
        let root = std::env::temp_dir().join(format!("core-languages-{}", std::process::id()));
        let mut service = Service::default();
        service
            .hello(
                serde_json::from_value(json!({
                    "client":"sub1", "profile":"development", "expectedVersion":CORE_VERSION,
                    "storageRoot":root
                }))
                .unwrap(),
            )
            .unwrap();
        let request = |params: Value| -> Request {
            serde_json::from_value(
                json!({"id":1,"api":API_VERSION,"method":"languages","params":params}),
            )
            .unwrap()
        };
        let reply = service.handle(request(json!({})), &|_| {}).await.unwrap();
        assert_eq!(reply["languages"].as_array().unwrap().len(), 38);
        let error = service
            .handle(request(json!({"installed":true})), &|_| {})
            .await
            .unwrap_err();
        assert_eq!(error.code, "INVALID_PARAMS");
        assert!(crate::protocol::capabilities().contains(&"languageCatalog"));
        drop(service);
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn unhealthy_status_releases_assets_for_another_consumer() {
        let root = std::env::temp_dir().join(format!("core-stale-lease-{}", std::process::id()));
        let mut service = Service::default();
        service
            .hello(
                serde_json::from_value(json!({
                    "client":"sub1", "profile":"development", "expectedVersion":CORE_VERSION,
                    "storageRoot":root
                }))
                .unwrap(),
            )
            .unwrap();
        let session = service.session.as_mut().unwrap();
        session.lease = Some(
            Lease::acquire(&session.paths.root, false, Duration::from_secs(1))
                .await
                .unwrap(),
        );
        session.endpoint = Some("http://127.0.0.1:1".into());
        assert_eq!(session.status().await["ready"], false);
        assert!(session.endpoint.is_none());
        let repair = Lease::acquire(&session.paths.root, true, Duration::from_millis(100))
            .await
            .unwrap();
        drop(repair);
        drop(service);
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[path = "inference_recovery.rs"]
mod inference_recovery;

#[path = "session_completion.rs"]
mod session_completion;

#[path = "automatic_service.rs"]
mod automatic_service;

#[path = "check_repair.rs"]
mod check_repair;
