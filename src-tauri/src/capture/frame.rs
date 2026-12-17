//! Readback and monitor-local frame cropping.
use super::CaptureError;
use crate::config::CaptureRegion;
use windows::core::Interface;
use windows::Win32::Graphics::Direct3D11::{
    ID3D11DeviceContext, ID3D11Texture2D, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ,
    D3D11_TEXTURE2D_DESC,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;

/// Read just the selected BGRA pixels, including on an unchanged frame.
pub(super) fn read_texture_region(
    d3d_context: &ID3D11DeviceContext,
    texture: &ID3D11Texture2D,
    region: &CaptureRegion,
) -> Result<Vec<u8>, CaptureError> {
    unsafe {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        texture.GetDesc(&mut desc);
        if desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM {
            return Err(CaptureError::D3DError("Expected a BGRA8 texture".into()));
        }

        let resource = texture
            .cast()
            .map_err(|e| CaptureError::D3DError(format!("Failed to cast texture: {}", e)))?;

        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        d3d_context
            .Map(Some(&resource), 0, D3D11_MAP_READ, 0, Some(&mut mapped))
            .map_err(|e| CaptureError::D3DError(format!("Failed to map texture: {}", e)))?;

        // Defer propagating crop errors until the texture has been unmapped.
        let result = copy_region(&mapped, desc.Width, desc.Height, region);
        d3d_context.Unmap(Some(&resource), 0);
        result
    }
}

/// # Safety
/// For non-null data with a valid stride, the mapping must stay readable for
/// the given BGRA8 texture dimensions.
unsafe fn copy_region(
    mapped: &D3D11_MAPPED_SUBRESOURCE,
    width: u32,
    height: u32,
    region: &CaptureRegion,
) -> Result<Vec<u8>, CaptureError> {
    if !region.is_valid()
        || region.x < 0
        || region.y < 0
        || i64::from(region.x) + i64::from(region.width) > i64::from(width)
        || i64::from(region.y) + i64::from(region.height) > i64::from(height)
    {
        return Err(CaptureError::InvalidRegion(format!(
            "Region {region:?} is outside screen bounds ({width}x{height})"
        )));
    }

    let pitch = mapped.RowPitch as usize;
    if mapped.pData.is_null()
        || u64::from(mapped.RowPitch) < u64::from(width) * 4
        || u64::from(mapped.RowPitch) * u64::from(height) > isize::MAX as u64
    {
        return Err(CaptureError::D3DError(
            "Invalid mapped BGRA8 texture".into(),
        ));
    }

    let left = region.x as usize * 4;
    let top = region.y as usize;
    let row_bytes = region.width as usize * 4;
    let mut pixels = Vec::with_capacity(row_bytes * region.height as usize);
    for y in top..top + region.height as usize {
        // SAFETY: the rectangle fits the mapped texture and each row fits the
        // checked stride. Do not include possibly uninitialized row padding.
        let row = unsafe {
            let start = mapped.pData.cast::<u8>().add(y * pitch + left);
            std::slice::from_raw_parts(start, row_bytes)
        };
        pixels.extend_from_slice(row);
    }
    Ok(pixels)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_crop_releases_the_staging_texture_for_the_next_selection() {
        use windows::Win32::Graphics::Direct3D11::{
            D3D11_CPU_ACCESS_READ, D3D11_SUBRESOURCE_DATA, D3D11_USAGE_STAGING,
        };
        use windows::Win32::Graphics::Dxgi::Common::DXGI_SAMPLE_DESC;

        let device = crate::capture::d3d::create_d3d_device().unwrap();
        let desc = D3D11_TEXTURE2D_DESC {
            Width: 3,
            Height: 2,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_STAGING,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            ..Default::default()
        };
        let pixels: Vec<u8> = (0..24).collect();
        let data = D3D11_SUBRESOURCE_DATA {
            pSysMem: pixels.as_ptr().cast(),
            SysMemPitch: 12,
            ..Default::default()
        };
        let mut texture = None;
        // SAFETY: the initial data covers both rows and the device copies it here.
        let context = unsafe {
            device
                .CreateTexture2D(&desc, Some(&data), Some(&mut texture))
                .unwrap();
            device.GetImmediateContext().unwrap()
        };
        let texture = texture.unwrap();
        let read = |region| read_texture_region(&context, &texture, &region);
        assert!(matches!(
            read(CaptureRegion::new(2, 1, 2, 1)),
            Err(CaptureError::InvalidRegion(_))
        ));
        assert_eq!(
            read(CaptureRegion::new(2, 1, 1, 1)).unwrap(),
            pixels[20..24]
        );
        assert_eq!(read(CaptureRegion::new(0, 0, 3, 2)).unwrap(), pixels);
    }

    #[test]
    fn rejects_invalid_regions_and_mappings() {
        let mut frame = [0u8; 64];
        let mut mapped = D3D11_MAPPED_SUBRESOURCE {
            pData: frame.as_mut_ptr().cast(),
            RowPitch: 16,
            ..Default::default()
        };
        for region in [
            CaptureRegion::new(-1, 0, 2, 2),
            CaptureRegion::new(3, 0, 2, 2),
            CaptureRegion::new(0, 3, 2, 2),
            CaptureRegion::new(i32::MAX, 0, i32::MAX, 2),
            CaptureRegion::new(0, i32::MAX, 2, i32::MAX),
            CaptureRegion::new(0, 0, -1, 2),
            CaptureRegion::new(0, 0, 2, 0),
        ] {
            assert!(unsafe { copy_region(&mapped, 4, 4, &region) }.is_err());
        }
        let region = CaptureRegion::new(0, 0, 2, 2);
        mapped.RowPitch = 15;
        assert!(unsafe { copy_region(&mapped, 4, 4, &region) }.is_err());
        mapped.RowPitch = 16;
        mapped.pData = std::ptr::null_mut();
        assert!(unsafe { copy_region(&mapped, 4, 4, &region) }.is_err());
    }

    #[test]
    fn moved_and_resized_selections_read_the_same_frame_without_padding() {
        let pixels: Vec<u8> = (0..64).collect();
        for padding in [0, 8] {
            let mut frame = Vec::<u8>::new();
            for row in pixels.chunks_exact(16) {
                frame.extend_from_slice(row);
                frame.extend(std::iter::repeat_n(255, padding));
            }
            let mapped = D3D11_MAPPED_SUBRESOURCE {
                pData: frame.as_mut_ptr().cast(),
                RowPitch: (16 + padding) as u32,
                ..Default::default()
            };
            for x in 0..4 {
                for y in 0..4 {
                    for w in 1..=4 - x {
                        for h in 1..=4 - y {
                            let region = CaptureRegion::new(x, y, w, h);
                            let expected: Vec<u8> = pixels
                                .chunks_exact(16)
                                .skip(y as usize)
                                .take(h as usize)
                                .flat_map(|row| &row[4 * x as usize..4 * (x + w) as usize])
                                .copied()
                                .collect();
                            // SAFETY: frame owns four rows with the indicated stride.
                            let actual = unsafe { copy_region(&mapped, 4, 4, &region) }.unwrap();
                            assert_eq!(actual, expected, "{region:?}, padding={padding}");
                        }
                    }
                }
            }
        }
    }
}
