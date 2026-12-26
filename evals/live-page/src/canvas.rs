use crate::{Rect, Result, H, W};
use windows::{
    core::w,
    Win32::{
        Foundation::{COLORREF, SIZE},
        Graphics::Gdi::*,
    },
};

/// A top-down 32-bit bitmap. Offline rendering never reads from a monitor.
pub struct Canvas {
    dc: HDC,
    bitmap: HBITMAP,
    bits: *mut u32,
}

impl Drop for Canvas {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteDC(self.dc);
            let _ = DeleteObject(self.bitmap.into());
        }
    }
}

impl Canvas {
    pub fn new() -> Result<Self> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: W as i32,
                biHeight: -(H as i32),
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        unsafe {
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0)?;
            let dc = CreateCompatibleDC(None);
            let canvas = Self {
                dc,
                bitmap,
                bits: bits.cast(),
            };
            if dc.is_invalid()
                || bits.is_null()
                || SelectObject(dc, bitmap.into()).is_invalid()
                || SetBkMode(dc, TRANSPARENT) == 0
            {
                return Err("cannot create memory canvas".into());
            }
            Ok(canvas)
        }
    }

    pub fn capture(&mut self) -> Result<()> {
        unsafe {
            let screen = GetDC(None);
            if screen.is_invalid() {
                return Err("no screen device context".into());
            }
            let result = BitBlt(
                self.dc,
                0,
                0,
                W as i32,
                H as i32,
                Some(screen),
                0,
                0,
                SRCCOPY | CAPTUREBLT,
            );
            ReleaseDC(None, screen);
            result?;
            GdiFlush().ok()?;
        }
        Ok(())
    }

    pub fn pixels(&mut self) -> &mut [u32] {
        // Drain deferred drawing before accessing the DIB through its CPU mapping.
        unsafe {
            let _ = GdiFlush();
            std::slice::from_raw_parts_mut(self.bits, W * H)
        }
    }

    pub fn bgra(&mut self) -> &[u8] {
        let data = self.pixels();
        unsafe { std::slice::from_raw_parts(data.as_ptr().cast(), W * H * 4) }
    }

    pub fn fill(&mut self, x: i32, y: i32, width: i32, height: i32, color: u32) {
        let pixels = self.pixels();
        for row in y.max(0)..(y + height).min(H as i32) {
            let start = row as usize * W;
            let left = x.clamp(0, W as i32) as usize;
            let right = (x + width).clamp(0, W as i32) as usize;
            pixels[start + left..start + right].fill(color);
        }
    }

    pub fn text(&mut self, x: i32, y: i32, px: i32, color: u32, text: &str) -> Result<Rect> {
        let face = if text.is_ascii() {
            w!("Segoe UI")
        } else {
            w!("Microsoft YaHei UI")
        };
        let chars: Vec<_> = text.encode_utf16().collect();
        let mut size = SIZE::default();
        unsafe {
            let font = CreateFontW(
                -px,
                0,
                0,
                0,
                500,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                ANTIALIASED_QUALITY,
                0,
                face,
            );
            if font.is_invalid() {
                return Err("cannot create fixture font".into());
            }
            let old = SelectObject(self.dc, font.into());
            let rgb = COLORREF(color.swap_bytes() >> 8);
            let ok = !old.is_invalid()
                && SetTextColor(self.dc, rgb).0 != u32::MAX
                && GetTextExtentPoint32W(self.dc, &chars, &mut size).as_bool()
                && TextOutW(self.dc, x, y, &chars).as_bool();
            SelectObject(self.dc, old);
            let _ = DeleteObject(font.into());
            if !ok {
                return Err("cannot draw fixture text".into());
            }
        }
        Ok(Rect {
            x0: x,
            y0: y,
            x1: x + size.cx,
            y1: y + size.cy,
            confidence: 1.,
        })
    }
}
