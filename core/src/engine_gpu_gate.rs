// The aarch64 manifest runtime enables full-layer Adreno OpenCL offload
// (`-ngl 99 --no-kv-offload`). The evidence for that policy
// (docs/plans/2026-08-09-adreno-gpu-benchmark.md) was measured on exactly one
// combination: Snapdragon X Elite, Adreno X1-85, Qualcomm OpenCL driver
// 31.0.148.0, llama.cpp b10155. One machine does not prove an architecture or
// a future driver, so the GPU policy is gated on that GPU + driver version and
// everything else keeps the previous CPU policy. A driver update deliberately
// returns to CPU until measured evidence expands the allowlist: translation on
// CPU beats GPU acceleration that might wedge the only inference slot.
//
// The x64 Vulkan runtime is gated on a discrete GPU; see
// `discrete_gpu_present`.
//
// Every failure direction is CPU: any enumeration error, a non-Windows host,
// or no matching adapter means "not validated".

use crate::automatic::Backend;

/// The validated machine's DXGI adapter description is
/// `Qualcomm(R) Adreno(TM) X1-85 GPU`; the `(TM)` sits between the words, so
/// the match is on both tokens rather than one contiguous substring.
#[cfg(target_os = "windows")]
const VALIDATED_ADAPTER_TOKENS: &[&str] = &["Adreno", "X1-85"];
#[cfg(target_os = "windows")]
const VALIDATED_DRIVER_VERSION: [u16; 4] = [31, 0, 148, 0];

/// The Adreno allowlist, for keys that must change with it.
#[cfg(target_os = "windows")]
pub(crate) fn validated_adreno() -> String {
    format!("{VALIDATED_ADAPTER_TOKENS:?} {VALIDATED_DRIVER_VERSION:?}")
}

// A GPU load on the validated host drove available memory from about 3 GB to
// under 1 GB with tens of thousands of hard page-ins per second, and the loaded
// engine holds about 1.8 GB including its GPU buffers (#107). The same host
// later stopped with a SOC_CRITICAL_DEVICE_REMOVED bugcheck during a GPU engine
// session (#215). Below this headroom, in physical memory or in commit, the
// engine starts on CPU. This is a floor for loading, not a proven crash guard.
const GPU_START_MINIMUM_AVAILABLE_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// Whether this machine carries the validated Adreno GPU + driver combination.
pub(crate) fn validated_adreno_gpu_present() -> bool {
    detect_validated_adapter()
}

/// Whether a launch may use the Adreno GPU policy now: the validated GPU and
/// driver, and enough available memory to load the engine onto it.
pub(crate) fn adreno_gpu_allowed() -> bool {
    if !validated_adreno_gpu_present() {
        return false;
    }
    let allowed = accelerator_headroom();
    if !allowed {
        use std::io::Write;
        let _ = writeln!(
            std::io::stderr().lock(),
            "HY-MT GPU start skipped: less than {} GiB of available memory or commit; starting on CPU",
            GPU_START_MINIMUM_AVAILABLE_BYTES / 1024 / 1024 / 1024
        );
    }
    allowed
}

pub(crate) fn accelerator_headroom() -> bool {
    available_memory().is_some_and(|(physical, commit)| headroom_allows_gpu(physical, commit))
}

pub(crate) fn headroom_allows_gpu(available_physical: u64, available_commit: u64) -> bool {
    available_physical >= GPU_START_MINIMUM_AVAILABLE_BYTES
        && available_commit >= GPU_START_MINIMUM_AVAILABLE_BYTES
}

/// Available physical memory and available commit (`ullAvailPageFile` is the
/// commit limit minus the current commit charge).
#[cfg(target_os = "windows")]
fn available_memory() -> Option<(u64, u64)> {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    let mut memory = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..MEMORYSTATUSEX::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut memory) }.ok()?;
    Some((memory.ullAvailPhys, memory.ullAvailPageFile))
}

#[cfg(not(target_os = "windows"))]
fn available_memory() -> Option<(u64, u64)> {
    None
}

/// Whether this host has a discrete hardware GPU for the x64 Vulkan runtime.
///
/// Measured on one host (Core Ultra 7 255HX, RTX 5060 Laptop, llama.cpp
/// b10155, docs/plans/2026-11-07-x64-vulkan-gpu-benchmark.md): the RTX
/// generated about 220 tokens/s against 50 on the CPU, but the integrated
/// Intel GPU managed 23 - half the CPU. With no usable Vulkan device,
/// `-ngl 99` silently runs on the CPU. Only a discrete GPU therefore earns the
/// GPU policy; llama.cpp itself prefers discrete devices when both exist.
pub(crate) fn discrete_gpu_present() -> bool {
    adapters().iter().any(|id| id.starts_with("discrete/"))
}

/// Whether a launch of this runtime may use its GPU policy now. A runtime
/// without a measured gate stays on CPU.
pub(crate) fn gpu_allowed(runtime_spec: &crate::engine_manifest::RuntimeSpec) -> bool {
    use crate::engine_manifest::{ADRENO_B10155_RUNTIME_ID, VULKAN_X64_B10155_RUNTIME_ID};
    match runtime_spec.id.as_str() {
        ADRENO_B10155_RUNTIME_ID => adreno_gpu_allowed(),
        VULKAN_X64_B10155_RUNTIME_ID => discrete_gpu_present(),
        _ => false,
    }
}

/// The acceleration policy a launch actually runs with. The manifest asks;
/// `gpu_allowed` decides, and the startup fallback can force CPU.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LaunchPolicy {
    pub backend: Backend,
    pub offload_layers: u32,
    pub launch_args: Vec<String>,
}

/// The effective policy for a runtime on this host:
///
/// - the runtime requests layers, its gate allows the GPU, and nothing forced
///   CPU: the manifest policy exactly as shipped (Adreno: the benchmarked
///   `-ngl 99 --no-kv-offload`; x64 Vulkan: `-ngl 99`);
/// - anything else, including the fallback after a failed GPU start: the CPU
///   policy (`-ngl 0`, no runtime-specific flags - they only constrain GPU
///   offload, and the CPU line should be exactly what CPU-only releases ran).
pub(crate) fn effective_launch_policy(
    runtime_spec: &crate::engine_manifest::RuntimeSpec,
    gpu_allowed: bool,
    force_cpu: bool,
) -> LaunchPolicy {
    if force_cpu || !gpu_allowed || runtime_spec.gpu_layers == 0 {
        return LaunchPolicy {
            backend: Backend::Cpu,
            offload_layers: 0,
            launch_args: Vec::new(),
        };
    }
    LaunchPolicy {
        backend: Backend::Gpu,
        offload_layers: runtime_spec.gpu_layers,
        launch_args: runtime_spec.launch_args.clone(),
    }
}

#[cfg(target_os = "windows")]
fn matches_validated_adapter(description: &str, driver_version: [u16; 4]) -> bool {
    VALIDATED_ADAPTER_TOKENS
        .iter()
        .all(|token| description.contains(token))
        && driver_version == VALIDATED_DRIVER_VERSION
}

#[cfg(target_os = "windows")]
fn detect_validated_adapter() -> bool {
    use windows::Win32::Graphics::DXCore::{
        DXCoreCreateAdapterFactory, IDXCoreAdapter, IDXCoreAdapterFactory,
    };
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1};

    let factory: IDXGIFactory1 = match unsafe { CreateDXGIFactory1() } {
        Ok(factory) => factory,
        Err(_) => return false,
    };
    let driver_factory: IDXCoreAdapterFactory = match unsafe { DXCoreCreateAdapterFactory() } {
        Ok(factory) => factory,
        Err(_) => return false,
    };
    let mut index = 0u32;
    loop {
        let Ok(adapter) = (unsafe { factory.EnumAdapters1(index) }) else {
            return false;
        };
        if let Ok(desc) = unsafe { adapter.GetDesc1() } {
            let description = adapter_name(&desc);
            if VALIDATED_ADAPTER_TOKENS
                .iter()
                .all(|token| description.contains(token))
            {
                let driver_adapter: IDXCoreAdapter =
                    match unsafe { driver_factory.GetAdapterByLuid(&desc.AdapterLuid) } {
                        Ok(adapter) => adapter,
                        Err(_) => return false,
                    };
                let Some(driver_version) = adapter_driver_version(&driver_adapter) else {
                    return false;
                };
                return matches_validated_adapter(&description, driver_version);
            }
        }
        index += 1;
    }
}

/// A discrete adapter is DXCore hardware that is not integrated. DXGI's
/// software rasterizer and virtual display drivers fail the hardware test.
#[cfg(target_os = "windows")]
pub(crate) fn adapters() -> Vec<String> {
    use windows::Win32::Graphics::DXCore::{
        DXCoreCreateAdapterFactory, IDXCoreAdapter, IDXCoreAdapterFactory, IsHardware, IsIntegrated,
    };
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1};

    let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else {
        return Vec::new();
    };
    let Ok(driver_factory) = (unsafe { DXCoreCreateAdapterFactory::<IDXCoreAdapterFactory>() })
    else {
        return Vec::new();
    };
    let mut items = Vec::new();
    let mut index = 0u32;
    while let Ok(adapter) = unsafe { factory.EnumAdapters1(index) } {
        index += 1;
        let Ok(desc) = (unsafe { adapter.GetDesc1() }) else {
            continue;
        };
        let Ok(core_adapter) =
            (unsafe { driver_factory.GetAdapterByLuid::<IDXCoreAdapter>(&desc.AdapterLuid) })
        else {
            continue;
        };
        if adapter_flag(&core_adapter, IsHardware) == Some(true) {
            let kind = match adapter_flag(&core_adapter, IsIntegrated) {
                Some(false) => "discrete",
                Some(true) => "integrated",
                None => "unknown",
            };
            items.push(format!(
                "{kind}/{:x}/{:x}/{:x}/{:?}",
                desc.VendorId,
                desc.DeviceId,
                desc.SubSysId,
                adapter_driver_version(&core_adapter)
            ));
        }
    }
    items.sort();
    items
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn adapters() -> Vec<String> {
    Vec::new()
}

#[cfg(target_os = "windows")]
pub(crate) fn adapter_flag(
    adapter: &windows::Win32::Graphics::DXCore::IDXCoreAdapter,
    property: windows::Win32::Graphics::DXCore::DXCoreAdapterProperty,
) -> Option<bool> {
    if !unsafe { adapter.IsPropertySupported(property) } {
        return None;
    }
    let mut value = 0u8;
    unsafe {
        adapter
            .GetProperty(property, 1, (&mut value as *mut u8).cast())
            .ok()?;
    }
    Some(value != 0)
}

#[cfg(target_os = "windows")]
fn adapter_driver_version(
    adapter: &windows::Win32::Graphics::DXCore::IDXCoreAdapter,
) -> Option<[u16; 4]> {
    use std::mem::size_of;
    use windows::Win32::Graphics::DXCore::DriverVersion;

    if !unsafe { adapter.IsPropertySupported(DriverVersion) }
        || unsafe { adapter.GetPropertySize(DriverVersion) }.ok()? != size_of::<u64>()
    {
        return None;
    }
    let mut raw_version = 0u64;
    unsafe {
        adapter
            .GetProperty(
                DriverVersion,
                size_of::<u64>(),
                (&mut raw_version as *mut u64).cast(),
            )
            .ok()?;
    }
    Some(decode_driver_version(raw_version))
}

/// DXCore returns the four dotted driver-version components as WORDs packed
/// from most significant to least significant in one 64-bit value.
#[cfg(target_os = "windows")]
fn decode_driver_version(raw: u64) -> [u16; 4] {
    [
        (raw >> 48) as u16,
        (raw >> 32) as u16,
        (raw >> 16) as u16,
        raw as u16,
    ]
}

#[cfg(target_os = "windows")]
fn adapter_name(desc: &windows::Win32::Graphics::Dxgi::DXGI_ADAPTER_DESC1) -> String {
    let end = desc
        .Description
        .iter()
        .position(|unit| *unit == 0)
        .unwrap_or(desc.Description.len());
    String::from_utf16_lossy(&desc.Description[..end])
}

#[cfg(not(target_os = "windows"))]
fn detect_validated_adapter() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    // The detector must never panic and must answer on any host; the value
    // itself depends on the machine.
    #[test]
    fn detection_is_a_total_function() {
        let _ = validated_adreno_gpu_present();
    }

    // Name alone is insufficient: a new or old driver has not passed the
    // sustained benchmark and must fail safe to CPU.
    #[cfg(target_os = "windows")]
    #[test]
    fn matching_requires_the_validated_gpu_and_driver() {
        assert!(matches_validated_adapter(
            "Qualcomm(R) Adreno(TM) X1-85 GPU",
            [31, 0, 148, 0]
        ));
        assert!(!matches_validated_adapter(
            "Qualcomm(R) Adreno(TM) X1-85 GPU",
            [31, 0, 149, 0]
        ));
        assert!(!matches_validated_adapter(
            "Qualcomm(R) Adreno(TM) X1-84 GPU",
            [31, 0, 148, 0]
        ));
        assert!(!matches_validated_adapter(
            "NVIDIA GeForce RTX 4070",
            [31, 0, 148, 0]
        ));
    }

    #[test]
    fn gpu_start_needs_physical_and_commit_headroom() {
        const GIB: u64 = 1024 * 1024 * 1024;
        assert!(headroom_allows_gpu(4 * GIB, 4 * GIB));
        assert!(!headroom_allows_gpu(4 * GIB - 1, 32 * GIB));
        assert!(!headroom_allows_gpu(32 * GIB, 4 * GIB - 1));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn driver_version_words_decode_in_display_order() {
        let raw = (31u64 << 48) | (148u64 << 16);
        assert_eq!(decode_driver_version(raw), [31, 0, 148, 0]);
    }

    // Run explicitly on the validated machine (the benchmark host): the gate
    // must find its Adreno X1-85 or every user of that machine silently loses
    // the GPU policy.
    #[test]
    #[ignore = "asserts this machine IS the validated Adreno X1-85 host"]
    fn the_validated_machine_is_detected() {
        assert!(validated_adreno_gpu_present());
    }

    #[test]
    fn discrete_detection_is_a_total_function() {
        let _ = discrete_gpu_present();
    }

    // Run explicitly on an x64 host with a discrete GPU (the 2026-11-07
    // benchmark host has an RTX 5060 Laptop beside an Intel iGPU).
    #[test]
    #[ignore = "asserts this machine has a discrete GPU"]
    fn a_discrete_gpu_host_is_detected() {
        assert!(discrete_gpu_present());
    }
}
