//! Synchronous Windows ML probe. The product's subtitle layout gate would run these sizes on CPU.
use crate::{adapter, engine_gpu_gate::adapter_flag, reader::DETECTOR, Result};
use sha2::{Digest, Sha256};
use windows::{
    core::{Interface, HSTRING},
    Security::Cryptography::CryptographicBuffer,
    Storage::Streams::{InMemoryRandomAccessStream, RandomAccessStreamReference},
    Win32::{
        Foundation::LUID,
        Graphics::{
            DXCore::{
                DXCoreCreateAdapterFactory, IDXCoreAdapter, IDXCoreAdapterFactory, IsIntegrated,
            },
            Dxgi::{CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory4},
        },
        System::WinRT::{RoInitialize, RoUninitialize, ML::ITensorNative, RO_INIT_MULTITHREADED},
    },
    AI::MachineLearning::{
        LearningModel, LearningModelBinding, LearningModelDevice, LearningModelDeviceKind,
        LearningModelSession, TensorFloat,
    },
};

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

pub struct DirectX {
    session: LearningModelSession,
    binding: LearningModelBinding,
    input: TensorFloat,
    output: HSTRING,
    adapter: adapter::Adapter,
    _apartment: Apartment,
}

impl DirectX {
    pub fn new(w: usize, h: usize) -> Result<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        let apartment = Apartment;
        if !adapter::enough_memory() {
            return Err("insufficient memory for DirectX".into());
        }
        let device = LearningModelDevice::Create(LearningModelDeviceKind::DirectXHighPerformance)?;
        let id = device.AdapterId()?;
        let adapter = adapter::Adapter::open(id).ok_or("DirectX adapter failed Core checks")?;
        let luid = LUID {
            LowPart: id.LowPart,
            HighPart: id.HighPart,
        };
        let factory: IDXCoreAdapterFactory = unsafe { DXCoreCreateAdapterFactory()? };
        let core: IDXCoreAdapter = unsafe { factory.GetAdapterByLuid(&luid)? };
        if adapter_flag(&core, IsIntegrated) != Some(false) {
            return Err("Windows ML did not select a discrete GPU".into());
        }
        let factory: IDXGIFactory4 = unsafe { CreateDXGIFactory1()? };
        let dxgi: IDXGIAdapter1 = unsafe { factory.EnumAdapterByLuid(luid)? };
        let desc = unsafe { dxgi.GetDesc1()? };
        let label = String::from_utf16_lossy(&desc.Description);

        // Match Core's inbox Windows ML compatibility edit only for the pinned graph.
        if Sha256::digest(DETECTOR)
            .iter()
            .map(|v| format!("{v:02x}"))
            .collect::<String>()
            != "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f"
            || !DETECTOR.starts_with(&[8, 10])
        {
            return Err("unexpected detector graph".into());
        }
        let mut bytes = DETECTOR.to_vec();
        bytes[1] = 9;
        let stream = InMemoryRandomAccessStream::new()?;
        let buffer = CryptographicBuffer::CreateFromByteArray(&bytes)?;
        if stream.WriteAsync(&buffer)?.join()? as usize != bytes.len() {
            return Err("incomplete detector stream".into());
        }
        stream.Seek(0)?;
        let model = LearningModel::LoadFromStream(&RandomAccessStreamReference::CreateFromStream(
            &stream,
        )?)?;
        let session = LearningModelSession::CreateFromModelOnDevice(&model, &device)?;
        if session.Device()?.AdapterId()? != id {
            return Err("Windows ML session changed adapters".into());
        }
        eprintln!("DirectX {w}x{h} on {}", label.trim_end_matches('\0'));
        let binding = LearningModelBinding::CreateFromSession(&session)?;
        let input = TensorFloat::CreateFromShapeArrayAndDataArray(
            &[1, 3, h as i64, w as i64],
            &vec![0.; 3 * w * h],
        )?;
        binding.Bind(&model.InputFeatures()?.GetAt(0)?.Name()?, &input)?;
        let output = model.OutputFeatures()?.GetAt(0)?.Name()?;
        Ok(Self {
            session,
            binding,
            input,
            output,
            adapter,
            _apartment: apartment,
        })
    }

    pub fn run(&self, data: &[f32], w: usize, h: usize) -> Result<Vec<f32>> {
        self.adapter.check().ok_or("GPU lost or over budget")?;
        let mut dst = std::ptr::null_mut();
        let mut cap = 0;
        let native = self.input.cast::<ITensorNative>()?;
        unsafe { native.GetBuffer(&mut dst, &mut cap)? };
        let len = std::mem::size_of_val(data);
        if dst.is_null() || (cap as usize) < len {
            return Err("short Windows ML input".into());
        }
        // The binding owns this buffer across synchronous evaluations.
        unsafe { std::ptr::copy_nonoverlapping(data.as_ptr().cast(), dst, len) };
        let result = self.session.Evaluate(&self.binding, &HSTRING::new())?;
        if !result.Succeeded()? {
            return Err("Windows ML evaluation failed".into());
        }
        let output = result
            .Outputs()?
            .Lookup(&self.output)?
            .cast::<TensorFloat>()?;
        let mut shape = [0; 4];
        let mut map = vec![0.; w * h];
        if output.Shape()?.Size()? != 4
            || output.Shape()?.GetMany(0, &mut shape)? != 4
            || shape != [1, 1, h as i64, w as i64]
            || output.GetAsVectorView()?.GetMany(0, &mut map)? as usize != map.len()
            || !map.iter().all(|p| (0.0..=1.0).contains(p))
        {
            return Err("invalid Windows ML probability map".into());
        }
        Ok(map)
    }
}
