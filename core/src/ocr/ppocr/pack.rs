use super::PpOcr;
use crate::ocr_packs::{lookup, Pack, PackLease};
use crate::protocol::Error;
use rten::{Dimension, Model};
use std::path::Path;

pub(super) struct LoadedPack {
    pub model: Model,
    pub charset: Vec<String>,
    pub(super) pin: &'static Pack,
    _lease: PackLease,
}

impl PpOcr {
    pub(crate) fn release_pack(&mut self) {
        self.pack = None;
    }

    pub(crate) fn select_pack(
        &mut self,
        root: Option<&Path>,
        id: Option<&str>,
    ) -> Result<(), Error> {
        let Some(id) = id else {
            self.release_pack();
            return Ok(());
        };
        let pin = lookup(id)?;
        // A manifest entry fixes both digests for this process's lifetime. The
        // worker holds the corresponding pack lease until the reader changes.
        if self.pack.as_ref().is_some_and(|p| std::ptr::eq(p.pin, pin)) {
            return Ok(());
        }
        let missing = || {
            Error::new(
                "OCR_PACK_NOT_INSTALLED",
                "Install the recognition pack first",
            )
        };
        let root = root.ok_or_else(missing)?;
        if !pin.installed(root)? {
            return Err(missing());
        }
        let lease = PackLease::acquire(pin, root, false)?;
        let bytes = pin.read_model(root)?;
        let charset = pin.charset(root)?;
        let model =
            Model::load(bytes).map_err(|e| Error::new("OCR_PACK_DAMAGED", &e.to_string()))?;
        let shape = match model.output_ids() {
            [id] => model.node_info(*id).and_then(|node| node.shape()),
            _ => None,
        };
        validate_classes(shape.as_deref(), charset.len())?;
        self.pack = Some(LoadedPack {
            model,
            charset,
            pin,
            _lease: lease,
        });
        Ok(())
    }
}

pub(super) fn validate_classes(shape: Option<&[Dimension]>, printable: usize) -> Result<(), Error> {
    if matches!(shape,Some([_,_,Dimension::Fixed(classes)]) if *classes == printable + 1) {
        Ok(())
    } else {
        Err(Error::new(
            "OCR_PACK_CLASS_MISMATCH",
            "Recognizer output must be [batch, steps, dictionary entries + space + blank]",
        ))
    }
}
