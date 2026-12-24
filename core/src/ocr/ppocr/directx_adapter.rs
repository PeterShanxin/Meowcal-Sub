//! Check the adapter Windows ML actually chose. No driver or vendor policy
//! from the translation model applies to the independent OCR device.
use crate::engine_gpu_gate::adapter_flag;
use windows::Graphics::DisplayAdapterId;
use windows::Win32::{
    Foundation::LUID,
    Graphics::{
        DXCore::{
            DXCoreCreateAdapterFactory, IDXCoreAdapter, IDXCoreAdapterFactory, IsHardware,
            IsIntegrated, DXCORE_ADAPTER_ATTRIBUTE_D3D12_GRAPHICS,
        },
        Dxgi::{
            CreateDXGIFactory1, IDXGIAdapter3, IDXGIFactory4, DXGI_ADAPTER_DESC1,
            DXGI_ADAPTER_FLAG_REMOTE, DXGI_ADAPTER_FLAG_SOFTWARE, DXGI_MEMORY_SEGMENT_GROUP_LOCAL,
            DXGI_QUERY_VIDEO_MEMORY_INFO,
        },
    },
};

const GIB: u64 = 1 << 30;

pub(super) fn enough_memory() -> bool {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut m = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut m) }.is_ok()
        && has_room(m.ullTotalPhys, m.ullAvailPhys, m.ullAvailPageFile)
}

pub(super) fn has_room(total: u64, free: u64, commit: u64) -> bool {
    total > 8 << 30 && crate::engine_gpu_gate::headroom_allows_gpu(free, commit)
}

fn usable(
    desc: &DXGI_ADAPTER_DESC1,
    selected: LUID,
    hardware: Option<bool>,
    integrated: Option<bool>,
    graphics: bool,
) -> bool {
    let unsuitable = (DXGI_ADAPTER_FLAG_SOFTWARE.0 | DXGI_ADAPTER_FLAG_REMOTE.0) as u32;
    if desc.AdapterLuid != selected
        || (selected.LowPart == 0 && selected.HighPart == 0)
        || desc.Flags & unsuitable != 0
        || hardware != Some(true)
        || !graphics
    {
        return false;
    }
    // A discrete device must not borrow the shared pool to pass the floor.
    match integrated {
        Some(true) => desc.SharedSystemMemory as u64 >= 4 * GIB,
        Some(false) => desc.DedicatedVideoMemory as u64 >= 4 * GIB,
        None => false,
    }
}

fn room(info: &DXGI_QUERY_VIDEO_MEMORY_INFO) -> bool {
    // Leave a full GiB free within this process's live WDDM budget. The
    // local segment is shared system RAM on UMA. Never add the two pools.
    info.Budget.saturating_sub(info.CurrentUsage) >= GIB
}

pub(super) struct Adapter {
    dxgi: IDXGIAdapter3,
    core: IDXCoreAdapter,
}

impl Adapter {
    pub(super) fn open(id: DisplayAdapterId) -> Option<Self> {
        let selected = LUID {
            LowPart: id.LowPart,
            HighPart: id.HighPart,
        };
        let factory: IDXGIFactory4 = unsafe { CreateDXGIFactory1() }.ok()?;
        let dxgi: IDXGIAdapter3 = unsafe { factory.EnumAdapterByLuid(selected) }.ok()?;
        let driver: IDXCoreAdapterFactory = unsafe { DXCoreCreateAdapterFactory() }.ok()?;
        let core: IDXCoreAdapter = unsafe { driver.GetAdapterByLuid(&selected) }.ok()?;
        let desc = unsafe { dxgi.GetDesc1() }.ok()?;
        if !usable(
            &desc,
            selected,
            adapter_flag(&core, IsHardware),
            adapter_flag(&core, IsIntegrated),
            unsafe { core.IsAttributeSupported(&DXCORE_ADAPTER_ATTRIBUTE_D3D12_GRAPHICS) },
        ) {
            return None;
        }
        let adapter = Self { dxgi, core };
        adapter.check()?;
        Some(adapter)
    }

    pub(super) fn check(&self) -> Option<()> {
        if !unsafe { self.core.IsValid() } {
            return None;
        }
        let mut info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
        unsafe {
            self.dxgi
                .QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut info)
        }
        .ok()?;
        room(&info).then_some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn use_only_the_selected_hardware_and_its_own_memory_pool() {
        let luid = LUID {
            LowPart: 1,
            HighPart: 2,
        };
        let mut desc = DXGI_ADAPTER_DESC1 {
            AdapterLuid: luid,
            SharedSystemMemory: 8 * GIB as usize,
            ..Default::default()
        };
        let check =
            |d: &DXGI_ADAPTER_DESC1, integrated| usable(d, luid, Some(true), integrated, true);
        assert!(check(&desc, Some(true)));
        assert!(!check(&desc, Some(false)));
        assert!(!check(&desc, None));
        desc.DedicatedVideoMemory = 4 * GIB as usize;
        assert!(check(&desc, Some(false)));
        assert!(!usable(&desc, luid, Some(false), Some(false), true));
        assert!(!usable(&desc, luid, None, Some(true), true));
        assert!(!usable(&desc, luid, Some(true), Some(true), false));
        for flag in [DXGI_ADAPTER_FLAG_SOFTWARE, DXGI_ADAPTER_FLAG_REMOTE] {
            desc.Flags = flag.0 as u32;
            assert!(!check(&desc, Some(true)));
        }
        desc.Flags = 0;
        desc.AdapterLuid.HighPart += 1;
        assert!(!check(&desc, Some(true)));
    }

    #[test]
    fn over_budget_or_unknown_usage_is_not_spare_memory() {
        let allows = |budget, used| {
            room(&DXGI_QUERY_VIDEO_MEMORY_INFO {
                Budget: budget,
                CurrentUsage: used,
                ..Default::default()
            })
        };
        assert!(!allows(0, 0));
        assert!(!allows(GIB, GIB + 1));
        assert!(!allows(4 * GIB, 3 * GIB + 1));
        assert!(allows(4 * GIB, 3 * GIB));
    }
}
