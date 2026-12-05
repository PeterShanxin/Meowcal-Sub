use super::{
    clear_process, fatal_remote, kill_slot_for, remaining, spawn_initialized, Failure, KillSwitch,
    Request, StatusPoll, Transport,
};
use serde::de::DeserializeOwned;
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

struct CallOptions<'a> {
    method: &'a str,
    deadline: Instant,
    progress: Option<&'a (dyn Fn(String) + Send + Sync)>,
    cancelled: Option<&'a Arc<AtomicBool>>,
    drain_active_on_drop: bool,
}

pub(super) fn call<T: DeserializeOwned>(
    slot: &'static OnceLock<Mutex<Option<Transport>>>,
    method: &str,
    params: impl Into<Request>,
    timeout: Duration,
    progress: Option<&(dyn Fn(String) + Send + Sync)>,
    cancelled: Option<&Arc<AtomicBool>>,
    drain_active_on_drop: bool,
) -> Result<T, String> {
    if std::ptr::eq(slot, &super::TRANSLATION)
        && method == "ready"
        && super::readiness::installing()
    {
        return Err("CORE_INSTALL_BUSY: Translation engine is being installed".into());
    }
    let deadline = Instant::now() + timeout;
    let mut guard = acquire_slot(
        slot.get_or_init(|| Mutex::new(None)),
        deadline,
        method,
        cancelled,
    )?;
    call_locked(
        &mut guard,
        kill_slot_for(slot),
        params.into(),
        CallOptions {
            method,
            deadline,
            progress,
            cancelled,
            drain_active_on_drop,
        },
    )
}

pub(super) fn poll_status(
    slot: &Mutex<Option<Transport>>,
    kill_slot: &OnceLock<Mutex<Option<Arc<KillSwitch>>>>,
    timeout: Duration,
) -> Result<StatusPoll, String> {
    if std::ptr::eq(kill_slot, &super::TRANSLATION_KILL) && super::readiness::installing() {
        return Ok(StatusPoll::Busy);
    }
    let generation = super::readiness::generation()?;
    let mut guard = match slot.try_lock() {
        Ok(guard) => guard,
        Err(std::sync::TryLockError::WouldBlock) => return Ok(StatusPoll::Busy),
        Err(std::sync::TryLockError::Poisoned(_)) => {
            return Err("CORE_PROCESS_LOCK_POISONED".to_string())
        }
    };
    call_locked(
        &mut guard,
        kill_slot,
        json!({}).into(),
        CallOptions {
            method: "status",
            deadline: Instant::now() + timeout,
            progress: None,
            cancelled: None,
            drain_active_on_drop: false,
        },
    )
    .map(|status| {
        if std::ptr::eq(kill_slot, &super::TRANSLATION_KILL)
            && (super::readiness::installing()
                || super::readiness::generation().ok() != Some(generation))
        {
            StatusPoll::Busy
        } else {
            StatusPoll::Status(Box::new(status))
        }
    })
}

fn call_locked<T: DeserializeOwned>(
    guard: &mut Option<Transport>,
    kill_slot: &OnceLock<Mutex<Option<Arc<KillSwitch>>>>,
    mut params: Request,
    options: CallOptions<'_>,
) -> Result<T, String> {
    let CallOptions {
        method,
        deadline,
        progress,
        cancelled,
        drain_active_on_drop,
    } = options;
    if std::ptr::eq(kill_slot, &super::TRANSLATION_KILL)
        && method == "ready"
        && super::readiness::installing()
    {
        return Err("CORE_INSTALL_BUSY: Translation engine is being installed".into());
    }
    if cancelled.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        return Err("CORE_REQUEST_CANCELLED".to_string());
    }
    if std::ptr::eq(kill_slot, &super::TRANSLATION_KILL)
        && method == "complete"
        && super::recovering()
    {
        return Err("CORE_INFERENCE_RECOVERING: Translation engine is recovering".into());
    }
    if let Some(process) = guard.as_mut() {
        match process.has_exited() {
            Ok(true) => clear_process(guard, kill_slot),
            Ok(false) => {}
            Err(error) => {
                clear_process(guard, kill_slot);
                return Err(error);
            }
        }
    }
    if guard.is_none() {
        *guard = Some(spawn_initialized(kill_slot, deadline, method, cancelled)?);
    }
    let generation = if std::ptr::eq(kill_slot, &super::TRANSLATION_KILL) {
        super::readiness::generation()?
    } else {
        0
    };
    let request_timeout = remaining(deadline, method)?;
    let process = guard
        .as_mut()
        .ok_or_else(|| "CORE_NOT_RUNNING".to_string())?;
    if cancelled.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        return Err("CORE_REQUEST_CANCELLED".to_string());
    }
    let request_cancelled = if drain_active_on_drop {
        None
    } else {
        cancelled
    };
    if matches!(method, "automaticProfile" | "configureAutomatic") && !process.automatic_profile {
        return serde_json::from_value(serde_json::Value::Null).map_err(|e| e.to_string());
    }
    let started_cpu_only = process.cpu_only;
    let on_progress = |message: String| {
        if std::ptr::eq(kill_slot, &super::TRANSLATION_KILL)
            && message == meowcal_core::inference_health::CPU_LOCK_EVENT
        {
            if super::cpu_lock_is_gpu_failure(true, started_cpu_only) {
                super::recovery::lock_cpu();
            }
        } else if let Some(progress) = progress {
            progress(message);
        }
    };
    // Charge time spent waiting for the shared Core slot to the same cue.
    params.apply_cue_deadline(Instant::now())?;
    let cue_deadline = params.cue_deadline;
    let response = process.request(
        method,
        params,
        request_timeout,
        Some(&on_progress),
        request_cancelled,
    );
    let mut value = match response {
        Ok(value) => value,
        // Released Core reports a loopback HTTP timeout as TRANSPORT_ERROR.
        // Keep a healthy engine ready when its requested cue deadline elapsed.
        Err(Failure::Remote { code, .. }) if cue_timeout(&code, cue_deadline, Instant::now()) => {
            return Err(super::CUE_TIMEOUT.to_owned());
        }
        Err(Failure::Remote { code, message }) if !fatal_remote(&code) => {
            if std::ptr::eq(kill_slot, &super::TRANSLATION_KILL)
                && matches!(code.as_str(), "NOT_READY" | "TRANSPORT_ERROR")
            {
                super::invalidate_readiness();
            }
            return Err(format!("CORE_{code}: {message}"));
        }
        Err(Failure::Remote { code, message }) => {
            clear_process(guard, kill_slot);
            return Err(format!("CORE_{code}: {message}"));
        }
        Err(Failure::Fatal(message)) => {
            clear_process(guard, kill_slot);
            return Err(message);
        }
    };
    if std::ptr::eq(kill_slot, &super::TRANSLATION_KILL)
        && matches!(method, "status" | "ready" | "install" | "recoverInference")
    {
        if let Ok(status) = serde_json::from_value::<super::CoreStatus>(value.clone()) {
            if super::cpu_lock_is_gpu_failure(status.cpu_locked, started_cpu_only) {
                super::recovery::lock_cpu();
            }
            if !super::readiness::record(status, generation) {
                value["ready"] = json!(false);
            }
        }
    }
    match serde_json::from_value(value) {
        Ok(result) => Ok(result),
        Err(error) => {
            clear_process(guard, kill_slot);
            Err(format!("CORE_RESULT_INVALID: {error}"))
        }
    }
}

fn cue_timeout(code: &str, deadline: Option<Instant>, now: Instant) -> bool {
    code == "TRANSPORT_ERROR" && deadline.is_some_and(|end| now >= end)
}

pub(super) fn acquire_slot<'a>(
    mutex: &'a Mutex<Option<Transport>>,
    deadline: Instant,
    method: &str,
    cancelled: Option<&Arc<AtomicBool>>,
) -> Result<std::sync::MutexGuard<'a, Option<Transport>>, String> {
    loop {
        match mutex.try_lock() {
            Ok(guard) => return Ok(guard),
            Err(std::sync::TryLockError::Poisoned(_)) => {
                return Err("CORE_PROCESS_LOCK_POISONED".to_string())
            }
            Err(std::sync::TryLockError::WouldBlock) => {
                if cancelled.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                    return Err("CORE_REQUEST_CANCELLED".to_string());
                }
                if Instant::now() >= deadline {
                    return Err(format!("CORE_REQUEST_TIMEOUT: {method}"));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
}

#[cfg(test)]
mod cue_deadline_tests {
    use super::*;

    #[test]
    fn queued_completion_charges_wait_and_preserves_early_engine_faults() {
        let now = Instant::now();
        let deadline = now + Duration::from_millis(4600);
        let mut request = Request {
            cue_deadline: Some(deadline),
            ..json!({"timeoutMs": 30000}).into()
        };
        let after_wait = now + Duration::from_millis(700);
        request.apply_cue_deadline(after_wait).unwrap();
        assert_eq!(request.params["timeoutMs"], 3900);
        assert!(!cue_timeout("TRANSPORT_ERROR", Some(deadline), after_wait));
        assert!(cue_timeout("TRANSPORT_ERROR", Some(deadline), deadline));
        assert!(!cue_timeout("NOT_READY", Some(deadline), deadline));
        assert!(!cue_timeout("TRANSPORT_ERROR", None, deadline));
        assert_eq!(
            request.apply_cue_deadline(deadline).unwrap_err(),
            super::super::CUE_TIMEOUT
        );
    }
}
