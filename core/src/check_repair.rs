use super::*;
use crate::engine_install_transaction::{backup_path, recover_pending_asset};
use crate::{installer, snapdragon, storage_partitions};
use serde::Serialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Options {
    require_translation: bool,
    allow_download: bool,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum Finding {
    Healthy,
    Restored,
    NotInstalled,
    NeedsDownload,
    Failed { detail: String },
}

impl Session {
    pub(super) async fn check_repair(
        &mut self,
        params: serde_json::Map<String, Value>,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<Value, Error> {
        let options: Options = serde_json::from_value(Value::Object(params))
            .map_err(|_| Error::new("INVALID_PARAMS", "Invalid repair options"))?;
        progress("Repair: runtime".into());
        let translation = self
            .repair_translation(&options, progress)
            .await
            .unwrap_or_else(|detail| Finding::Failed { detail });
        let base_ready = matches!(translation, Finding::Healthy | Finding::Restored);
        progress("Repair: acceleration".into());
        let acceleration = self
            .repair_acceleration(options.allow_download, base_ready, progress)
            .await
            .unwrap_or_else(|detail| Finding::Failed { detail });
        let translation = if base_ready {
            let ready = self
                .verify_repaired_worker(matches!(acceleration, Finding::Restored), progress)
                .await;
            match ready {
                Ok(true) => Finding::Restored,
                Ok(false) => translation,
                Err(error) => {
                    self.stop();
                    Finding::Failed {
                        detail: error.message,
                    }
                }
            }
        } else {
            translation
        };
        #[cfg(feature = "ppocr")]
        let packs =
            crate::ocr_packs::check(&self.paths.root, options.allow_download, progress).await;
        #[cfg(not(feature = "ppocr"))]
        let packs: Vec<Value> = Vec::new();
        Ok(
            json!({ "translation": translation, "acceleration": acceleration, "recognitionPacks": packs }),
        )
    }

    async fn verify_repaired_worker(
        &mut self,
        recalibrate: bool,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<bool, Error> {
        progress("Repair: start".into());
        if recalibrate {
            // A replacement may have the same fingerprint as its damaged predecessor.
            self.configure_acceleration(false, progress).await?;
        } else {
            self.ready_before_sample(progress).await?;
        }
        progress("Repair: sample".into());
        if self.sample_worker().await {
            return Ok(false);
        }
        progress("Repair: restart".into());
        self.reject_npu();
        self.stop();
        self.ready_before_sample(progress).await?;
        progress("Repair: sample".into());
        if self.sample_worker().await {
            Ok(true)
        } else {
            Err(Error::new(
                "INFERENCE_FAILED",
                "The translation worker could not translate a sample after restart.",
            ))
        }
    }

    async fn repair_translation(
        &mut self,
        options: &Options,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<Finding, String> {
        if !options.require_translation
            && !self.paths.model.exists()
            && !self.paths.runtime_dir.exists()
            && !self.paths.runtime_archive.exists()
            && !std::iter::once(self.paths.root.clone())
                .chain(storage_partitions::sibling_partitions(&self.paths.root).own)
                .any(|root| crate::engine_install_transaction::has_install_record(&root))
        {
            return Ok(Finding::NotInstalled);
        }
        let read = Lease::acquire(&self.paths.root, false, Duration::from_secs(10)).await?;
        if storage::verify_runtime(&self.paths, &self.manifest)
            .await
            .is_ok()
        {
            progress("Repair: model".into());
            let artifact = &self.manifest.model.artifact;
            if crate::engine_artifact_io::file_matches_with_progress(
                &self.paths.model,
                artifact.size_bytes,
                &artifact.sha256,
                |percent| progress(format!("Repair: model {percent}%")),
            )
            .await?
            {
                return Ok(Finding::Healthy);
            }
        }
        drop(read);
        progress("Repair: restore".into());
        self.stop();
        let _write = Lease::acquire(&self.paths.root, true, Duration::from_secs(10)).await?;
        storage::import_legacy(&self.paths, &self.legacy_roots, &self.manifest, false).await?;
        match installer::install_with_download_policy(
            progress,
            self.paths.root.clone(),
            options.allow_download,
        )
        .await
        {
            Ok(paths) => {
                self.paths = paths;
                Ok(Finding::Restored)
            }
            Err(error)
                if !options.allow_download && error.starts_with("CORE_ASSETS_UNVERIFIED:") =>
            {
                Ok(Finding::NeedsDownload)
            }
            Err(error) => Err(error),
        }
    }

    async fn repair_acceleration(
        &mut self,
        allow_download: bool,
        base_ready: bool,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<Finding, String> {
        let dir = snapdragon::directory(&self.paths);
        let interrupted = backup_path(&dir)
            .try_exists()
            .map_err(|error| error.to_string())?;
        if interrupted {
            progress("Repair: restoreAcceleration".into());
            self.stop();
            let _write = Lease::acquire(&self.paths.root, true, Duration::from_secs(10)).await?;
            recover_pending_asset(&dir).await?;
        } else if base_ready {
            snapdragon::import_offline(&self.paths).await;
        }
        if !dir.try_exists().map_err(|error| error.to_string())? {
            return Ok(Finding::NotInstalled);
        }
        let read = Lease::acquire(&self.paths.root, false, Duration::from_secs(10)).await?;
        match snapdragon::installed_integrity(&self.paths).await? {
            None => return Ok(Finding::NotInstalled),
            Some(true) if interrupted => return Ok(Finding::Restored),
            Some(true) => return Ok(Finding::Healthy),
            Some(false) => (),
        }
        drop(read);
        progress("Repair: restoreAcceleration".into());
        if hy_mt_runtime::cpu_locked() || snapdragon::device::identity().is_none() {
            return Err(
                "The installed accelerator is damaged and unavailable on the current profile."
                    .into(),
            );
        }
        self.stop();
        let _write = Lease::acquire(&self.paths.root, true, Duration::from_secs(10)).await?;
        match snapdragon::installed_integrity(&self.paths).await? {
            None => return Ok(Finding::NotInstalled),
            Some(true) => return Ok(Finding::Healthy),
            Some(false) => (),
        }
        if !allow_download && !snapdragon::restore_from_sibling(&self.paths).await? {
            return Ok(Finding::NeedsDownload);
        }
        snapdragon::install(&self.paths, progress).await?;
        Ok(Finding::Restored)
    }
}
