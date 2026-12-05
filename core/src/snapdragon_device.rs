//! Restrict provisioning to the Windows device/driver pair qualified on hardware.
#[cfg(all(windows, target_arch = "aarch64"))]
pub(super) fn present() -> bool {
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
        return false;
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
            && property(node, &DEVPKEY_Device_DriverVersion).as_deref() == Some("30.0.215.0")
            && property(node, &DEVPKEY_Device_DeviceDesc).is_some_and(|s| s.contains("X1E80100"))
        {
            return true;
        }
    }
    false
}

#[cfg(not(all(windows, target_arch = "aarch64")))]
pub(super) fn present() -> bool {
    false
}
