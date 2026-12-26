use crate::Result;
use std::collections::BTreeMap;
use windows::{
    core::w,
    Win32::{
        Foundation::FILETIME,
        System::{
            Performance::*,
            Threading::{GetCurrentProcess, GetProcessTimes},
        },
    },
};

pub fn cpu() -> Result<f64> {
    let mut times = [FILETIME::default(); 4];
    unsafe {
        GetProcessTimes(
            GetCurrentProcess(),
            &mut times[0],
            &mut times[1],
            &mut times[2],
            &mut times[3],
        )?
    };
    let ticks = |t: FILETIME| (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime);
    Ok((ticks(times[2]) + ticks(times[3])) as f64 / 1e7)
}

type Engines = BTreeMap<String, i64>;

/// Raw GPU Engine utilization counters accumulate running time in 100 ns units.
/// Filter by the complete PID field so a concurrent build or player cannot count.
#[derive(Default)]
pub struct Gpu {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
    start: Engines,
}

impl Drop for Gpu {
    fn drop(&mut self) {
        unsafe {
            PdhCloseQuery(self.query);
        }
    }
}

impl Gpu {
    pub fn start() -> Option<Self> {
        let mut meter = Self::default();
        unsafe {
            if PdhOpenQueryW(None, 0, &mut meter.query) != 0
                || PdhAddEnglishCounterW(
                    meter.query,
                    w!(r"\GPU Engine(*)\Utilization Percentage"),
                    0,
                    &mut meter.counter,
                ) != 0
            {
                return None;
            }
        }
        meter.start = meter.sample()?;
        Some(meter)
    }

    fn sample(&self) -> Option<Engines> {
        let prefix = format!("pid_{}_", std::process::id());
        let mut values = Engines::new();
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            let (mut bytes, mut count) = (0, 0);
            if PdhGetRawCounterArrayW(self.counter, &mut bytes, &mut count, None) != PDH_MORE_DATA {
                return None;
            }
            // PDH stores both the records and their NUL-terminated names in this allocation.
            let mut items = vec![
                PDH_RAW_COUNTER_ITEM_W::default();
                (bytes as usize).div_ceil(size_of::<PDH_RAW_COUNTER_ITEM_W>())
            ];
            if PdhGetRawCounterArrayW(
                self.counter,
                &mut bytes,
                &mut count,
                Some(items.as_mut_ptr()),
            ) != 0
            {
                return None;
            }
            for item in items.get(..count as usize)? {
                let name = item.szName.to_string().ok()?;
                if name.starts_with(&prefix) && item.RawValue.CStatus <= 1 {
                    values.insert(name, item.RawValue.FirstValue);
                }
            }
        }
        (!values.is_empty()).then_some(values)
    }

    pub fn percent(&self, seconds: f64) -> Option<f64> {
        let end = self.sample()?;
        let mut elapsed = BTreeMap::<_, i64>::new();
        for (name, start) in &self.start {
            let delta = end.get(name)?.checked_sub(*start)?;
            if delta < 0 {
                return None;
            }
            // Several contexts can share one physical engine.
            *elapsed.entry(name.split("_engtype_").next()?).or_default() += delta;
        }
        Some(*elapsed.values().max()? as f64 / 1e5 / seconds)
    }
}
