//! One reusable binding on the system DirectX provider. All WinRT calls stay
//! on a single worker. The caller can retire the worker without a blocking join.
use super::{NativeResult, OcrError, PpOcr, DETECTOR};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{sync_channel, Receiver, SyncSender, TryRecvError},
};
use std::time::{Duration, Instant};
use windows::{
    core::{Interface, HSTRING},
    Security::Cryptography::CryptographicBuffer,
    Storage::Streams::{InMemoryRandomAccessStream, RandomAccessStreamReference},
    Win32::System::WinRT::{
        RoInitialize, RoUninitialize, ML::ITensorNative, RO_INIT_MULTITHREADED,
    },
    AI::MachineLearning::{
        LearningModel, LearningModelBinding, LearningModelDevice, LearningModelDeviceKind,
        LearningModelSession, TensorFloat,
    },
};

const SOURCE: (u32, u32) = (1024, 150);
const SIZE: (usize, usize) = (1024, 160);
const N: usize = SIZE.0 * SIZE.1;

fn enough_memory() -> bool {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut m = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut m) }.is_ok()
        && m.ullTotalPhys > 8 << 30
        && crate::engine_gpu_gate::headroom_allows_gpu(m.ullAvailPhys, m.ullAvailPageFile)
}

fn qualified(id: windows::Graphics::DisplayAdapterId) -> Option<()> {
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1};
    let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }.ok()?;
    for index in 0..32 {
        let adapter = unsafe { factory.EnumAdapters1(index) }.ok()?;
        let desc = unsafe { adapter.GetDesc1() }.ok()?;
        if (id.LowPart, id.HighPart) != (desc.AdapterLuid.LowPart, desc.AdapterLuid.HighPart) {
            continue;
        }
        let name = String::from_utf16_lossy(&desc.Description);
        return (desc.VendorId == 0x10de
            && desc.DedicatedVideoMemory >= 4 << 30
            && name.contains("RTX 5060 Laptop GPU"))
        .then_some(());
    }
    None
}

struct Binding {
    session: LearningModelSession,
    binding: LearningModelBinding,
    input: TensorFloat,
    output: HSTRING,
}

impl Binding {
    fn open() -> Option<Self> {
        if !enough_memory() || !crate::engine_gpu_gate::discrete_gpu_present() {
            return None;
        }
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
        qualified(device.AdapterId().ok()?)?;

        let session = LearningModelSession::CreateFromModelOnDevice(&model, &device).ok()?;
        let id = session.Device().ok()?.AdapterId().ok()?;
        if device.AdapterId().ok()? != id {
            return None;
        }
        let binding = LearningModelBinding::CreateFromSession(&session).ok()?;
        let input =
            TensorFloat::CreateFromShapeArrayAndDataArray(&[1, 3, 160, 1024], &vec![0.; 3 * N])
                .ok()?;
        let name = model.InputFeatures().ok()?.GetAt(0).ok()?.Name().ok()?;
        let output = model.OutputFeatures().ok()?.GetAt(0).ok()?.Name().ok()?;
        binding.Bind(&name, &input).ok()?;
        let mut owner = Self {
            session,
            binding,
            input,
            output,
        };
        owner.run(&vec![0.; 3 * N])?;

        Some(owner)
    }

    fn run(&mut self, data: &[f32]) -> Option<Vec<f32>> {
        if data.len() != 3 * N {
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
            || shape != [1, 1, 160, 1024]
        {
            return None;
        }
        let mut map = vec![0.; N];
        if output.GetAsVectorView().ok()?.GetMany(0, &mut map).ok()? as usize != N
            || !map.iter().all(|x| (0.0..=1.0).contains(x))
        {
            return None;
        }
        Some(map)
    }
}

static OCCUPIED: AtomicBool = AtomicBool::new(false);
struct Lease;
impl Drop for Lease {
    fn drop(&mut self) {
        OCCUPIED.store(false, Ordering::Release)
    }
}
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

struct Lane {
    tx: SyncSender<Vec<f32>>,
    rx: Receiver<Vec<f32>>,
    pending: Option<Instant>,
}
impl Lane {
    fn start() -> Option<Self> {
        OCCUPIED
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()?;
        let lease = Lease;
        let (tx, requests) = sync_channel::<Vec<f32>>(1);
        let (responses, rx) = sync_channel(1);
        std::thread::Builder::new()
            .name("ocr-directx".into())
            .spawn(move || -> Option<()> {
                let _lease = lease;
                unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.ok()?;
                let _apt = Apartment;
                let mut binding = Binding::open()?;
                responses.try_send(Vec::new()).ok()?;
                for pixels in requests {
                    responses.try_send(binding.run(&pixels)?).ok()?;
                }
                Some(())
            })
            .ok()?;
        Some(Self {
            tx,
            rx,
            pending: Some(Instant::now()),
        })
    }
    fn poll(&mut self) -> Option<bool> {
        if let Some(t) = self.pending {
            match self.rx.try_recv() {
                Ok(v) if v.is_empty() => self.pending = None,
                Err(TryRecvError::Empty) if t.elapsed() < Duration::from_secs(10) => {
                    return Some(false)
                }
                _ => return None,
            }
        }
        Some(true)
    }
    fn detect(&mut self, shape: (usize, usize), data: &[f32]) -> Option<Vec<f32>> {
        if shape != SIZE || data.len() != 3 * N {
            return None;
        }
        self.tx.try_send(data.to_vec()).ok()?;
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
        let eligible = (width, height) == SOURCE && reader.pack.is_none() && reader.threads() == 4;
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
            self.lane = Lane::start();
            if self.lane.is_none() {
                self.retire();
            }
            return reader.recognize_bgra(pixels, width, height);
        }
        match self.lane.as_mut().and_then(Lane::poll) {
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
mod tests {
    use super::*;

    #[test]
    fn a_disconnected_binding_falls_back_and_cannot_replay_a_map() {
        let (tx, requests) = sync_channel(1);
        let (responses, rx) = sync_channel(1);
        drop((requests, responses));
        let mut detector = Detector {
            lane: Some(Lane {
                tx,
                rx,
                pending: None,
            }),
            previous: true,
            ..Default::default()
        };
        let mut reader = PpOcr::new().unwrap();
        reader.limit_threads(Some(4));
        let frame = vec![255; 1024 * 150 * 4];
        let result = detector.read(&reader, &frame, 1024, 150).unwrap();
        assert!(result.lines.is_empty());
        assert!(detector.failed && detector.lane.is_none());
        detector.reset();
        assert!(detector
            .read(&reader, &frame, 1024, 150)
            .unwrap()
            .lines
            .is_empty());
        assert!(detector.failed && detector.lane.is_none());
    }

    #[test]
    fn a_new_size_or_a_smaller_thread_budget_does_not_start_a_binding() {
        let mut reader = PpOcr::new().unwrap();
        reader.limit_threads(Some(4));
        let mut detector = Detector::default();
        for (w, h) in [(1024, 150), (960, 96), (1024, 150)] {
            let frame = vec![0; (w * h * 4) as usize];
            assert!(detector
                .read(&reader, &frame, w, h)
                .unwrap()
                .text
                .is_empty());
            assert!(detector.lane.is_none());
        }
        reader.limit_threads(Some(2));
        assert!(detector.read(&reader, &[], 1024, 150).is_err());
        assert!(!detector.previous && detector.lane.is_none());
    }
}
