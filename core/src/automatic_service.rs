use super::*;
use crate::{automatic, snapdragon};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Configure {
    action: Action,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Claim,
    Skip,
    Download,
    Calibrate,
}

impl Session {
    pub(super) async fn lease_assets(
        &mut self,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<(), Error> {
        crate::snapdragon::import_offline(&self.paths).await;
        self.lease = Some(Lease::acquire(&self.paths.root, false, Duration::from_secs(10)).await?);
        if storage::verify(&self.paths, &self.manifest).await.is_err() {
            self.lease = None;
            self.lease =
                Some(Lease::acquire(&self.paths.root, true, Duration::from_secs(10)).await?);
            if storage::verify(&self.paths, &self.manifest).await.is_err() {
                let migrated = async {
                    storage::import_legacy(&self.paths, &self.legacy_roots, &self.manifest, true)
                        .await?;
                    crate::installer::install_local(progress, self.paths.root.clone()).await
                }
                .await;
                hy_mt_runtime::shutdown_owned();
                match migrated {
                    Ok(paths) => self.paths = paths,
                    Err(error) => {
                        self.lease = None;
                        return Err(error.into());
                    }
                }
            }
            self.lease = None;
            self.lease =
                Some(Lease::acquire(&self.paths.root, false, Duration::from_secs(10)).await?);
            storage::verify(&self.paths, &self.manifest).await?;
        }

        Ok(())
    }

    pub(super) async fn install_online(
        &mut self,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<Value, Error> {
        self.stop();
        self.lease = Some(Lease::acquire(&self.paths.root, true, Duration::from_secs(10)).await?);
        let required = async {
            storage::import_legacy(&self.paths, &self.legacy_roots, &self.manifest, false).await?;
            self.paths = crate::installer::install_with_download_policy(
                progress,
                self.paths.root.clone(),
                true,
            )
            .await?;
            Ok::<_, Error>(())
        }
        .await;
        if let Err(error) = required {
            self.stop();
            return Err(error);
        }
        let budget = crate::setup_drill::limit(Duration::from_secs(120));
        let mut installing = true;
        let optional = tokio::time::timeout(budget, async {
            crate::installer::install_optional(progress, &self.paths).await;
            installing = false;
            if !hy_mt_runtime::cpu_locked()
                && automatic::saved(&self.paths.root, &automatic::fingerprint(&self.paths))
                    .is_none()
            {
                // The base install is verified. An optional qualification failure must not undo it.
                let _ = self.measure(progress, false).await;
            }
        })
        .await;
        self.stop();
        if optional.is_err() {
            tracing::warn!("Optional acceleration exceeded its setup budget");
            if installing {
                progress(crate::installer::ACCELERATION_UNAVAILABLE.into());
            }
        }
        Ok(self.status().await)
    }

    async fn measure(
        &self,
        progress: &(dyn Fn(String) + Send + Sync),
        force: bool,
    ) -> Result<String, String> {
        hy_mt_runtime::ensure_automatic(
            &self.paths,
            &self.paths.managed_config(&self.manifest),
            &self.manifest,
            Duration::from_secs(90),
            progress,
            force,
            false,
        )
        .await
    }

    pub(super) async fn profile(&mut self) -> Value {
        let usable = !hy_mt_runtime::cpu_locked();
        let installed = self
            .manifest
            .runtime_for_current_arch()
            .is_ok_and(|spec| self.paths.is_complete(&self.manifest, spec))
            || self.assets_available_offline().await;
        let device = snapdragon::device::identity();
        let eligible = usable && installed && device.is_some();
        let present = automatic::component_present(&self.paths);
        // After a Core update the copy still sits in the previous version's
        // partition until the next start adopts it, as the base assets do.
        // A damaged copy in this partition blocks that adoption, so it still
        // offers the download, which repairs it from the sibling or network.
        let kept = eligible
            && !present
            && !snapdragon::directory(&self.paths).exists()
            && snapdragon::available_offline(&self.paths);
        let missing = eligible && !present && !kept;
        let offer = missing && automatic::offer_path(&self.paths.root).is_some_and(|p| !p.exists());
        let selected = automatic::saved(&self.paths.root, &automatic::fingerprint(&self.paths))
            .map(|r| r.selected);
        log_component_state(format!(
            "Optional NPU component: eligible={eligible} (CPU lock: {}, base installed: {installed}, NPU: {}), earlier copy: {kept}, missing={missing}, offer={offer}",
            !usable,
            device.as_deref().unwrap_or("none qualified")
        ));
        json!({
            "componentId": eligible.then_some(snapdragon::DIRECTORY),
            "downloadBytes": if missing { snapdragon::download_bytes() } else { 0 },
            "canDownload": missing,
            "offer": offer,
            "canCalibrate": usable && installed,
            "cpuLocked": installed && !usable,
            "selected": selected,
        })
    }

    pub(super) async fn configure_automatic(
        &mut self,
        params: serde_json::Map<String, Value>,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<Value, Error> {
        let Configure { action } = serde_json::from_value(Value::Object(params))
            .map_err(|_| Error::new("INVALID_PARAMS", "Invalid Automatic action"))?;
        match action {
            Action::Claim => {
                crate::snapdragon::import_offline(&self.paths).await;
                let mut view = self.profile().await;
                let claim = view["offer"] == true
                    && automatic::offer_path(&self.paths.root)
                        .is_some_and(|p| automatic::claim(&p));
                if view["offer"] == true {
                    eprintln!(
                        "Optional NPU component offer {}",
                        if claim { "shown" } else { "already claimed" }
                    );
                }
                view["offer"] = claim.into();
                return Ok(view);
            }
            Action::Skip => {
                if !hy_mt_runtime::cpu_locked() && self.endpoint.is_none() {
                    let _ = std::fs::create_dir_all(&self.paths.root);
                    let _ = std::fs::File::create_new(self.paths.root.join("automatic-defer-once"));
                }
                return Ok(self.profile().await);
            }
            _ => (),
        }
        let view = self.profile().await;
        if view["canCalibrate"] != true
            || (matches!(action, Action::Download) && view["canDownload"] != true)
        {
            return Ok(view);
        }
        self.configure_acceleration(matches!(action, Action::Download), progress)
            .await?;
        Ok(self.profile().await)
    }

    pub(super) async fn configure_acceleration(
        &mut self,
        download: bool,
        progress: &(dyn Fn(String) + Send + Sync),
    ) -> Result<(), Error> {
        self.stop();
        let result = async {
            self.lease_assets(progress).await?;
            if download {
                self.lease = None;
                self.lease =
                    Some(Lease::acquire(&self.paths.root, true, Duration::from_secs(10)).await?);
                // A concurrent repair may have replaced the base between leases.
                storage::verify(&self.paths, &self.manifest).await?;
                tokio::time::timeout(
                    // The explicit 108 MiB download can finish at 32 KiB/s;
                    // lack of network activity has its own much shorter deadline.
                    Duration::from_secs(3600),
                    snapdragon::install(&self.paths, progress),
                )
                .await
                .map_err(|_| Error::new("DOWNLOAD_TIMEOUT", "Optional component timed out"))??;
                self.lease = None;
                self.lease_assets(progress).await?;
            }
            self.endpoint = Some(self.measure(progress, true).await?);
            self.backend = hy_mt_runtime::owned_backend();
            Ok::<_, Error>(())
        }
        .await;
        if let Err(error) = result {
            self.stop();
            let _ = std::fs::File::create_new(self.paths.root.join("automatic-defer-once"));
            return Err(error);
        }
        Ok(())
    }
}

/// Logs the optional component's eligibility when it changes, not on every poll.
fn log_component_state(state: String) {
    static LAST: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
    let mut last = LAST.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if last.as_deref() != Some(state.as_str()) {
        eprintln!("{state}");
        *last = Some(state);
    }
}
