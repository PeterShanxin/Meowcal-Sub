use super::{BrowserModeInfo, HttpAppState};
use axum::{
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};

async fn get_ocr_languages_http() -> impl IntoResponse {
    use crate::ocr::CoreOcr;
    let result = tokio::task::spawn_blocking(CoreOcr::available_languages).await;
    match result {
        Ok(Ok(langs)) => Json(langs),
        _ => Json(vec![]),
    }
}

/// OCR install - Not available in browser mode (requires OS-level access)
async fn ocr_install_not_available() -> impl IntoResponse {
    (
        StatusCode::NOT_IMPLEMENTED,
        Json(BrowserModeInfo {
            browser_mode: true,
            message: "OCR language pack installation requires the desktop app. Not available in browser mode."
                .to_string(),
        }),
    )
}

pub(super) fn routes() -> Router<HttpAppState> {
    Router::new()
        // OCR language management
        .route("/api/ocr/languages", get(get_ocr_languages_http))
        .route("/api/ocr/install-pack", post(ocr_install_not_available))
        .route(
            "/api/ocr/packs",
            get(|| async {
                crate::language_catalog::packs()
                    .await
                    .map(|packs| Json(serde_json::json!({"packs": packs, "installing": null})))
                    .map_err(|detail| (StatusCode::SERVICE_UNAVAILABLE, detail))
            }),
        )
        .route("/api/ocr/packs/install", post(ocr_install_not_available))
        .route("/api/ocr/packs/cancel", post(ocr_install_not_available))
        .route("/api/ocr/packs/remove", post(ocr_install_not_available))
        .route("/api/ocr/install-language", post(ocr_install_not_available))
}
