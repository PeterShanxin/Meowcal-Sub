//! The signed v73 image targets first-generation Snapdragon X compute accelerators.
pub(crate) fn identity() -> Option<String> {
    #[cfg(feature = "setup-drill")]
    if crate::setup_drill::engine_mode() == "stall-calibration" {
        return Some("drill".into());
    }
    native_identity()
}

#[cfg(all(windows, target_arch = "aarch64"))]
fn native_identity() -> Option<String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Devices::DeviceAndDriverInstallation::*;
    use windows::Win32::Devices::Properties::{
        DEVPKEY_Device_DeviceDesc, DEVPKEY_Device_DriverVersion, DEVPROPTYPE, DEVPROP_TYPE_STRING,
    };
    use windows::Win32::Foundation::DEVPROPKEY;

    fn property(node: u32, key: &DEVPROPKEY) -> Option<String> {
        let mut text = [0u16; 256];
        let mut bytes = std::mem::size_of_val(&text) as u32;
        let mut kind = DEVPROPTYPE::default();
        let result = unsafe {
            CM_Get_DevNode_PropertyW(
                node,
                key,
                &mut kind,
                Some(text.as_mut_ptr().cast()),
                &mut bytes,
                0,
            )
        };
        if result != CR_SUCCESS || kind != DEVPROP_TYPE_STRING {
            return None;
        }
        let end = text.iter().position(|&c| c == 0)?;
        String::from_utf16(&text[..end]).ok()
    }

    let mut ids = [0u16; 4096];
    let class = w!("{f01a9d53-3ff6-48d2-9f97-c8a7004be10c}");
    if unsafe {
        CM_Get_Device_ID_ListW(
            class,
            &mut ids,
            CM_GETIDLIST_FILTER_CLASS | CM_GETIDLIST_FILTER_PRESENT,
        )
    } != CR_SUCCESS
    {
        return None;
    }
    for id in ids
        .split_inclusive(|c| *c == 0)
        .take_while(|id| id.len() > 1)
    {
        if !String::from_utf16_lossy(id)
            .to_ascii_uppercase()
            .starts_with("ACPI\\QCOM0D0A\\")
        {
            continue;
        }
        let mut node = 0;
        let mut status = CM_DEVNODE_STATUS_FLAGS::default();
        let mut problem = CM_PROB::default();
        if unsafe { CM_Locate_DevNodeW(&mut node, PCWSTR(id.as_ptr()), CM_LOCATE_DEVNODE_NORMAL) }
            == CR_SUCCESS
            && unsafe { CM_Get_DevNode_Status(&mut status, &mut problem, node, 0) } == CR_SUCCESS
            && status.contains(DN_STARTED)
            && problem.0 == 0
        {
            // Some OEMs expose a generic device description. Windows' processor
            // brand string can identify the SoC independently on the same host.
            let soc = property(node, &DEVPKEY_Device_DeviceDesc)
                .and_then(|s| x1_sku(&s))
                .or_else(processor_sku);
            if let (Some(soc), Some(driver)) = (soc, property(node, &DEVPKEY_Device_DriverVersion))
            {
                return Some(format!("{soc}/{driver}"));
            }
        }
    }
    None
}

#[cfg(all(windows, target_arch = "aarch64"))]
fn processor_sku() -> Option<String> {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    let mut name = [0u16; 256];
    let mut bytes = std::mem::size_of_val(&name) as u32;
    unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0"),
            w!("ProcessorNameString"),
            RRF_RT_REG_SZ,
            None,
            Some(name.as_mut_ptr().cast()),
            Some(&mut bytes),
        )
    }
    .ok()
    .ok()?;
    x1_sku(&String::from_utf16_lossy(
        &name[..name.iter().position(|c| *c == 0)?],
    ))
}

#[cfg(not(all(windows, target_arch = "aarch64")))]
fn native_identity() -> Option<String> {
    None
}

pub(super) fn present() -> bool {
    identity().is_some()
}

#[cfg(any(test, all(windows, target_arch = "aarch64")))]
fn x1_sku(description: &str) -> Option<String> {
    // OEM descriptions also expose the SKU with spaces or hyphens (X1E-80-100).
    let compact: String = description
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    compact
        .as_bytes()
        .windows(8)
        .find(|s| (&s[..3] == b"X1E" || &s[..3] == b"X1P") && s[3..].iter().all(u8::is_ascii_digit))
        .and_then(|s| std::str::from_utf8(s).ok())
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::x1_sku;
    #[test]
    fn signed_image_is_generation_specific() {
        assert_eq!(x1_sku("Hexagon X1P-64-100"), Some("X1P64100".into()));
        assert_eq!(x1_sku("NPU (X1E80100)"), Some("X1E80100".into()));
        assert_eq!(x1_sku("X2E80100"), None);
        assert_eq!(x1_sku("Generic NPU"), None);
    }
}
