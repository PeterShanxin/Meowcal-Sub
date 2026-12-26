//! Inputs required by Core's adapter checks, without linking the translation runtime.
use windows::Win32::Graphics::DXCore::{DXCoreAdapterProperty, IDXCoreAdapter};

pub fn headroom_allows_gpu(free: u64, commit: u64) -> bool {
    free.min(commit) >= 4 << 30
}

pub fn adapter_flag(adapter: &IDXCoreAdapter, property: DXCoreAdapterProperty) -> Option<bool> {
    let mut value = 0u8;
    unsafe {
        if !adapter.IsPropertySupported(property) {
            return None;
        }
        adapter
            .GetProperty(property, 1, std::ptr::from_mut(&mut value).cast())
            .ok()?;
    }
    Some(value != 0)
}
