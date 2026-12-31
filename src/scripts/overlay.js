import { createClickThrough } from "./overlay-click-through";
import { setupDisplayNotice } from "./display-notice";
import { setupIsland } from "./overlay-island";
import { setupSubtitlePlates } from "./subtitle-plate";
import { setupCaptureFrames } from "./capture-frames";
import { EMPTY_AREAS, homeArea } from "./area-layout";
import { styleSubtitleText } from "../ui/subtitle-text";
import { setupSubtitleAnnouncer } from "./subtitle-announcer";
import { t, subscribeLocale } from "../i18n/index";

// Wait for Tauri to be ready
document.addEventListener('DOMContentLoaded', () => {
    console.log('🎬 Overlay loaded!');
    initOverlay();
});

const { getTranslationPresentation } = window.TranslationDisplay;
let island;
let plates;
let frames;
let announcer;
// The session's subtitle areas, as the backend last reported them.
let areas = EMPTY_AREAS;
let subtitleLanguage = '';
let lastDiagnostics = null;
const { resolveSubtitleSurface } = window.OverlaySubtitleSurface;
const { buildDiagnosticsText } = window.OverlayDiagnostics;
const { frameScaleTokens } = window.OverlayGeometry;
const { DEFAULT_APPEARANCE, hydrateAppearance, patchAppearance, subtitleInk } = window.OverlayAppearance;
const { createTimerOwner } = window.OverlayTimers;

// Gap between a subtitle area and its plate.
const SUBTITLE_GAP_PX = 10;

// Timer slots and cadences. See overlay-timers.js for why these are owned.
const CLICK_THROUGH_TIMER = 'clickThrough';
const FRAME_FADE_TIMER = 'frameFade';
const HIDE_CLEANUP_TIMER = 'hideCleanup';
const CLICK_THROUGH_POLL_MS = 150;
const CLICK_THROUGH_STALL_MS = 2000;
const FRAME_FADE_DELAY_MS = 4000;

// GLOBAL STATE

const overlayState = {
    isVisible: false,       // Whether translation is active
    isOverlayActive: false, // Whether user is interacting with overlay
    debugMode: true,
    // Overlay appearance settings, owned by overlay-appearance.js
    ...DEFAULT_APPEARANCE,
    settingsOpen: false,
    // Where a plate starts out: below, above or over its area.
    plateInitialPosition: 'below',
    scaleFactor: 1,
    physicalOrigin: { x: 0, y: 0 },
    scaleFactorUpdatedAt: 0,
    isHoveringInteractive: false,
    forceInteractiveUntil: 0,
};

// Timers whose lifetime is overlay state, not page lifetime.
const overlayTimers = createTimerOwner();
let clickThroughBusy = false;
let clickThroughBusyUntil = 0;

// Fade duration for "start/stop translation" show/hide transitions.
// Keep this short to avoid delaying stop/start responsiveness.
// Native OVERLAY_FOLD_GRACE in overlay/preparation.rs outlasts this fade and the island collapse.
const OVERLAY_VISIBILITY_FADE_MS = 260;

function syncFrameScaleTokens(scaleFactor) {
    const { borderCss, radiusCss } = frameScaleTokens(scaleFactor);

    document.documentElement.style.setProperty('--frame-border', `${borderCss}px`);
    document.documentElement.style.setProperty('--frame-radius', `${radiusCss}px`);
}

// INTERACTION MANAGEMENT (Smart click-through)
const KEYBOARD_REVEAL_SELECTOR = '#translation-island:not([data-state="picker"]) :focus-visible, #area-proposal :focus-visible, .language-panel:popover-open input:focus, [data-overlay-keyboard] #translation-island :focus, .subtitle-container:focus-visible, .plate-tool:focus-visible, .frame-remove:focus-visible';

async function refreshScaleFactor() {
    if (!window.__TAURI__?.window?.getCurrentWindow) return overlayState.scaleFactor || 1;

    try {
        const currentWindow = window.__TAURI__.window.getCurrentWindow();
        const scaleFactor = await currentWindow.scaleFactor();
        overlayState.physicalOrigin = await currentWindow.innerPosition();
        overlayState.scaleFactor = scaleFactor;
        overlayState.scaleFactorUpdatedAt = Date.now();
        syncFrameScaleTokens(scaleFactor);
        return scaleFactor;
    } catch (e) {
        console.warn('Failed to read scale factor:', e);
        return overlayState.scaleFactor || 1;
    }
}

async function getScaleFactor() {
    const now = Date.now();
    if (overlayState.scaleFactor && now - overlayState.scaleFactorUpdatedAt < 2000) {
        return overlayState.scaleFactor;
    }
    return refreshScaleFactor();
}

const { set: setOverlayClickThrough, reset: resetClickThrough } = createClickThrough();

function cancelClickThrough() {
    overlayState.forceInteractiveUntil = Date.now() + 500;
    setOverlayClickThrough(false);
    setHoveringState(true);
}

function setHoveringState(isHovering) {
    if (overlayState.isHoveringInteractive === isHovering) return;
    overlayState.isHoveringInteractive = isHovering;

    if (isHovering) {
        overlayState.isOverlayActive = true;
        showCaptureFrame();
    } else {
        overlayState.isOverlayActive = false;
        scheduleFadeOut();
    }
}

function controlsActive(root) {
    return root.classList.contains('visible') && !['hidden', 'faded', 'exiting'].some((name) => root.classList.contains(name));
}

// The area the island follows and diagnostics report: the lowest one.
function homeRegion() {
    const home = homeArea(areas.areas);
    return home ? (frames?.region(home.id) ?? home) : null;
}

async function updateClickThroughState() {
    // The busy flag must never outlive one tick: every step below is a main-thread
    // IPC round trip, and a wedged flag would freeze the overlay in whatever
    // click-through state it happened to be in, with no way back to interactive.
    if (clickThroughBusy && Date.now() < clickThroughBusyUntil) return;
    if (!overlayState.isVisible) return;
    if (!window.__TAURI__?.window?.cursorPosition) return;

    clickThroughBusy = true;
    clickThroughBusyUntil = Date.now() + CLICK_THROUGH_STALL_MS;
    try {
        // A drag owns the pointer wherever it goes until the button is released.
        if (plates?.dragging() || frames?.busy()) {
            setHoveringState(true);
            await setOverlayClickThrough(false);
            return;
        }

        // An open menu or keyboard focus keeps the controls revealed, but only the
        // surfaces under the cursor take the pointer: the window covers the whole
        // screen, and keyboard input does not depend on click-through.
        const keepRevealed = overlayState.forceInteractiveUntil > Date.now() ||
            overlayState.settingsOpen ||
            !!document.querySelector(KEYBOARD_REVEAL_SELECTOR);
        const scaleFactor = await getScaleFactor();
        const cursor = await window.__TAURI__.window.cursorPosition();
        // The window covers the whole screen. Only the frames' edges, the
        // plates and the island take the pointer; the video keeps the rest.
        const origin = overlayState.physicalOrigin;
        const point = { x: (cursor.x - origin.x) / scaleFactor, y: (cursor.y - origin.y) / scaleFactor };
        if (!overlayState.isVisible) return;
        const root = document.getElementById('capture-frames');
        const adjustable = island?.canAdjustRegion() && controlsActive(root) && !root.classList.contains('entering');
        const isNear = frames.near(point);
        const isInteractive = Boolean(island?.hit(point.x, point.y)) ||
            (adjustable && frames.takesPointer(point)) ||
            plates.takesPointer(point);
        const isRevealing = keepRevealed || isInteractive || isNear;

        setHoveringState(isRevealing);
        await setOverlayClickThrough(!isInteractive);
    } catch (e) {
        console.warn('Failed to update click-through state:', e);
    } finally {
        clickThroughBusy = false;
    }
}

function startClickThroughMonitor() {
    if (overlayTimers.isPending(CLICK_THROUGH_TIMER)) return;
    overlayTimers.interval(CLICK_THROUGH_TIMER, () => { reportSurfaces(); return updateClickThroughState(); }, CLICK_THROUGH_POLL_MS);
}

function stopClickThroughMonitor() {
    overlayTimers.cancel(CLICK_THROUGH_TIMER);
}

// CAPTURE FRAME FADE MANAGEMENT

function scheduleFadeOut() {
    overlayTimers.cancel(FRAME_FADE_TIMER);

    const captureFrame = document.getElementById('capture-frames');
    if (!captureFrame) return;

    // Fade out after a few seconds of no interaction
    overlayTimers.timeout(FRAME_FADE_TIMER, () => {
        // Keep controls available while the popup is open or the keyboard is
        // focused on the toolbar.
        if (island?.preparing() || overlayState.settingsOpen || document.querySelector(KEYBOARD_REVEAL_SELECTOR)) return;
        if (!overlayState.isOverlayActive && !frames?.busy() && !plates?.dragging()) {
            captureFrame.classList.add('faded');
        }
    }, FRAME_FADE_DELAY_MS);
}

function showCaptureFrame() {
    overlayTimers.cancel(FRAME_FADE_TIMER);

    const captureFrame = document.getElementById('capture-frames');
    if (captureFrame) {
        captureFrame.classList.remove('faded');
    }
}

// INITIALIZATION

async function initOverlay() {
    console.log('🔧 Initializing overlay...');

    // Force transparent background via WebView2 API (workaround for Tauri 2.0 transparency issues)
    // On Windows 8+, alpha=0 creates true transparency
    try {
        const currentWebview = window.__TAURI__.webview.getCurrentWebview();
        await currentWebview.setBackgroundColor([0, 0, 0, 0]);
        console.log('✅ Set overlay webview background to transparent');
    } catch (e) {
        console.warn('Could not set transparent background via webview API:', e);
        // Fallback: try window API (WebviewWindow combines window + webview)
        try {
            const currentWindow = window.__TAURI__.window.getCurrentWindow();
            await currentWindow.setBackgroundColor([0, 0, 0, 0]);
            console.log('✅ Set overlay window background to transparent (fallback)');
        } catch (e2) {
            console.warn('Could not set transparent background:', e2);
        }
    }

    const captureFrame = document.getElementById('capture-frames');
    const plateHost = document.getElementById('subtitle-plates');
    const debugStatus = document.getElementById('debug-status');
    if (debugStatus) { debugStatus.dataset.i18n = 'overlay.settingUp'; debugStatus.textContent = t('overlay.settingUp'); }

    await refreshScaleFactor();

    await loadOverlaySettings();

    frames = setupCaptureFrames({
        root: captureFrame,
        drawLayer: document.getElementById('area-draw'),
        canAdjust: () => Boolean(island?.canAdjustRegion()),
        interact: cancelClickThrough,
        moved: () => { plates?.render(); island?.reposition(); },
        edit: editAreas,
        reload: reloadAreas,
        label: t,
    });
    announcer = setupSubtitleAnnouncer(document.getElementById('subtitle-announcer'));
    plates = setupSubtitlePlates({
        host: plateHost,
        tip: document.getElementById('plate-tip'),
        region: id => frames.region(id),
        initialPosition: () => overlayState.plateInitialPosition,
        gap: SUBTITLE_GAP_PX,
        styleLine,
        rendered: () => { island?.reposition(); reportSurfaces(); },
        interact: cancelClickThrough,
        highlight: ids => frames.highlight(ids),
        invoke: window.TauriBridge.invoke,
        edit: editAreas,
        label: t,
    });
    new MutationObserver(() => plates.render()).observe(captureFrame, { attributes: true, attributeFilter: ['class'] });

    // Capture and the notice take turns polling the pointer.
    const displayNotice = await setupDisplayNotice(
        poll => {
            resetClickThrough();
            if (!poll) return stopClickThroughMonitor();
            overlayTimers.interval(CLICK_THROUGH_TIMER, () => poll().catch(console.warn), CLICK_THROUGH_POLL_MS);
        },
        () => window.__TAURI__.window.cursorPosition(),
        setOverlayClickThrough,
    );
    island = await setupIsland({
        displayNotice,
        frame: captureFrame,
        onInteraction: () => { setHoveringState(true); void updateClickThroughState(); },
        getRegion: homeRegion,
        refreshHitTest: updateClickThroughState,
        scheduleFade: scheduleFadeOut,
        renderPlate: () => plates.render(),
        setSubtitleLanguage: tag => { subtitleLanguage = tag; plates.restyle(); },
        clearPlate: () => { plates.clear(); announcer.keep([]); },
        subtitleStyle,
        areas: { draw: id => frames.draw(id), region: id => frames.region(id), edit: editAreas, highlight: ids => frames.highlight(ids), propose: (region, id) => frames.propose(region, id), count: () => areas.areas.length, toggleAll: () => frames.showAll(!frames.all()) },
    });

    await setupEventListeners({
        captureFrame,
        plateHost,
        debugStatus,
    });
    await reloadAreas().catch(e => console.error('Failed to read the subtitle areas:', e));

    if (debugStatus) { debugStatus.dataset.i18n = 'overlay.ready'; debugStatus.textContent = t('overlay.ready'); }
    const unsubscribeLocale = subscribeLocale(() => {
        frames.relabel();
        plates.relabel();
        showRegionDiagnostics();
        if (debugStatus && lastDiagnostics) debugStatus.textContent = buildDiagnosticsText(lastDiagnostics);
    });
    window.addEventListener('pagehide', unsubscribeLocale, { once: true });
}

// SUBTITLE AREAS

// Single owner of "the areas changed": every view below shows one snapshot, and
// updating one alone leaves them apart. A late answer never replaces a newer
// snapshot; only a new session starts over.
function applyAreas(snapshot, reset = false, redrawn) {
    if (!snapshot || (!reset && snapshot.revision < areas.revision)) return;
    areas = snapshot;
    frames.sync(snapshot.areas.map(area => ({ ...area })), homeArea(snapshot.areas)?.id);
    plates.sync(snapshot, redrawn);
    announcer.keep(snapshot.areas.map(area => area.id));
    island?.areas(snapshot);
    showRegionDiagnostics();
}

async function editAreas(edit) {
    const snapshot = await window.TauriBridge.invoke('edit_capture_areas', { edit });
    applyAreas(snapshot, false, edit.kind === 'redraw' ? edit.id : undefined);
    return snapshot;
}

async function reloadAreas() {
    applyAreas(await window.TauriBridge.invoke('get_capture_areas'));
}

// Tell the backend where the island, the plates and the tips are drawn. When
// the overlay is visible to screen capture, a scan for subtitles must not find
// Meowcal's own text.
let reportedSurfaces = '';
function reportSurfaces() {
    const selector = '#translation-island:not([hidden]), #translation-island .language-panel:popover-open, #island-tooltip:not([hidden]), .subtitle-container.visible, #plate-tip:not([hidden]), .area-draw-hint';
    const surfaces = [...document.querySelectorAll(selector)]
        .map(element => element.getBoundingClientRect())
        .filter(rect => rect.width > 0 && rect.height > 0)
        // Room for a tooltip and for a face that is still growing.
        .map(rect => ({ x: Math.floor(rect.left - 24), y: Math.floor(rect.top - 24), width: Math.ceil(rect.width + 48), height: Math.ceil(rect.height + 64) }));
    const next = JSON.stringify(surfaces);
    if (next === reportedSurfaces) return;
    reportedSurfaces = next;
    void window.TauriBridge.invoke('set_overlay_surfaces', { surfaces }).catch(console.warn);
}

function showRegionDiagnostics() {
    const debugRegion = document.getElementById('debug-region');
    const region = homeRegion();
    if (!debugRegion || !region) return;
    debugRegion.removeAttribute('data-i18n');
    debugRegion.textContent = t('overlay.region', region);
}

// EVENT LISTENERS

async function setupEventListeners(elements) {
    const {
        captureFrame,
        plateHost,
        debugStatus,
    } = elements;

    try {
        await window.TauriBridge.event.listen('capture-areas-changed', (event) => applyAreas(event.payload));

        // Translation updates
        const paintLine = (payload) => {
            if (plateHost.classList.contains('exiting') || !island.translation(payload)) return;
            const { original, translated, timestamp, backendUsed, warnings, displayState } = payload;
            const presentation = getTranslationPresentation(displayState, backendUsed, warnings);
            // A line belongs to one area. A session notice has none and speaks for all.
            const targets = Number.isInteger(payload.areaId) ? [payload.areaId] : areas.areas.map(area => area.id);
            for (const area of targets) {
                const surface = resolveSubtitleSurface(presentation, translated, plates.current(area));
                if (surface.mode === 'text') {
                    plates.line(area, surface.showContainer ? translated : '');
                    announcer.line(area, payload, subtitleLanguage);
                    void window.TauriBridge.invoke('feedback_overlay_received', {sessionId: payload.sessionId, captureId: payload.captureId}).catch(() => {});
                } else if (surface.mode === 'clear') {
                    plates.line(area, '');
                    announcer.line(area, { translated: '' }, '');
                }
            }
            requestAnimationFrame(() => plates.render());
            if (debugStatus) {
                debugStatus.removeAttribute('data-i18n');
                lastDiagnostics = {
                    state: presentation.state, backendUsed, warnings,
                    modelMs: payload.modelMs, totalMs: payload.totalMs,
                    source: original, now: new Date(timestamp).toLocaleTimeString(),
                };
                debugStatus.textContent = buildDiagnosticsText(lastDiagnostics);
            }
        };

        // Visibility changes
        const visibility = async (visible) => {
            overlayState.isVisible = visible;
            island.visibility(visible);

            const session = plates.closeSession(!visible);
            announcer.keep([]);
            if (!visible) frames.cancel();
            if (visible) {
                // A new session numbers its areas from one again, so the last
                // session's frames must not outrank its first snapshot.
                applyAreas(EMPTY_AREAS, true);
                // A stop inside the fade window leaves its hide cleanup pending.
                // Firing it now would hide the capture frame we are about to
                // show, for the rest of the session.
                overlayTimers.cancel(HIDE_CLEANUP_TIMER);
                // The window is re-shown here, so the cached click-through state
                // can no longer be trusted to match what the OS window has.
                resetClickThrough();
                await refreshScaleFactor();
                if (!overlayState.isVisible) return;
                // Ensure the capture frame is visible immediately (it may still be faded from a previous session)
                showCaptureFrame();
                captureFrame.classList.remove('exiting');
                captureFrame.classList.remove('hidden');
                captureFrame.classList.add('visible');
                captureFrame.classList.remove('faded');
                captureFrame.classList.add('entering');
                requestAnimationFrame(() => captureFrame.classList.remove('entering'));

                // Start fade timer (frame fades after inactivity)
                scheduleFadeOut();
                startClickThroughMonitor();
                await updateClickThroughState();
                await plates.restore(session);
                // The session may have changed its areas while this window was hidden.
                await reloadAreas().catch(console.warn);
            } else {
                // Fade everything out (Rust will hide the window after a short delay).
                overlayState.settingsOpen = false;
                // Keep `visible` during the fade so the frame animates out.
                captureFrame.classList.remove('entering');
                captureFrame.classList.remove('faded');
                captureFrame.classList.remove('hidden');
                captureFrame.classList.add('visible');
                captureFrame.classList.add('exiting');

                overlayTimers.cancel(FRAME_FADE_TIMER);
                stopClickThroughMonitor();

                // Final cleanup after the fade (best effort).
                overlayTimers.timeout(HIDE_CLEANUP_TIMER, () => {
                    captureFrame.classList.add('hidden');
                    captureFrame.classList.remove('visible', 'exiting', 'faded');

                    plates.finishFade();
                }, OVERLAY_VISIBILITY_FADE_MS);
                await setOverlayClickThrough(true);
            }
        };
        await island.connectSession({ visibility, paintLine, restoreAreas: applyAreas });

        // Listen for settings updates from main UI
        await window.TauriBridge.event.listen('overlay-settings-updated', async (event) => {
            const payload = event.payload || {};
            console.log('⚙️ Overlay settings updated from main UI:', payload);

            const { applied, next } = patchAppearance(overlayState, payload);
            Object.assign(overlayState, next);

            applyOverlayStyles();

            if (typeof payload.plateInitialPosition === 'string') overlayState.plateInitialPosition = payload.plateInitialPosition;
            plates.restyle();

            if (applied.includes('showDiagnostics')) updateDiagnosticsVisibility();
        });

        // Liveness: ready only after every required listener above registered (#112).
        window.OverlayLiveness.signalReady();
    } catch (error) {
        console.error('❌ Failed to set up event listeners:', error);
    }
}

// SETTINGS FUNCTIONS

async function loadOverlaySettings() {
    try {
        const settings = await window.TauriBridge.invoke('get_settings');
        if (settings?.overlay) {
            Object.assign(overlayState, hydrateAppearance(settings.overlay));
            if (typeof settings.overlay.plateInitialPosition === 'string') overlayState.plateInitialPosition = settings.overlay.plateInitialPosition;

            applyOverlayStyles();
            updateDiagnosticsVisibility();
        }
    } catch (e) {
        console.error('Failed to load settings:', e);
    }
}

function styleLine(line) {
    styleSubtitleText(line, subtitleLanguage, overlayState.fontFamily, overlayState.fontSize);
    line.style.color = subtitleInk(overlayState);
}

function applyOverlayStyles() {
    const plateHost = document.getElementById('subtitle-plates');
    if (!plateHost) return;
    // Never write an inline background here: the plate colour belongs to
    // the CSS theme classes.
    plateHost.classList.toggle('light', overlayState.lightBackground === true);
    plateHost.style.setProperty('--plate-alpha', String(overlayState.plateOpacity / 100));
    plates?.restyle();
}

function updateDiagnosticsVisibility() {
    const debugInfo = document.getElementById('debug-info');
    if (!debugInfo) return;

    if (overlayState.showDiagnostics) {
        debugInfo.classList.remove('hidden');
        debugInfo.classList.add('visible');
    } else {
        debugInfo.classList.add('hidden');
        debugInfo.classList.remove('visible');
    }
}

async function saveOverlaySettings(overlayEdit) {
    try {
        await window.TauriBridge.invoke('save_settings', { overlayEdit });
    } catch (e) {
        console.error('Failed to save settings:', e);
    }
}

// The island's subtitle style face edits what the main window's Subtitle style page does.
const subtitleStyle = {
    read: () => overlayState,
    preview({ kind, value }) {
        overlayState[kind] = value;
        applyOverlayStyles();
    },
    commit: saveOverlaySettings,
    openChanged(open) {
        overlayState.settingsOpen = open;
        if (open) showCaptureFrame();
        else scheduleFadeOut();
    },
};

// EXPORTS

window.OverlayController = {
    state: overlayState,
};
