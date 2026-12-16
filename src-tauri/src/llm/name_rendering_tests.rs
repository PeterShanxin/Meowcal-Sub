use super::render_loop::RENDER_BUDGET;
use super::*;
use crate::llm::TranslationDiagnosticsState;
use std::sync::atomic::{AtomicUsize, Ordering};

struct FakeRenderer {
    answer: Rendered,
    delay: Duration,
    calls: AtomicUsize,
}

impl FakeRenderer {
    fn new(answer: Rendered) -> Arc<Self> {
        Self::slow(answer, Duration::ZERO)
    }

    fn slow(answer: Rendered, delay: Duration) -> Arc<Self> {
        Arc::new(Self {
            answer,
            delay,
            calls: AtomicUsize::new(0),
        })
    }
}

#[async_trait]
impl NameRenderer for FakeRenderer {
    async fn render(&self, _text: &str, _source: &str, _target: &str) -> Rendered {
        self.calls.fetch_add(1, Ordering::SeqCst);
        tokio::time::sleep(self.delay).await;
        self.answer.clone()
    }
}

struct FakeSource {
    answers: Mutex<Vec<Result<Vec<(String, NameKind)>, CloudError>>>,
    batches: Mutex<Vec<DetectionBatch>>,
}

impl FakeSource {
    fn new(answers: Vec<Result<Vec<(String, NameKind)>, CloudError>>) -> Arc<Self> {
        Arc::new(Self {
            answers: Mutex::new(answers),
            batches: Mutex::new(Vec::new()),
        })
    }

    fn calls(&self) -> usize {
        lock_or_recover(&self.batches).len()
    }
}

#[async_trait]
impl NameSource for FakeSource {
    async fn detect(&self, batch: &DetectionBatch) -> Result<Vec<(String, NameKind)>, CloudError> {
        lock_or_recover(&self.batches).push(batch.clone());
        let mut answers = lock_or_recover(&self.answers);
        if answers.is_empty() {
            Ok(Vec::new())
        } else {
            answers.remove(0)
        }
    }
}

fn manager(keep_names: bool) -> Arc<TranslationManager> {
    let config = TranslationConfig {
        keep_names,
        ..TranslationConfig::default()
    };
    let diagnostics = Arc::new(Mutex::new(TranslationDiagnosticsState::default()));
    let manager = TranslationManager::with_backends(config, Vec::new(), diagnostics, 200);
    manager.begin_names("zh-Hans", "en");
    Arc::new(manager)
}

fn worker(
    manager: &Arc<TranslationManager>,
    renderer: Arc<FakeRenderer>,
    cloud: Option<Arc<FakeSource>>,
) -> NameWorker {
    NameWorker::new(
        Arc::clone(manager),
        renderer,
        cloud.map(|c| c as Arc<dyn NameSource>),
        "zh-Hans".into(),
        "en".into(),
    )
}

fn feed(
    manager: &TranslationManager,
    worker: &NameWorker,
    line: &str,
    stop: &watch::Receiver<bool>,
) {
    if manager.record_ocr_line(line) {
        worker.line_added(line, stop);
    }
}

/// Moves paused time forward in small steps, so a task that wakes and
/// sleeps again inside the span still sees its later deadline.
async fn settle(ms: u64) {
    const STEP_MS: u64 = 10;
    let mut left = ms;
    while left > 0 {
        let step = left.min(STEP_MS);
        for _ in 0..4 {
            tokio::task::yield_now().await;
        }
        tokio::time::advance(Duration::from_millis(step)).await;
        left -= step;
    }
    for _ in 0..4 {
        tokio::task::yield_now().await;
    }
}

const NAME_LINE: &str = "林晓雨，你回来了";

#[tokio::test(start_paused = true)]
async fn a_name_is_rendered_after_the_quiet_window() {
    let manager = manager(true);
    let renderer = FakeRenderer::new(Rendered::Text("My name is Lin Xiaoyu.".into()));
    let worker = worker(&manager, Arc::clone(&renderer), None);
    let (_stop, stop_rx) = watch::channel(false);

    feed(&manager, &worker, NAME_LINE, &stop_rx);
    settle(300).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 0);

    settle(RENDER_QUIET_MS).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 1);
    let hints = manager.get_context_prompt("林晓雨来了").unwrap_or_default();
    assert_eq!(hints, "林晓雨 翻译成 Lin Xiaoyu");
}

#[tokio::test(start_paused = true)]
async fn new_lines_push_the_render_back() {
    let manager = manager(true);
    let renderer = FakeRenderer::new(Rendered::Text("My name is Lin Xiaoyu.".into()));
    let worker = worker(&manager, Arc::clone(&renderer), None);
    let (_stop, stop_rx) = watch::channel(false);

    feed(&manager, &worker, NAME_LINE, &stop_rx);
    for line in ["我们走吧", "快点", "好的"] {
        settle(400).await;
        feed(&manager, &worker, line, &stop_rx);
    }
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 0);
    settle(RENDER_QUIET_MS * 2).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 1);
}

#[tokio::test(start_paused = true)]
async fn a_name_waits_when_the_engine_is_not_ready() {
    let manager = manager(true);
    let renderer = FakeRenderer::new(Rendered::NotReady);
    let worker = worker(&manager, Arc::clone(&renderer), None);
    let (_stop, stop_rx) = watch::channel(false);

    feed(&manager, &worker, NAME_LINE, &stop_rx);
    settle(RENDER_QUIET_MS * 2).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 1);
    assert!(manager.get_context_prompt(NAME_LINE).is_none());
    let job = manager.next_name_render().map(|job| job.surface);
    assert_eq!(job.as_deref(), Some("林晓雨"));
}

#[tokio::test(start_paused = true)]
async fn a_stopped_session_renders_nothing() {
    let manager = manager(true);
    let renderer = FakeRenderer::new(Rendered::Text("My name is Lin Xiaoyu.".into()));
    let worker = worker(&manager, Arc::clone(&renderer), None);
    let (stop, stop_rx) = watch::channel(false);

    feed(&manager, &worker, NAME_LINE, &stop_rx);
    settle(100).await;
    stop.send(true).ok();
    settle(RENDER_QUIET_MS * 2).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 0);
    assert!(manager.next_name_render().is_some());
}

#[tokio::test(start_paused = true)]
async fn the_worker_is_idle_when_names_are_off() {
    let manager = manager(false);
    let renderer = FakeRenderer::new(Rendered::Text("My name is Lin Xiaoyu.".into()));
    let cloud = FakeSource::new(Vec::new());
    let worker = worker(&manager, Arc::clone(&renderer), Some(Arc::clone(&cloud)));
    let (_stop, stop_rx) = watch::channel(false);

    for line in [NAME_LINE, "我们走吧", "快点", "好的", "走吧"] {
        worker.line_added(line, &stop_rx);
    }
    settle(RENDER_QUIET_MS * 2).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 0);
    assert_eq!(cloud.calls(), 0);
}

const PLAIN_LINES: [&str; 4] = ["今天天气很好", "他拿起青铜剑看了看", "我们走吧", "快点"];

#[tokio::test(start_paused = true)]
async fn cloud_names_join_only_when_they_were_in_the_lines() {
    let manager = manager(true);
    let renderer = FakeRenderer::new(Rendered::NotReady);
    let cloud = FakeSource::new(vec![Ok(vec![
        ("青铜剑".into(), NameKind::Thing),
        ("不在里面".into(), NameKind::Person),
    ])]);
    let worker = worker(&manager, renderer, Some(Arc::clone(&cloud)));
    let (_stop, stop_rx) = watch::channel(false);

    for line in &PLAIN_LINES[..3] {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    assert_eq!(cloud.calls(), 0);

    feed(&manager, &worker, PLAIN_LINES[3], &stop_rx);
    settle(10).await;
    assert_eq!(cloud.calls(), 1);
    let batch = lock_or_recover(&cloud.batches)[0].clone();
    assert_eq!(batch.newest.len(), CLOUD_BATCH_LINES);
    assert!(batch.earlier.is_empty());

    let mut queued = Vec::new();
    while let Some(job) = manager.next_name_render() {
        queued.push(job.surface);
    }
    assert_eq!(queued, vec!["青铜剑".to_string()]);
}

#[tokio::test(start_paused = true)]
async fn later_batches_carry_earlier_lines() {
    let manager = manager(true);
    let cloud = FakeSource::new(Vec::new());
    let worker = worker(
        &manager,
        FakeRenderer::new(Rendered::NotReady),
        Some(Arc::clone(&cloud)),
    );
    let (_stop, stop_rx) = watch::channel(false);

    for line in PLAIN_LINES {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    for line in ["第五句", "第六句", "第七句", "第八句"] {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    let batches = lock_or_recover(&cloud.batches).clone();
    assert_eq!(batches.len(), 2);
    assert_eq!(batches[1].earlier, vec!["我们走吧", "快点"]);
}

#[tokio::test(start_paused = true)]
async fn a_refused_key_stops_cloud_detection() {
    let manager = manager(true);
    let cloud = FakeSource::new(vec![Err(CloudError::Refused)]);
    let worker = worker(
        &manager,
        FakeRenderer::new(Rendered::NotReady),
        Some(Arc::clone(&cloud)),
    );
    let (_stop, stop_rx) = watch::channel(false);

    for line in PLAIN_LINES {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    for line in ["第五句", "第六句", "第七句", "第八句"] {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    assert_eq!(cloud.calls(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_busy_provider_pauses_cloud_detection() {
    let manager = manager(true);
    let cloud = FakeSource::new(vec![Err(CloudError::Limited)]);
    let worker = worker(
        &manager,
        FakeRenderer::new(Rendered::NotReady),
        Some(Arc::clone(&cloud)),
    );
    let (_stop, stop_rx) = watch::channel(false);

    for line in PLAIN_LINES {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    for line in ["第五句", "第六句", "第七句", "第八句"] {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    assert_eq!(cloud.calls(), 1);

    tokio::time::advance(CLOUD_LIMITED_PAUSE).await;
    feed(&manager, &worker, "第九句", &stop_rx);
    settle(10).await;
    assert_eq!(cloud.calls(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_new_line_cancels_a_rendering_in_progress() {
    let manager = manager(true);
    let renderer = FakeRenderer::slow(
        Rendered::Text("My name is Lin Xiaoyu.".into()),
        Duration::from_millis(2_000),
    );
    let worker = worker(&manager, Arc::clone(&renderer), None);
    let (_stop, stop_rx) = watch::channel(false);

    feed(&manager, &worker, NAME_LINE, &stop_rx);
    settle(RENDER_QUIET_MS + 500).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 1);

    // The line on screen goes first: the rendering is dropped and the name
    // waits for the next quiet window.
    feed(&manager, &worker, "我们走吧", &stop_rx);
    settle(10).await;
    assert!(manager.get_context_prompt("林晓雨来了").is_none());

    settle(RENDER_QUIET_MS + 2_100).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 2);
    let hints = manager.get_context_prompt("林晓雨来了").unwrap_or_default();
    assert_eq!(hints, "林晓雨 翻译成 Lin Xiaoyu");
}

#[tokio::test(start_paused = true)]
async fn a_rendering_over_budget_leaves_the_name_out() {
    let manager = manager(true);
    let renderer = FakeRenderer::slow(
        Rendered::Text("My name is Lin Xiaoyu.".into()),
        RENDER_BUDGET * 2,
    );
    let worker = worker(&manager, Arc::clone(&renderer), None);
    let (_stop, stop_rx) = watch::channel(false);

    feed(&manager, &worker, NAME_LINE, &stop_rx);
    settle(RENDER_QUIET_MS + RENDER_BUDGET.as_millis() as u64 + 100).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 1);
    assert!(manager.get_context_prompt("林晓雨来了").is_none());
    assert!(manager.next_name_render().is_none());
}

#[tokio::test(start_paused = true)]
async fn late_cloud_names_are_rendered_without_a_new_line() {
    struct LateSource;

    #[async_trait]
    impl NameSource for LateSource {
        async fn detect(&self, _: &DetectionBatch) -> Result<Vec<(String, NameKind)>, CloudError> {
            tokio::time::sleep(Duration::from_millis(3_000)).await;
            Ok(vec![("青铜剑".into(), NameKind::Thing)])
        }
    }

    let manager = manager(true);
    let renderer = FakeRenderer::new(Rendered::Text("My name is Bronze Sword.".into()));
    let worker = NameWorker::new(
        Arc::clone(&manager),
        Arc::clone(&renderer) as Arc<dyn NameRenderer>,
        Some(Arc::new(LateSource) as Arc<dyn NameSource>),
        "zh-Hans".into(),
        "en".into(),
    );
    let (_stop, stop_rx) = watch::channel(false);

    for line in PLAIN_LINES {
        feed(&manager, &worker, line, &stop_rx);
    }
    // The render task finds nothing to do and ends before the answer comes.
    settle(RENDER_QUIET_MS + 100).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 0);

    settle(3_000 + RENDER_QUIET_MS).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 1);
    assert!(manager.next_name_render().is_none());
}
