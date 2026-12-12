//! The Runtime Diagnostics record as a feedback item the reporter can remove.
use super::{Material, Preview};
use crate::runtime_diagnostics::Record;
use std::collections::HashSet;

pub(super) const ID: &str = "runtime";

impl Preview {
    pub(super) fn with_runtime(mut self, record: Option<Record>) -> Self {
        // The receiver cannot read the archive, so an invalid record never leaves the app.
        if let Some(record) = record.filter(|record| record.validate().is_ok()) {
            self.materials.push(Material {
                id: ID.into(),
                kind: ID,
                label: "Runtime diagnostics",
                text: None,
                image_data_url: None,
                runtime: Some(record),
            });
        }
        self
    }

    /// `diagnostics.json`: stage timings, plus the record only while it is selected.
    pub(super) fn summary(&self, selected: &HashSet<&String>) -> Result<Vec<u8>, String> {
        let mut summary = serde_json::json!({"version":self.version,"stages":self.stages});
        let record = self
            .materials
            .iter()
            .filter(|item| selected.contains(&item.id))
            .find_map(|item| item.runtime.as_ref());
        if let Some(record) = record {
            record.validate().map_err(|_| "FEEDBACK_ENCODING_FAILED")?;
            summary["runtime"] =
                serde_json::to_value(record).map_err(|_| "FEEDBACK_ENCODING_FAILED")?;
        }
        serde_json::to_vec_pretty(&summary).map_err(|_| "FEEDBACK_ENCODING_FAILED".to_owned())
    }
}

/// Saves a preview that offers `record`, for payload tests. Returns its snapshot id.
#[cfg(test)]
pub(crate) fn preview_with_record(record: Record) -> String {
    let preview = Preview::from_frame(None).with_runtime(Some(record));
    let id = preview.snapshot_id.clone();
    crate::sync_utils::lock_or_recover(&super::PREVIEWS).save(std::sync::Arc::new(preview), false);
    id
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime_diagnostics::fixture;

    fn selected<'a>(ids: &'a [String]) -> HashSet<&'a String> {
        ids.iter().collect()
    }

    #[test]
    fn the_preview_lists_the_record_and_it_stays_out_until_selected() {
        let preview = Preview::from_frame(None).with_runtime(Some(fixture()));
        let item = preview.materials.iter().find(|m| m.kind == ID).unwrap();
        let shown = serde_json::to_value(item).unwrap();
        assert_eq!(shown["runtime"], serde_json::to_value(fixture()).unwrap());
        assert!(shown.get("text").is_none() && shown.get("imageDataUrl").is_none());

        let without = preview.files(&[]).unwrap();
        assert_eq!(without.len(), 1);
        assert!(!String::from_utf8(without[0].1.clone())
            .unwrap()
            .contains("runtime"));

        let with = preview.files(&[ID.to_owned()]).unwrap();
        assert_eq!(with.len(), 1, "the record adds no file of its own");
        let json: serde_json::Value = serde_json::from_slice(&with[0].1).unwrap();
        assert_eq!(json["runtime"], shown["runtime"]);
        assert!(json["stages"].is_array());
    }

    #[test]
    fn an_invalid_record_is_neither_offered_nor_exported() {
        let mut invalid = fixture();
        invalid.source_tag = "Moonrise at the observatory".into();
        let preview = Preview::from_frame(None).with_runtime(Some(invalid.clone()));
        assert!(preview.materials.iter().all(|m| m.kind != ID));
        let mut forced = Preview::from_frame(None).with_runtime(Some(fixture()));
        forced.materials[0].runtime = Some(invalid);
        let ids = [ID.to_owned()];
        assert_eq!(
            forced.summary(&selected(&ids)).unwrap_err(),
            "FEEDBACK_ENCODING_FAILED"
        );
    }

    #[test]
    fn no_record_means_no_item() {
        assert!(Preview::from_frame(None)
            .with_runtime(None)
            .materials
            .is_empty());
    }
}
