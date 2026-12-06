use super::*;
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
        progress("Checking local translation files...".into());
        let translation = self
            .repair_translation(&options, progress)
            .await
            .unwrap_or_else(|detail| Finding::Failed { detail });
        if matches!(translation, Finding::Healthy | Finding::Restored) {
            snapdragon::import_offline(&self.paths).await;
        }
        let acceleration = self
            .repair_acceleration(options.allow_download, progress)
            .await
            .unwrap_or_else(|detail| Finding::Failed { detail });
        let translation = if matches!(translation, Finding::Healthy | Finding::Restored) {
            // A repaired accelerator may have the same fingerprint as its damaged predecessor.
            // Otherwise readiness reuses the existing qualification and fallback policy.
            let ready = if matches!(acceleration, Finding::Restored) {
                self.configure_acceleration(false, progress).await
            } else {
                self.ready(progress).await
            };
            match ready {
                Ok(()) => translation,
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
        Ok(json!({ "translation": translation, "acceleration": acceleration }))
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
        if storage::verify(&self.paths, &self.manifest).await.is_ok() {
            return Ok(Finding::Healthy);
        }
        drop(read);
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
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<Finding, String> {
        if !snapdragon::directory(&self.paths)
            .try_exists()
            .map_err(|error| error.to_string())?
        {
            return Ok(Finding::NotInstalled);
        }
        let read = Lease::acquire(&self.paths.root, false, Duration::from_secs(10)).await?;
        match snapdragon::installed_integrity(&self.paths).await? {
            None => return Ok(Finding::NotInstalled),
            Some(true) => return Ok(Finding::Healthy),
            Some(false) => (),
        }
        drop(read);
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
