//! Downloads and installs an in-app update so that a dropped or stalled
//! connection costs only the bytes still missing.
//!
//! The updater plugin downloads in one request and applies the check's
//! timeout to the whole transfer, which an installer of over 100 MB cannot
//! meet on an ordinary connection. These commands take the `Update` that
//! `check_update` or `check_mirror_update` put in the resource table, fetch
//! its package with [`transfer::fetch_verified`], and verify the release
//! signature before anything runs. The frontend owns which source to try next.

pub(crate) mod transfer;

use std::sync::Mutex;
use std::time::Duration;

use reqwest::header::{HeaderValue, ACCEPT};
use tauri::{ipc::Channel, Manager, Resource, ResourceId, Webview};
use tauri_plugin_updater::Update;

use crate::sync_utils::lock_or_recover;
pub use transfer::DownloadEvent;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// How long a connection may go without data before it is dropped and resumed.
const READ_TIMEOUT: Duration = Duration::from_secs(30);
const USER_AGENT: &str = concat!("Meowcal-Sub/", env!("CARGO_PKG_VERSION"));

const DOWNLOAD_FAILED: &str = "Could not download the update. Check your connection and try again.";
/// `update-controller.ts` matches this text: another try at the same address
/// cannot work, so it offers a new check.
const DOWNLOAD_REFUSED: &str = "This update can no longer be downloaded. Check for updates again.";
const UNVERIFIED: &str = "UPDATE_UNVERIFIED";
const INSTALL_FAILED: &str = "Could not start the update installer. Try again.";

/// What a failed download left, with the release signature of the package it
/// belongs to. Both sources publish the same signature for the same package,
/// so the other source, or the next try, goes on from here. It lasts as long
/// as this process.
static KEPT: Mutex<Option<(String, transfer::Partial)>> = Mutex::new(None);

fn take_partial(signature: &str) -> transfer::Partial {
    lock_or_recover(&KEPT)
        .take()
        .filter(|(kept_for, _)| kept_for == signature)
        .map(|(_, partial)| partial)
        .unwrap_or_default()
}

/// A downloaded package whose signature has been verified, held until
/// `install_update` hands it to the installer.
struct VerifiedPackage(Vec<u8>);

impl Resource for VerifiedPackage {}

fn installer_build() -> bool {
    !cfg!(any(feature = "store", feature = "portable"))
}

/// Whether this copy was installed from the MSI package. Updates carry only
/// the setup installer, which removes an MSI installation before it installs,
/// so Windows asks to uninstall and for permission the one time that happens.
/// The bundler stamps the package type into the executable it ships.
#[tauri::command]
pub fn installed_from_msi() -> bool {
    installer_build()
        && tauri::utils::platform::bundle_type() == Some(tauri::utils::config::BundleType::Msi)
}

/// The limits of every large download the app makes itself.
pub(crate) fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
}

fn client(update: &Update) -> reqwest::Result<reqwest::Client> {
    let mut builder = client_builder();
    if update.no_proxy {
        builder = builder.no_proxy();
    } else if let Some(proxy) = &update.proxy {
        builder = builder.proxy(reqwest::Proxy::all(proxy.as_str())?);
    }
    builder.build()
}

/// Download and verify the package of update `rid`, reporting progress on
/// `on_event`. Returns the package's resource id for `install_update`.
#[tauri::command]
pub async fn download_update(
    webview: Webview,
    rid: ResourceId,
    on_event: Channel<DownloadEvent>,
) -> Result<ResourceId, String> {
    if !installer_build() {
        return Err(DOWNLOAD_FAILED.into());
    }
    let update = webview
        .resources_table()
        .get::<Update>(rid)
        .map_err(|error| {
            tracing::warn!(%error, "The update to download is no longer available");
            DOWNLOAD_FAILED.to_owned()
        })?;
    let client = client(&update).map_err(|error| {
        tracing::warn!(%error, "Could not prepare the update download");
        DOWNLOAD_FAILED.to_owned()
    })?;
    let mut headers = update.headers.clone();
    headers
        .entry(ACCEPT)
        .or_insert(HeaderValue::from_static("application/octet-stream"));
    let host = update
        .download_url
        .host_str()
        .unwrap_or_default()
        .to_owned();
    tracing::info!(%host, version = %update.version, "Downloading the update");
    let mut partial = take_partial(&update.signature);
    let result = transfer::fetch_verified(
        &client,
        &update.download_url,
        &headers,
        &mut partial,
        |package| {
            update
                .verify(package)
                .inspect_err(|error| {
                    tracing::warn!(%host, %error, "The downloaded update failed signature verification")
                })
                .is_ok()
        },
        |event| {
            let _ = on_event.send(event);
        },
    )
    .await;
    let bytes = result.map_err(|error| {
        tracing::warn!(%host, ?error, "The update download failed");
        if error == transfer::TransferError::Unverified {
            return UNVERIFIED.to_owned();
        }
        *lock_or_recover(&KEPT) = Some((update.signature.clone(), partial));
        match error {
            transfer::TransferError::Refused(_) => DOWNLOAD_REFUSED.to_owned(),
            _ => DOWNLOAD_FAILED.to_owned(),
        }
    })?;
    Ok(webview.resources_table().add(VerifiedPackage(bytes)))
}

/// Run the installer for update `rid` with the package `download_update`
/// returned. On Windows the installer requires the app to exit, so a success
/// never returns. After a failure the app goes on as it was, and the update can
/// be tried again.
#[tauri::command]
pub async fn install_update(
    webview: Webview,
    rid: ResourceId,
    package_rid: ResourceId,
) -> Result<(), String> {
    if !installer_build() {
        return Err(INSTALL_FAILED.into());
    }
    let package = webview
        .resources_table()
        .take::<VerifiedPackage>(package_rid);
    let update = webview.resources_table().get::<Update>(rid);
    let (Ok(update), Ok(package)) = (update, package) else {
        tracing::warn!("The downloaded update is no longer available");
        return Err(INSTALL_FAILED.into());
    };
    // Recorded here rather than when the update starts: the user may minimise,
    // hide or leave the window during a long download.
    crate::update_window_state::record(webview.app_handle());
    update.install(&package.0).map_err(|error| {
        tracing::warn!(%error, "The update installer did not start");
        crate::update_handoff::installer_refused(webview.app_handle());
        INSTALL_FAILED.to_owned()
    })
}
