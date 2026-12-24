//! Reuse one DirectX session and at most three shape-specific bindings. All WinRT calls stay
//! on a single worker. The caller can retire the worker without a blocking join.
use super::{NativeResult, OcrError, PpOcr, DETECTOR};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TryRecvError};
use std::time::{Duration, Instant};
use windows::{
    core::{Interface, HSTRING},
    Security::Cryptography::CryptographicBuffer,
    Storage::Streams::{InMemoryRandomAccessStream, RandomAccessStreamReference},
    Win32::Foundation::{CloseHandle, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0},
    Win32::System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
    Win32::System::WinRT::{
        RoInitialize, RoUninitialize, ML::ITensorNative, RO_INIT_MULTITHREADED,
    },
    AI::MachineLearning::{
        LearningModel, LearningModelBinding, LearningModelDevice, LearningModelDeviceKind,
        LearningModelSession, TensorFloat,
    },
};

type Size = (usize, usize);

const MAX_BINDINGS: usize = 3;

fn supported(size: Size) -> bool {
    matches!(size, (960, 128 | 160) | (1152, 160) | (1024, 160))
}

fn enough_memory() -> bool {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut m = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut m) }.is_ok()
        && has_room(m.ullTotalPhys, m.ullAvailPhys, m.ullAvailPageFile)
}

fn has_room(total: u64, free: u64, commit: u64) -> bool {
    total > 8 << 30 && crate::engine_gpu_gate::headroom_allows_gpu(free, commit)
}

fn qualified(id: Option<windows::Graphics::DisplayAdapterId>) -> Option<()> {
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1};
    let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }.ok()?;
    for index in 0..32 {
        let adapter = unsafe { factory.EnumAdapters1(index) }.ok()?;
        let desc = unsafe { adapter.GetDesc1() }.ok()?;
        if id.is_some_and(|id| {
            (id.LowPart, id.HighPart) != (desc.AdapterLuid.LowPart, desc.AdapterLuid.HighPart)
        }) {
            continue;
        }
        let name = String::from_utf16_lossy(&desc.Description);
        if desc.VendorId == 0x10de
            && desc.DedicatedVideoMemory >= 4 << 30
            && name.trim_end_matches('\0') == "NVIDIA GeForce RTX 5060 Laptop GPU"
        {
            return Some(());
        }
    }
    None
}

struct Binding {
    session: LearningModelSession,
    binding: LearningModelBinding,
    input: TensorFloat,
    output: HSTRING,
    name: HSTRING,
    size: Size,
}

impl Binding {
    fn open(size: Size) -> Option<Self> {
        if !enough_memory() || !crate::engine_gpu_gate::discrete_gpu_present() {
            return None;
        }
        // Reject other GPUs before parsing the model or creating a device.
        // Check again with the adapter Windows ML actually selected.
        qualified(None)?;
        // The inbox Windows ML runtime on this target supports IR 9. Limit
        // this in-memory compatibility edit to the audited embedded graph.
        let digest = crate::sha256::digest_reader(&mut &DETECTOR[..]).ok()?;
        if crate::sha256::encode_hex(&digest)
            != "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f"
            || !DETECTOR.starts_with(&[8, 10])
        {
            return None;
        }
        let mut bytes = DETECTOR.to_vec();
        bytes[1] = 9;
        let stream = InMemoryRandomAccessStream::new().ok()?;
        let buffer = CryptographicBuffer::CreateFromByteArray(&bytes).ok()?;
        if stream.WriteAsync(&buffer).ok()?.join().ok()? as usize != bytes.len() {
            return None;
        }
        stream.Seek(0).ok()?;
        let reference = RandomAccessStreamReference::CreateFromStream(&stream).ok()?;
        let model = LearningModel::LoadFromStream(&reference).ok()?;

        let device =
            LearningModelDevice::Create(LearningModelDeviceKind::DirectXHighPerformance).ok()?;
        qualified(Some(device.AdapterId().ok()?))?;

        let session = LearningModelSession::CreateFromModelOnDevice(&model, &device).ok()?;
        let id = session.Device().ok()?.AdapterId().ok()?;
        if device.AdapterId().ok()? != id {
            return None;
        }
        let name = model.InputFeatures().ok()?.GetAt(0).ok()?.Name().ok()?;
        let output = model.OutputFeatures().ok()?.GetAt(0).ok()?.Name().ok()?;
        Self::prepare(session, name, output, size)
    }
    fn prepare(
        session: LearningModelSession,
        name: HSTRING,
        output: HSTRING,
        size: Size,
    ) -> Option<Self> {
        if !enough_memory() || !supported(size) {
            return None;
        }
        let binding = LearningModelBinding::CreateFromSession(&session).ok()?;
        let zeros = vec![0.; 3 * size.0 * size.1];
        let input = TensorFloat::CreateFromShapeArrayAndDataArray(
            &[1, 3, size.1 as i64, size.0 as i64],
            &zeros,
        )
        .ok()?;
        binding.Bind(&name, &input).ok()?;
        let mut state = Self {
            session,
            binding,
            input,
            output,
            name,
            size,
        };
        state.run(&zeros)?;
        Some(state)
    }
    fn run(&mut self, data: &[f32]) -> Option<Vec<f32>> {
        let n = self.size.0 * self.size.1;
        if data.len() != 3 * n {
            return None;
        }
        let native = self.input.cast::<ITensorNative>().ok()?;
        let mut dst = std::ptr::null_mut();
        let mut cap = 0;
        // The input tensor is owned by this worker. Evaluate is synchronous,
        // so there is no outstanding reader of the previous input.
        unsafe { native.GetBuffer(&mut dst, &mut cap) }.ok()?;
        let len = std::mem::size_of_val(data);
        if dst.is_null() || (cap as usize) < len {
            return None;
        }
        // The source slice does not alias the tensor. Copy bytes, without
        // assuming the alignment of the WinRT byte buffer.
        unsafe { std::ptr::copy_nonoverlapping(data.as_ptr().cast::<u8>(), dst, len) };
        let result = self.session.Evaluate(&self.binding, &HSTRING::new()).ok()?;
        if !result.Succeeded().ok()? {
            return None;
        }
        let output = result
            .Outputs()
            .ok()?
            .Lookup(&self.output)
            .ok()?
            .cast::<TensorFloat>()
            .ok()?;
        let mut shape = [0i64; 4];
        let dims = output.Shape().ok()?;
        if dims.Size().ok()? != 4
            || dims.GetMany(0, &mut shape).ok()? != 4
            || shape != [1, 1, self.size.1 as i64, self.size.0 as i64]
        {
            return None;
        }
        let mut map = vec![0.; n];
        if output.GetAsVectorView().ok()?.GetMany(0, &mut map).ok()? as usize != n
            || !map.iter().all(|x| (0.0..=1.0).contains(x))
        {
            return None;
        }
        Some(map)
    }
}

// Every App instance launches its own Core. The worker holds this
// session-local mutex until it has released the DirectX objects.
struct Lease(HANDLE);

impl Lease {
    fn acquire(name: &HSTRING) -> Option<Self> {
        // Default security descriptor. A second reader never waits for a slot.
        let handle = unsafe { CreateMutexW(None, false, name) }.ok()?;
        match unsafe { WaitForSingleObject(handle, 0) } {
            WAIT_OBJECT_0 | WAIT_ABANDONED => Some(Self(handle)),
            _ => {
                let _ = unsafe { CloseHandle(handle) };
                None
            }
        }
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        // Only the worker that acquired this mutex can release it.
        unsafe {
            let _ = ReleaseMutex(self.0);
            let _ = CloseHandle(self.0);
        }
    }
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

enum Request {
    Prepare(Size),
    Detect(Size, Vec<f32>),
}

struct Lane {
    tx: SyncSender<Request>,
    prepared: Vec<Size>,
    rx: Receiver<Vec<f32>>,
    pending: Option<Instant>,
}
impl Lane {
    fn start(size: Size) -> Option<Self> {
        let (tx, requests) = sync_channel::<Request>(1);
        let (responses, rx) = sync_channel(1);
        std::thread::Builder::new()
            .name("ocr-directx".into())
            .spawn(move || -> Option<()> {
                let _lease = Lease::acquire(&HSTRING::from(r"Local\MeowcalSub.DirectX.Ocr.v1"))?;
                unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.ok()?;
                let _apt = Apartment;
                let mut bindings = vec![Binding::open(size)?];
                responses.try_send(Vec::new()).ok()?;
                for request in requests {
                    let reply = match request {
                        Request::Prepare(shape) => {
                            if bindings.len() >= MAX_BINDINGS {
                                return None;
                            }
                            let first = bindings.first()?;
                            bindings.push(Binding::prepare(
                                first.session.clone(),
                                first.name.clone(),
                                first.output.clone(),
                                shape,
                            )?);
                            Vec::new()
                        }
                        Request::Detect(shape, pixels) => bindings
                            .iter_mut()
                            .find(|b| b.size == shape)?
                            .run(&pixels)?,
                    };
                    responses.try_send(reply).ok()?;
                }
                Some(())
            })
            .ok()?;
        Some(Self {
            tx,
            rx,
            pending: Some(Instant::now()),
            prepared: vec![size],
        })
    }
    fn poll(&mut self, size: Size) -> Option<bool> {
        if let Some(t) = self.pending {
            match self.rx.try_recv() {
                Ok(v) if v.is_empty() => self.pending = None,
                Err(TryRecvError::Empty) if t.elapsed() < Duration::from_secs(10) => {
                    return Some(false)
                }
                _ => return None,
            }
        }
        if !self.prepared.contains(&size) {
            if !supported(size) || self.prepared.len() >= MAX_BINDINGS {
                return None;
            }
            self.tx.try_send(Request::Prepare(size)).ok()?;
            self.pending = Some(Instant::now());
            self.prepared.push(size);
            return Some(false);
        }
        Some(true)
    }
    fn detect(&mut self, shape: (usize, usize), data: &[f32]) -> Option<Vec<f32>> {
        if self.pending.is_some()
            || !self.prepared.contains(&shape)
            || data.len() != 3 * shape.0 * shape.1
        {
            return None;
        }
        self.tx
            .try_send(Request::Detect(shape, data.to_vec()))
            .ok()?;
        self.rx.recv_timeout(Duration::from_millis(60)).ok()
    }
}

/// The app already schedules independent areas and drops unchanged frames.
/// Reuse a binding, never a result, across reads of the same supported size.
#[derive(Default)]
pub(crate) struct Detector {
    lane: Option<Lane>,
    previous: bool,
    failed: bool,
    reported: bool,
}

impl Detector {
    pub(crate) fn reset(&mut self) {
        self.previous = false;
        self.lane = None;
        self.reported = false;
    }

    pub(crate) fn read(
        &mut self,
        reader: &PpOcr,
        pixels: &[u8],
        width: u32,
        height: u32,
    ) -> Result<NativeResult, OcrError> {
        let size = super::detect::input_size(width as usize, height as usize).unwrap_or_default();
        let eligible = crate::protocol::directx_frame(width, height)
            && supported(size)
            && reader.pack.is_none()
            && reader.threads() == 4;
        let stable = std::mem::replace(&mut self.previous, eligible) && eligible;
        if !self.failed
            && (self.lane.is_some() || stable)
            && (!enough_memory() || crate::hy_mt_runtime::cpu_locked())
        {
            self.retire();
        }
        if self.failed || !stable {
            if self.reported && !self.failed {
                eprintln!("OCR detector: RTen on changed input");
                self.reported = false;
            }
            return reader.recognize_bgra(pixels, width, height);
        }
        if self.lane.is_none() {
            self.lane = Lane::start(size);
            if self.lane.is_none() {
                self.retire();
            }
            return reader.recognize_bgra(pixels, width, height);
        }
        match self.lane.as_mut().and_then(|x| x.poll(size)) {
            Some(true) => {}
            Some(false) => return reader.recognize_bgra(pixels, width, height),
            None => {
                self.retire();
                return reader.recognize_bgra(pixels, width, height);
            }
        }
        reader.read_with(pixels, width, height, |image| {
            reader.detect_with(image, |shape, data| {
                let output = self.lane.as_mut()?.detect(shape, data);
                if output.is_none() {
                    self.retire();
                } else if !self.reported {
                    self.reported = true;
                    eprintln!("OCR detector: DirectX active");
                }
                output
            })
        })
    }

    fn retire(&mut self) {
        self.lane = None;
        self.failed = true;
        eprintln!("OCR detector: using RTen for the rest of this reader process");
    }
}

#[cfg(test)]
#[path = "directx_tests.rs"]
mod tests;
