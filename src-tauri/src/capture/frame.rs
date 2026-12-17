//! Copy the selected monitor pixels into a CPU-readable texture.
use super::CaptureError;
use crate::config::CaptureRegion;
use windows::core::Interface;
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_BOX, D3D11_CPU_ACCESS_READ,
    D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;

fn validate_region(width: u32, height: u32, region: &CaptureRegion) -> Result<(), CaptureError> {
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
    Ok(())
}

fn description(texture: &ID3D11Texture2D) -> D3D11_TEXTURE2D_DESC {
    let mut desc = D3D11_TEXTURE2D_DESC::default();
    unsafe { texture.GetDesc(&mut desc) };
    desc
}

pub(super) fn copy_selection(
    device: &ID3D11Device,
    context: &ID3D11DeviceContext,
    source: &ID3D11Texture2D,
    expected: (u32, u32),
    region: &CaptureRegion,
    staging: &mut Option<ID3D11Texture2D>,
) -> Result<Vec<u8>, CaptureError> {
    let mut desc = description(source);
    // CopySubresourceRegion cannot report an error. Check the entire source
    // box and the fixed layout of the single-sample frame pool before copying.
    if (desc.Width, desc.Height) != expected
        || desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM
        || desc.SampleDesc.Count != 1
        || desc.SampleDesc.Quality != 0
        || desc.ArraySize != 1
        || desc.MipLevels != 1
    {
        return Err(CaptureError::D3DError(
            "Unexpected capture texture layout".into(),
        ));
    }
    validate_region(desc.Width, desc.Height, region)?;
    desc.Width = region.width as u32;
    desc.Height = region.height as u32;
    let area = D3D11_BOX {
        left: region.x as u32,
        top: region.y as u32,
        front: 0,
        right: region.x as u32 + desc.Width,
        bottom: region.y as u32 + desc.Height,
        back: 1,
    };

    // The session owns this texture. Moving the selection only changes the
    // source box, and resizing it replaces the buffer.
    let mut buffer = staging.take().filter(|texture| {
        let current = description(texture);
        (current.Width, current.Height) == (desc.Width, desc.Height)
    });
    if buffer.is_none() {
        desc.BindFlags = 0;
        desc.MiscFlags = 0;
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        unsafe { device.CreateTexture2D(&desc, None, Some(&mut buffer)) }.map_err(|e| {
            CaptureError::D3DError(format!("Failed to create staging texture: {e}"))
        })?;
    }
    let buffer = buffer
        .ok_or_else(|| CaptureError::D3DError("CreateTexture2D returned no texture".into()))?;
    // SAFETY: the source box fits the live frame and exactly fills a
    // different texture on the same device, with the same BGRA8 format.
    unsafe { context.CopySubresourceRegion(&buffer, 0, 0, 0, 0, source, 0, Some(&area)) };
    let local = CaptureRegion::new(0, 0, region.width, region.height);
    let pixels = read_texture_region(context, &buffer, &local)?;
    *staging = Some(buffer);
    Ok(pixels)
}

fn read_texture_region(
    d3d_context: &ID3D11DeviceContext,
    texture: &ID3D11Texture2D,
    region: &CaptureRegion,
) -> Result<Vec<u8>, CaptureError> {
    unsafe {
        let desc = description(texture);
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
    validate_region(width, height, region)?;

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

    fn pattern(staging: bool) -> (ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, Vec<u8>) {
        use windows::Win32::Graphics::Direct3D11::D3D11_SUBRESOURCE_DATA;
        use windows::Win32::Graphics::Dxgi::Common::DXGI_SAMPLE_DESC;

        let device = crate::capture::d3d::create_d3d_device().unwrap();
        let pixels: Vec<u8> = (0..60).collect();
        let mut desc = D3D11_TEXTURE2D_DESC {
            Width: 5,
            Height: 3,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            ..Default::default()
        };
        if staging {
            desc.Usage = D3D11_USAGE_STAGING;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        }
        let data = D3D11_SUBRESOURCE_DATA {
            pSysMem: pixels.as_ptr().cast(),
            SysMemPitch: 20,
            ..Default::default()
        };
        let mut source = None;
        // SAFETY: the input owns all three BGRA8 rows until creation returns.
        let context = unsafe {
            device
                .CreateTexture2D(&desc, Some(&data), Some(&mut source))
                .unwrap();
            device.GetImmediateContext().unwrap()
        };
        (device, context, source.unwrap(), pixels)
    }

    #[test]
    fn a_failed_crop_releases_the_staging_texture_for_the_next_selection() {
        let (_device, context, texture, pixels) = pattern(true);
        let read = |region| read_texture_region(&context, &texture, &region);
        assert!(matches!(
            read(CaptureRegion::new(4, 2, 2, 1)),
            Err(CaptureError::InvalidRegion(_))
        ));
        assert_eq!(
            read(CaptureRegion::new(4, 2, 1, 1)).unwrap(),
            pixels[56..60]
        );
        assert_eq!(read(CaptureRegion::new(0, 0, 5, 3)).unwrap(), pixels);
    }

    #[test]
    fn device_copies_the_exact_selection_and_only_reallocates_for_a_resize() {
        let (device, context, source, pixels) = pattern(false);
        let mut staging = None;
        let copy = |expected, region, staging: &mut Option<ID3D11Texture2D>| {
            copy_selection(&device, &context, &source, expected, &region, staging)
        };
        let first = CaptureRegion::new(0, 0, 2, 2);
        assert_eq!(
            copy((5, 3), first, &mut staging).unwrap(),
            [&pixels[..8], &pixels[20..28]].concat()
        );
        let original = staging.clone().unwrap();
        let dimensions = description(&original);
        assert_eq!((dimensions.Width, dimensions.Height), (2, 2));
        assert!(matches!(
            copy((4, 3), first, &mut staging),
            Err(CaptureError::D3DError(_))
        ));
        assert!(matches!(
            copy((5, 3), CaptureRegion::new(4, 1, 2, 2), &mut staging),
            Err(CaptureError::InvalidRegion(_))
        ));
        let moved = CaptureRegion::new(3, 1, 2, 2);
        assert_eq!(
            copy((5, 3), moved, &mut staging).unwrap(),
            [&pixels[32..40], &pixels[52..60]].concat()
        );
        assert_eq!(staging.as_ref(), Some(&original));
        assert_eq!(
            copy((5, 3), CaptureRegion::new(4, 2, 1, 1), &mut staging).unwrap(),
            pixels[56..]
        );
        assert_ne!(staging.as_ref(), Some(&original));
        assert_eq!(
            copy((5, 3), CaptureRegion::new(0, 0, 5, 3), &mut staging).unwrap(),
            pixels
        );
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
        let rows = pixels.as_chunks::<16>().0;
        for padding in [0, 8] {
            let mut frame = Vec::<u8>::new();
            for row in rows {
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
                            let expected: Vec<u8> = rows
                                .iter()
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
