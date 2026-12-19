//! Persistent Windows.Graphics.Capture sessions for GPU-rendered content.

use super::d3d;
use super::frame::copy_selection;
use super::latest_frame::LatestFrame;
use super::{CaptureError, CaptureResult};
use crate::capture_target::CaptureMonitor;
use crate::config::CaptureRegion;
use crate::sync_utils::lock_or_recover;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tracing::{info, warn};

use windows::core::IInspectable;
use windows::Foundation::{TimeSpan, TypedEventHandler};
use windows::Graphics::Capture::{
    Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
};
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Win32::Graphics::Direct3D11::{ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D};
use windows::Win32::Graphics::Gdi::HMONITOR;
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;

/// Keep the device and pool alive across captures to avoid a flashing border.
pub struct ScreenCaptureSession {
    monitor: CaptureMonitor,
    item: GraphicsCaptureItem,
    closed_token: i64,
    frames: Arc<LatestFrame<Direct3D11CaptureFrame>>,
    d3d_device: ID3D11Device,
    d3d_context: ID3D11DeviceContext,
    frame_pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    full_width: u32,
    full_height: u32,
    staging_texture: Option<ID3D11Texture2D>,
}

impl ScreenCaptureSession {
    fn new(monitor: &CaptureMonitor, device: Option<ID3D11Device>) -> Result<Self, CaptureError> {
        info!("Creating persistent screen capture session...");

        if !is_graphics_capture_supported() {
            return Err(CaptureError::GraphicsCaptureError(
                "Windows.Graphics.Capture is not supported. Requires Windows 10 1803+.".to_string(),
            ));
        }

        let d3d_device = device
            .map_or_else(d3d::create_d3d_device, Ok)
            .map_err(|e| CaptureError::D3DError(format!("Failed to create D3D device: {}", e)))?;

        let d3d_context = unsafe {
            d3d_device
                .GetImmediateContext()
                .map_err(|e| CaptureError::D3DError(format!("Failed to get D3D context: {}", e)))?
        };

        let monitor_handle =
            crate::display_monitor::handle(monitor).map_err(|_| CaptureError::DisplayChanged)?;

        let item = create_capture_item_for_monitor(monitor_handle)?;
        let frames = Arc::new(LatestFrame::new());
        let on_close = Arc::downgrade(&frames);
        let closed_token = item
            .Closed(
                &TypedEventHandler::<GraphicsCaptureItem, IInspectable>::new(move |_, _| {
                    if let Some(frames) = on_close.upgrade() {
                        frames.close();
                    }
                    Ok(())
                }),
            )
            .map_err(|e| CaptureError::GraphicsCaptureError(e.to_string()))?;

        let item_size = item.Size().map_err(|e| {
            CaptureError::GraphicsCaptureError(format!("Failed to get item size: {}", e))
        })?;

        if item_size.Width != monitor.bounds.width || item_size.Height != monitor.bounds.height {
            return Err(CaptureError::DisplayChanged);
        }
        let full_width = item_size.Width as u32;
        let full_height = item_size.Height as u32;
        info!("Capture size: {}x{}", full_width, full_height);

        let device = d3d::create_direct3d_device(&d3d_device).map_err(|e| {
            CaptureError::D3DError(format!("Failed to create Direct3D device: {}", e))
        })?;

        // One buffer can be pending while Windows writes the next frame.
        let frame_pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &device,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            item_size,
        )
        .map_err(|e| {
            CaptureError::GraphicsCaptureError(format!("Failed to create frame pool: {}", e))
        })?;

        let session = frame_pool.CreateCaptureSession(&item).map_err(|e| {
            CaptureError::GraphicsCaptureError(format!("Failed to create capture session: {}", e))
        })?;

        // The pointer is not part of the picture: resting on a subtitle, it is
        // read as a letter. Needs Windows 10 2004; older builds keep it.
        if let Err(error) = session.SetIsCursorCaptureEnabled(false) {
            warn!(%error, "Could not keep the pointer out of the capture");
        }

        // Hiding the border needs build 20348 (Windows 11). On Windows 10 this fails,
        // capture keeps the yellow border, and Home explains it once (`border_shown`).
        match session.SetIsBorderRequired(false) {
            Ok(_) => info!("✅ Screen capture border disabled"),
            Err(e) => warn!(
                "⚠️ Could not disable capture border (requires Windows build 20348 or later): {}",
                e
            ),
        }

        // Request at most one update per 50 ms (100 ns ticks). Older Windows
        // versions can still deliver frames at their normal refresh rate.
        let _ = session.SetMinUpdateInterval(TimeSpan { Duration: 500_000 });
        let on_frame = Arc::downgrade(&frames);
        frame_pool
            .FrameArrived(
                &TypedEventHandler::<Direct3D11CaptureFramePool, IInspectable>::new(
                    move |frame_pool, _| {
                        if let (Some(pool), Some(frames)) =
                            (frame_pool.as_ref(), on_frame.upgrade())
                        {
                            if let Ok(frame) = pool.TryGetNextFrame() {
                                frames.publish(frame);
                            }
                        }
                        Ok(())
                    },
                ),
            )
            .map_err(|e| {
                CaptureError::GraphicsCaptureError(format!(
                    "Failed to subscribe to frame events: {}",
                    e
                ))
            })?;

        session.StartCapture().map_err(|e| {
            CaptureError::GraphicsCaptureError(format!("Failed to start capture: {}", e))
        })?;

        info!("✅ Persistent capture session started");

        Ok(Self {
            monitor: monitor.clone(),
            item,
            closed_token,
            frames,
            d3d_device,
            d3d_context,
            frame_pool,
            session,
            full_width,
            full_height,
            staging_texture: None,
        })
    }

    fn capture_pixels(&mut self, region: &CaptureRegion) -> Result<Vec<u8>, CaptureError> {
        let frame = self.frames.current(Duration::from_millis(1500))?;

        let size = frame
            .ContentSize()
            .map_err(|e| CaptureError::GraphicsCaptureError(e.to_string()))?;
        if size.Width != self.full_width as i32 || size.Height != self.full_height as i32 {
            self.staging_texture = None;
            return Err(CaptureError::DisplayChanged);
        }

        self.frames.check_open()?;
        let surface = frame.Surface().map_err(|e| {
            CaptureError::GraphicsCaptureError(format!("Failed to get frame surface: {}", e))
        })?;

        let source_texture: ID3D11Texture2D = d3d::get_d3d_interface_from_object(&surface)
            .map_err(|e| {
                CaptureError::D3DError(format!("Failed to get texture from surface: {}", e))
            })?;

        copy_selection(
            &self.d3d_device,
            &self.d3d_context,
            &source_texture,
            (self.full_width, self.full_height),
            region,
            &mut self.staging_texture,
        )
    }

    /// Capture a specific region of the screen.
    pub fn capture_region(
        &mut self,
        region: &CaptureRegion,
    ) -> Result<CaptureResult, CaptureError> {
        // Reject invalid input before accessing the frame or changing the texture.
        self.monitor
            .desktop_region(*region)
            .map_err(|error| CaptureError::InvalidRegion(error.to_string()))?;

        crate::display_monitor::handle(&self.monitor).map_err(|_| CaptureError::DisplayChanged)?;
        let cropped = self.capture_pixels(region)?;
        self.frames.check_open()?;

        Ok(CaptureResult::new(
            cropped,
            region.width as u32,
            region.height as u32,
        ))
    }

    /// Close the capture session and release resources.
    pub fn close(&self) {
        info!("Closing capture session...");
        self.frames.close();
        let _ = self.session.Close();
        let _ = self.frame_pool.Close();
        let _ = self.item.RemoveClosed(self.closed_token);
    }
}

impl Drop for ScreenCaptureSession {
    fn drop(&mut self) {
        self.close();
    }
}

lazy_static::lazy_static! {
    static ref CAPTURE_SESSION: Mutex<Option<ScreenCaptureSession>> = Mutex::new(None);
}

/// Initialize the global capture session.
/// Call this once when starting translation.
pub fn init_capture_session(monitor: &CaptureMonitor) -> Result<(), CaptureError> {
    init_with_device(monitor, None)
}

pub(crate) fn init_with_device(
    monitor: &CaptureMonitor,
    device: Option<ID3D11Device>,
) -> Result<(), CaptureError> {
    let mut session = lock_or_recover(&CAPTURE_SESSION);
    if session
        .as_ref()
        .is_none_or(|session| &session.monitor != monitor)
    {
        *session = Some(ScreenCaptureSession::new(monitor, device)?);
    }
    Ok(())
}

/// Close the global capture session.
/// Call this when stopping translation.
pub fn close_capture_session() {
    let mut session = lock_or_recover(&CAPTURE_SESSION);
    let _ = session.take();
}

/// Capture a region using the persistent session.
pub fn capture_with_session(
    monitor: &CaptureMonitor,
    region: &CaptureRegion,
) -> Result<CaptureResult, CaptureError> {
    let mut session = lock_or_recover(&CAPTURE_SESSION);
    match session.as_mut() {
        Some(s) if &s.monitor == monitor => s.capture_region(region),
        Some(_) => Err(CaptureError::GraphicsCaptureError(
            "Capture session belongs to another display".into(),
        )),
        None => Err(CaptureError::GraphicsCaptureError(
            "Capture session not initialized. Call init_capture_session() first.".to_string(),
        )),
    }
}

/// Check if the Graphics Capture API is supported on this system
pub fn is_graphics_capture_supported() -> bool {
    GraphicsCaptureSession::IsSupported().unwrap_or(false)
}

/// Create a GraphicsCaptureItem for the selected monitor
fn create_capture_item_for_monitor(
    monitor_handle: HMONITOR,
) -> Result<GraphicsCaptureItem, CaptureError> {
    let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
        .map_err(|e| {
            CaptureError::GraphicsCaptureError(format!("Failed to get capture interop: {}", e))
        })?;

    unsafe {
        interop.CreateForMonitor(monitor_handle).map_err(|e| {
            CaptureError::GraphicsCaptureError(format!(
                "Failed to create capture item for monitor: {}",
                e
            ))
        })
    }
}

/// Capture a region using a one-shot session (original API, creates new session each time)
/// This is kept for compatibility but the persistent session is preferred.
pub fn capture_region_graphics(
    monitor: &CaptureMonitor,
    region: &CaptureRegion,
) -> Result<CaptureResult, CaptureError> {
    // Use the persistent session if available
    let session = lock_or_recover(&CAPTURE_SESSION);
    if session
        .as_ref()
        .is_some_and(|session| &session.monitor == monitor)
    {
        drop(session); // Release lock
        return capture_with_session(monitor, region);
    }
    drop(session);

    // Otherwise create a one-shot session
    let mut session = ScreenCaptureSession::new(monitor, None)?;
    session.capture_region(region)
}
