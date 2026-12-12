use meowcal_sub::{
    config::AppConfig, core_client, engine_recovery, language_catalog, llm::smoke_eval::measure,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Dataset {
    dataset_id: String,
    groups: Vec<Group>,
}

#[derive(Deserialize)]
struct Group {
    source: String,
    cues: [String; 2],
    targets: Vec<Target>,
}

#[derive(Deserialize)]
struct Target {
    tag: String,
    /// Allowed distinguishing words or character forms, per authored cue.
    markers: Option<[Vec<String>; 2]>,
}

pub(super) async fn run(path: &Path, config: &Path, review: bool) -> Result<Value, String> {
    let data: Dataset = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    let app: AppConfig = serde_json::from_slice(&fs::read(config).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    let storage = engine_recovery::install_cache_root(&app.translation.local_engine)
        .ok_or("set a scratch engineCacheRoot in --config")?;
    core_client::register_headless(Some(PathBuf::from(storage)), Vec::new())?;
    let _shutdown = scopeguard::guard((), |_| core_client::shutdown_owned());
    core_client::select_cpu_only(true)?;
    let catalog = language_catalog::get().await?;
    let mut actual = BTreeSet::new();
    for group in &data.groups {
        if !catalog.resolve(&group.source).is_some_and(|l| l.can_read)
            || group.cues[0] == group.cues[1]
            || group.cues.iter().any(|s| s.trim().is_empty())
        {
            return Err("each group needs a readable source and two distinct cues".into());
        }
        for target in &group.targets {
            if !actual.insert(target.tag.as_str())
                || catalog.same_language(&group.source, &target.tag)
            {
                return Err(format!("duplicate or same-language target {}", target.tag));
            }
        }
    }
    if actual
        != catalog
            .translation_targets()
            .map(|l| l.tag.as_str())
            .collect()
    {
        return Err("smoke targets differ from the pinned catalog".into());
    }
    let status = core_client::ready(Duration::from_secs(110), None).await?;
    if status.acceleration.as_deref() != Some("cpu") {
        return Err("CPU runtime required".into());
    }
    let warmup = measure(&status.model, "zh", "en", "门开了。", false).await?;
    let mut passed =
        warmup.script_ok && warmup.length_ok && warmup.clean_stop && warmup.rejection.is_none();
    let mut results = Vec::new();
    for group in data.groups {
        for target in group.targets {
            for (index, cue) in group.cues.iter().enumerate() {
                // Exercise the real corrective instruction separately, even when
                // both ordinary translations passed on the first attempt.
                let mut check_corrective = index == 0 && target.markers.is_some();
                for retry in [false, true] {
                    if retry && !check_corrective {
                        break;
                    }
                    let result =
                        measure(&status.model, &group.source, &target.tag, cue, retry).await?;
                    if review {
                        eprintln!(
                            "{} {} retry={retry}: {}",
                            target.tag,
                            index + 1,
                            result.output
                        );
                    }
                    let lower = result.output.to_lowercase();
                    let marks = target
                        .markers
                        .as_ref()
                        .map(|m| m[index].iter().any(|word| lower.contains(word)));
                    let ok = result.script_ok
                        && result.length_ok
                        && result.clean_stop
                        && result.rejection.is_none()
                        && result.output != *cue
                        && result.output.lines().count() <= 2
                        && marks != Some(false);
                    check_corrective |= result.rejection == Some("wrong_language");
                    passed &= ok;
                    results.push(json!({
                        "target": target.tag,
                        "cue": index + 1,
                        "corrective": retry,
                        "passed": ok,
                        "distinguishingMarker": marks,
                        "measurement": result
                    }));
                }
            }
        }
    }
    Ok(json!({
        "datasetId": data.dataset_id,
        "architecture": std::env::consts::ARCH,
        "coreVersion": status.version,
        "model": status.model,
        "acceleration": status.acceleration,
        "warmup": warmup,
        "passed": passed,
        "results": results
    }))
}
