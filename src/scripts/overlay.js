import { setupSubtitlePlate } from "./subtitle-plate";
import { t, subscribeLocale } from "../i18n/index";

// Wait for Tauri to be ready
document.addEventListener('DOMContentLoaded', () => {
    console.log('🎬 Overlay loaded!');
    initOverlay();
});

const { getTranslationPresentation } = window.TranslationDisplay;
const { setupSessionStatus } = window.OverlaySessionStatus;
let sessionStatus;
let subtitlePlate;
let lastDiagnostics = null;
const { appendClipSurface } = window.OverlayWindowClip;
const { resolveSubtitleSurface } = window.OverlaySubtitleSurface;
const { setupSettingsMenu } = window.OverlaySettingsMenu;
const { setupOverlayToolbar } = window.OverlayToolbar;
const { clipPayloadEquals } = window.OverlayClipPayload;
const { pointInBounds, rectToPhysicalBounds, regionToPhysicalBounds } = window.OverlayHitBounds;
const { buildDiagnosticsText } = window.OverlayDiagnostics;
const { frameScaleTokens, resolveSubtitlePlacement, roundedRectBounds } = window.OverlayGeometry;
const { moveRegion, resizeRegion } = window.RegionGeometry;
const { DEFAULT_APPEARANCE, FONT_SIZE_MAX, FONT_SIZE_MIN, hydrateAppearance, patchAppearance } = window.OverlayAppearance;
const { createTimerOwner } = window.OverlayTimers;

// Smallest capture region that leaves room for the resize handles.
const MIN_REGION_SIZE = 50;

// Gap between the capture region and the subtitle plate.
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
    region: null,           // { x, y, width, height }
    committedRegion: null,  // Native crop while the capture frame previews an edit.
    isVisible: false,       // Whether translation is active
    isOverlayActive: false, // Whether user is interacting with overlay
    currentText: '',
    debugMode: true,
    // Overlay appearance settings, owned by overlay-appearance.js
    ...DEFAULT_APPEARANCE,
    lastPipelinePosition: null,
    settingsOpen: false,
    isDragging: false,
    isResizing: false,
    resizeHandle: null,     // Which handle is being dragged
    dragStart: { x: 0, y: 0, regionX: 0, regionY: 0, regionW: 0, regionH: 0 },
    scaleFactor: 1,
    physicalOrigin: { x: 0, y: 0 },
    scaleFactorUpdatedAt: 0,
    isClickThrough: null,
    isHoveringInteractive: false,
    forceInteractiveUntil: 0,
    clickThroughEnabled: true,
};

// Timers whose lifetime is overlay state, not page lifetime.
const overlayTimers = createTimerOwner();
let clickThroughBusy = false;
let clickThroughBusyUntil = 0;

// Fade duration for "start/stop translation" show/hide transitions.
// Keep this short to avoid delaying stop/start responsiveness.
// IMPORTANT: Must match OVERLAY_HIDE_FADE_MS in src-tauri/src/commands.rs
const OVERLAY_VISIBILITY_FADE_MS = 220;

function syncFrameScaleTokens(scaleFactor) {
    const { borderCss, radiusCss } = frameScaleTokens(scaleFactor);

    document.documentElement.style.setProperty('--frame-border', `${borderCss}px`);
    document.documentElement.style.setProperty('--frame-radius', `${radiusCss}px`);
}

// INTERACTION MANAGEMENT (Smart click-through)

function setOverlayActive(active) {
    overlayState.isOverlayActive = active;
}

function updateInteractionClasses() {
    const isInteracting = overlayState.isDragging || overlayState.isResizing;
    const captureFrame = document.getElementById('capture-frame');
    const subtitleContainer = document.getElementById('subtitle-container');

    if (captureFrame) {
        captureFrame.classList.toggle('dragging', isInteracting);
    }
    if (subtitleContainer) {
        subtitleContainer.classList.toggle('dragging', isInteracting);
    }
}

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

async function setOverlayClickThrough(ignore) {
    if (!overlayState.clickThroughEnabled) return;
    if (overlayState.isClickThrough === ignore) return;
    if (!window.__TAURI__?.core?.invoke) return;

    try {
        await window.__TAURI__.core.invoke('set_overlay_click_through', { ignore });
        overlayState.isClickThrough = ignore;
    } catch (e) {
        console.warn('Failed to set overlay click-through:', e);
        overlayState.clickThroughEnabled = false;
    }
}

function cancelClickThrough() {
    overlayState.forceInteractiveUntil = Date.now() + 500;
    setOverlayClickThrough(false);
    setHoveringState(true);
}

function setHoveringState(isHovering) {
    if (overlayState.isHoveringInteractive === isHovering) return;
    overlayState.isHoveringInteractive = isHovering;

    if (isHovering) {
        setOverlayActive(true);
        showCaptureFrame();
    } else {
        setOverlayActive(false);
        scheduleFadeOut();
    }
}

function getWindowOrigin() {
    return overlayState.physicalOrigin;
}

function getInteractiveBoundsPhysical(scaleFactor) {
    const bounds = [];
    const origin = getWindowOrigin();

    if (overlayState.region) {
        // Padding lets the cursor reveal the frame before reaching its handles.
        bounds.push(regionToPhysicalBounds(overlayState.region, 40, origin, scaleFactor));
    }

    const toolbar = document.getElementById('overlay-toolbar');
    if (toolbar && !toolbar.hidden) bounds.push(rectToPhysicalBounds(toolbar.getBoundingClientRect(), origin, scaleFactor));

    const subtitleContainer = document.getElementById('subtitle-container');
    if (subtitleContainer && !subtitleContainer.classList.contains('hidden')) {
        bounds.push(rectToPhysicalBounds(subtitleContainer.getBoundingClientRect(), origin, scaleFactor));
    }

    const status = document.getElementById('overlay-session-status');
    if (status && !status.hidden) bounds.push(rectToPhysicalBounds(status.getBoundingClientRect(), origin, scaleFactor));

    const settingsMenu = document.getElementById('settings-menu');
    if (settingsMenu && settingsMenu.classList.contains('visible')) {
        bounds.push(rectToPhysicalBounds(settingsMenu.getBoundingClientRect(), origin, scaleFactor));
    }

    return bounds;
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
        if (!overlayState.region) {
            await setOverlayClickThrough(true);
            return;
        }

        if (subtitlePlate?.dragging() || overlayState.isDragging || overlayState.isResizing || overlayState.settingsOpen || document.querySelector('#overlay-toolbar :focus-visible, #reset-plate:focus-visible')) {
            setHoveringState(true);
            await setOverlayClickThrough(false);
            return;
        }

        const scaleFactor = await getScaleFactor();
        const cursor = await window.__TAURI__.window.cursorPosition();
        const bounds = getInteractiveBoundsPhysical(scaleFactor);
        const isForceInteractive = overlayState.forceInteractiveUntil > Date.now();
        const isHovering = isForceInteractive || bounds.some((rect) => pointInBounds(cursor, rect));

        setHoveringState(isHovering);
        await setOverlayClickThrough(!isHovering);
    } catch (e) {
        console.warn('Failed to update click-through state:', e);
    } finally {
        clickThroughBusy = false;
    }
}

function startClickThroughMonitor() {
    if (overlayTimers.isPending(CLICK_THROUGH_TIMER)) return;
    overlayTimers.interval(CLICK_THROUGH_TIMER, updateClickThroughState, CLICK_THROUGH_POLL_MS);
}

function stopClickThroughMonitor() {
    overlayTimers.cancel(CLICK_THROUGH_TIMER);
}

// CAPTURE FRAME FADE MANAGEMENT

function scheduleFadeOut() {
    overlayTimers.cancel(FRAME_FADE_TIMER);

    const captureFrame = document.getElementById('capture-frame');
    if (!captureFrame) return;

    // Fade out after a few seconds of no interaction
    overlayTimers.timeout(FRAME_FADE_TIMER, () => {
        // Keep controls available while the popup is open or the keyboard is
        // focused on the toolbar.
        if (overlayState.settingsOpen || document.querySelector('#overlay-toolbar :focus-visible, #reset-plate:focus-visible')) return;
        if (!overlayState.isOverlayActive && !overlayState.isDragging && !overlayState.isResizing) {
            captureFrame.classList.add('faded');
            scheduleWindowClipUpdate();
        }
    }, FRAME_FADE_DELAY_MS);
}

function showCaptureFrame() {
    overlayTimers.cancel(FRAME_FADE_TIMER);

    const captureFrame = document.getElementById('capture-frame');
    if (captureFrame) {
        captureFrame.classList.remove('faded');
        scheduleWindowClipUpdate();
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

    const captureFrame = document.getElementById('capture-frame');
    const subtitleContainer = document.getElementById('subtitle-container');
    const subtitleText = document.getElementById('subtitle-text');
    const debugRegion = document.getElementById('debug-region');
    const debugStatus = document.getElementById('debug-status');
    const settingsButton = document.getElementById('settings-button');
    const settingsMenu = document.getElementById('settings-menu');

    if (debugStatus) { debugStatus.dataset.i18n = 'overlay.settingUp'; debugStatus.textContent = t('overlay.settingUp'); }

    await refreshScaleFactor();

    await loadOverlaySettings();

    subtitlePlate = setupSubtitlePlate({
        region: () => overlayState.region,
        committedRegion: () => overlayState.committedRegion,
        controlsActive: () => window.OverlayToolbar.controlsActive(captureFrame),
        defaultPlacement: height => resolveSubtitlePlacement(overlayState.region, innerHeight, height, overlayState.fontSize, SUBTITLE_GAP_PX),
        scheduleClip: () => { scheduleWindowClipUpdate(); sessionStatus?.reposition(); },
        interact: cancelClickThrough,
        invoke: window.TauriBridge.invoke,
    });
    setupResizeHandles(captureFrame);

    setupDragToReposition(captureFrame);

    setupHoverDetection(captureFrame, subtitleContainer);

    setupSettingsButton(settingsButton, settingsMenu, subtitleText, subtitleContainer);
    setupOverlayToolbar({ frame: captureFrame, onInteraction: cancelClickThrough, onGeometryChange: scheduleWindowClipUpdate });

    sessionStatus = await setupSessionStatus({ onChange: scheduleWindowClipUpdate, onInteraction: cancelClickThrough, getRegion: () => overlayState.region });

    await setupEventListeners({
        captureFrame,
        subtitleContainer,
        subtitleText,
        debugStatus,
    });

    try {
        const region = await window.__TAURI__.core.invoke('get_capture_region');
        if (region) {
            console.log('📍 Initial region:', region);
            overlayState.committedRegion = overlayState.region = region;
            updateCaptureFrame(captureFrame, region);
            subtitlePlate.render();
            if (debugRegion) {
                debugRegion.removeAttribute('data-i18n');
                debugRegion.textContent = t('overlay.region', region);
            }
        }
    } catch (e) {
        console.error('Failed to get initial region:', e);
    }

    if (debugStatus) { debugStatus.dataset.i18n = 'overlay.ready'; debugStatus.textContent = t('overlay.ready'); }
    const unsubscribeLocale = subscribeLocale(() => {
        if (debugRegion && overlayState.region) debugRegion.textContent = t('overlay.region', overlayState.region);
        if (debugStatus && lastDiagnostics) debugStatus.textContent = buildDiagnosticsText(lastDiagnostics);
    });
    window.addEventListener('pagehide', unsubscribeLocale, { once: true });
}

// HOVER DETECTION - Controls click-through and fade

function setupHoverDetection(captureFrame, subtitleContainer) {
    // Track when user is hovering over interactive elements
    // This controls the fade behavior of the capture frame

    const onEnterInteractiveArea = () => {
        setOverlayActive(true);
        showCaptureFrame();
        scheduleWindowClipUpdate();
    };

    const onLeaveInteractiveArea = () => {
        if (!overlayState.isDragging && !overlayState.isResizing && !overlayState.settingsOpen) {
            setOverlayActive(false);
            scheduleFadeOut();
        }
        scheduleWindowClipUpdate();
    };

    // Capture frame hover
    if (captureFrame) {
        captureFrame.addEventListener('mouseenter', onEnterInteractiveArea);
        captureFrame.addEventListener('mouseleave', onLeaveInteractiveArea);
    }

    // Subtitle container hover
    if (subtitleContainer) {
        subtitleContainer.addEventListener('mouseenter', onEnterInteractiveArea);
        subtitleContainer.addEventListener('mouseleave', onLeaveInteractiveArea);
    }

    // Note: We don't use document-level mousemove tracking because:
    // 1. The overlay body has pointer-events: none, so document won't receive mouse events
    // 2. Only the frame, subtitles and toolbar receive mouse events
    // 3. This ensures clean enter/leave detection without false triggers
}

// RESIZE HANDLES

function setupResizeHandles(captureFrame) {
    if (!captureFrame) return;

    const handles = captureFrame.querySelectorAll('.resize-handle');

    handles.forEach(handle => {
        handle.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (!overlayState.region) return;

            overlayState.isResizing = true;
            overlayState.resizeHandle = handle.dataset.position;
            overlayState.dragStart = {
                x: e.clientX,
                y: e.clientY,
                regionX: overlayState.region.x,
                regionY: overlayState.region.y,
                regionW: overlayState.region.width,
                regionH: overlayState.region.height,
            };

            cancelClickThrough();
            updateInteractionClasses();
            document.body.style.cursor = getResizeCursor(overlayState.resizeHandle);
        });
    });

    document.addEventListener('mousemove', handleResize);
    document.addEventListener('mouseup', handleResizeEnd);
}

function getResizeCursor(position) {
    const cursors = {
        'nw': 'nwse-resize', 'n': 'ns-resize', 'ne': 'nesw-resize',
        'w': 'ew-resize', 'e': 'ew-resize',
        'sw': 'nesw-resize', 's': 'ns-resize', 'se': 'nwse-resize',
    };
    return cursors[position] || 'default';
}

function handleResize(e) {
    if (!overlayState.isResizing || !overlayState.region) return;

    const { x: startX, y: startY, regionX, regionY, regionW, regionH } = overlayState.dragStart;

    overlayState.region = resizeRegion(
        { x: regionX, y: regionY, width: regionW, height: regionH },
        overlayState.resizeHandle,
        e.clientX - startX,
        e.clientY - startY,
        MIN_REGION_SIZE,
    );

    applyRegionToOverlay(overlayState.region, true);
}

async function handleResizeEnd() {
    if (!overlayState.isResizing) return;

    overlayState.isResizing = false;
    overlayState.resizeHandle = null;
    document.body.style.cursor = 'default';
    updateInteractionClasses();

    await saveRegionToBackend();

    scheduleFadeOut();
}

// DRAG TO REPOSITION

function setupDragToReposition(captureFrame) {
    if (!captureFrame) return;

    captureFrame.addEventListener('mousedown', (e) => {
        // Ignore if clicking on a resize handle or if already resizing
        if (e.target.classList.contains('resize-handle') || overlayState.isResizing) return;
        if (!overlayState.region) return;

        e.preventDefault();

        overlayState.isDragging = true;
        overlayState.dragStart = {
            x: e.clientX,
            y: e.clientY,
            regionX: overlayState.region.x,
            regionY: overlayState.region.y,
            regionW: overlayState.region.width,
            regionH: overlayState.region.height,
        };

        cancelClickThrough();
        updateInteractionClasses();
        document.body.style.cursor = 'move';
    });

    document.addEventListener('mousemove', handleDrag);
    document.addEventListener('mouseup', handleDragEnd);
}

function handleDrag(e) {
    if (!overlayState.isDragging || !overlayState.region) return;

    const { x: startX, y: startY, regionX, regionY, regionW, regionH } = overlayState.dragStart;

    overlayState.region = moveRegion(
        { x: regionX, y: regionY, width: regionW, height: regionH },
        e.clientX - startX,
        e.clientY - startY,
    );

    applyRegionToOverlay(overlayState.region, true);
}

async function handleDragEnd() {
    if (!overlayState.isDragging) return;

    overlayState.isDragging = false;
    document.body.style.cursor = 'default';
    updateInteractionClasses();

    await saveRegionToBackend();

    scheduleFadeOut();
}

// SAVE REGION TO BACKEND

async function saveRegionToBackend() {
    if (!overlayState.region) return;

    try {
        const { x, y, width, height } = overlayState.region;
        const scaleFactor = await refreshScaleFactor();
        await window.__TAURI__.core.invoke('set_capture_region', {
            x, y, width, height, scaleFactor
        });
        overlayState.committedRegion = { x, y, width, height };
        subtitlePlate.render();
        console.log('💾 Region saved:', overlayState.region);
    } catch (e) {
        console.error('Failed to save region:', e);
        const saved = await window.__TAURI__.core.invoke('get_capture_region').catch(error => console.warn('Failed to restore capture frame:', error));
        if (saved) applyRegionToOverlay(saved);
    }
}

// EVENT LISTENERS

async function setupEventListeners(elements) {
    const {
        captureFrame,
        subtitleContainer,
        subtitleText,
        debugStatus,
    } = elements;

    try {
        // Region updates
        await window.__TAURI__.event.listen('overlay-update-region', (event) => {
            const region = event.payload;
            console.log('📍 Region update:', region);

            // Only update if not currently dragging/resizing
            if (!overlayState.isDragging && !overlayState.isResizing) {
                applyRegionToOverlay(region);
            } else {
                overlayState.committedRegion = region;
                subtitlePlate.render();
            }
        });

        // Translation updates
        await window.__TAURI__.event.listen('translation-update', (event) => {
            if (subtitleContainer.classList.contains('exiting') || !window.PipelineUpdate.shouldAccept(
                overlayState.lastPipelinePosition,
                event.payload
            )) {
                console.debug('Discarded stale overlay update');
                return;
            }
            overlayState.lastPipelinePosition =
                window.PipelineUpdate.position(event.payload) ||
                overlayState.lastPipelinePosition;
            const { original, translated, timestamp, backendUsed, warnings, displayState } = event.payload;
            const presentation = getTranslationPresentation(displayState, backendUsed, warnings);

            sessionStatus.translation(event.payload);
            const surface = resolveSubtitleSurface(presentation, translated, overlayState.currentText);
            if (surface.mode === 'text') {
                updateSubtitleText(subtitleText, translated);
                void window.__TAURI__.core.invoke('feedback_overlay_received', {sessionId: event.payload.sessionId, captureId: event.payload.captureId}).catch(() => {});
            } else if (surface.mode === 'clear') {
                overlayState.currentText = '';
                subtitleText.textContent = '';
                subtitlePlate.line(false);
            } else {
                subtitlePlate.line(surface.showContainer);
            }

            requestAnimationFrame(() => {
                if (overlayState.region) {
                    subtitlePlate.render();
                    scheduleWindowClipUpdate();
                }
            });
            if (debugStatus) {
                debugStatus.removeAttribute('data-i18n');
                lastDiagnostics = {
                    state: presentation.state, backendUsed, warnings,
                    modelMs: event.payload.modelMs, totalMs: event.payload.totalMs,
                    source: original, now: new Date(timestamp).toLocaleTimeString(),
                };
                debugStatus.textContent = buildDiagnosticsText(lastDiagnostics);
            }
        });

        // Visibility changes
        await window.__TAURI__.event.listen('overlay-visibility', async (event) => {
            const visible = event.payload;
            console.log('👁️ Visibility:', visible);
            overlayState.isVisible = visible;
            sessionStatus.visibility(visible);

            const session = subtitlePlate.closeSession(!visible);
            if (visible) {
                // A stop inside the fade window leaves its hide cleanup pending.
                // Firing it now would hide the capture frame we are about to
                // show, for the rest of the session.
                overlayTimers.cancel(HIDE_CLEANUP_TIMER);
                // The window is re-shown here, so the cached click-through and clip
                // state can no longer be trusted to match what the OS window has.
                overlayState.isClickThrough = null;
                lastClipPayload = null;
                await refreshScaleFactor();
                // Ensure the capture frame is visible immediately (it may still be faded from a previous session)
                showCaptureFrame();
                captureFrame.classList.remove('exiting');
                subtitleContainer.classList.remove('exiting');
                // Fetch region and show
                try {
                    const region = await window.__TAURI__.core.invoke('get_capture_region');
                    if (region) {
                        applyRegionToOverlay(region);
                    }
                } catch (e) {
                    console.error('Failed to fetch region:', e);
                }

                if (!overlayState.isVisible || !await subtitlePlate.restore(session)) return;
                captureFrame.classList.remove('hidden');
                captureFrame.classList.add('visible');
                captureFrame.classList.remove('faded');
                captureFrame.classList.add('entering');
                requestAnimationFrame(() => captureFrame.classList.remove('entering'));
                scheduleWindowClipUpdate();

                // Start fade timer (frame fades after inactivity)
                scheduleFadeOut();
                startClickThroughMonitor();
                await setOverlayClickThrough(true);
            } else {
                // Fade everything out (Rust will hide the window after a short delay).
                settingsMenuControls?.close();
                // Keep `visible` during the fade so the Win32 window region stays clipped.
                captureFrame.classList.remove('entering');
                captureFrame.classList.remove('faded');
                captureFrame.classList.remove('hidden');
                captureFrame.classList.add('visible');
                captureFrame.classList.add('exiting');

                if (subtitleContainer.classList.contains('visible')) {
                    subtitleContainer.classList.add('exiting');
                }

                scheduleWindowClipUpdate();

                // Reset cached subtitle text so restarting translation shows the first line even
                // if it's identical to the previous session.
                overlayState.currentText = '';

                overlayTimers.cancel(FRAME_FADE_TIMER);
                stopClickThroughMonitor();

                // Final cleanup after the fade (best effort).
                overlayTimers.timeout(HIDE_CLEANUP_TIMER, () => {
                    captureFrame.classList.add('hidden');
                    captureFrame.classList.remove('visible', 'exiting', 'faded');

                    subtitleContainer.classList.remove('exiting');
                    subtitlePlate.finishFade();
                }, OVERLAY_VISIBILITY_FADE_MS);
                await setOverlayClickThrough(true);
            }
        });

        // Listen for settings updates from main UI
        await window.__TAURI__.event.listen('overlay-settings-updated', async (event) => {
            const payload = event.payload || {};
            console.log('⚙️ Overlay settings updated from main UI:', payload);

            const { applied, next } = patchAppearance(overlayState, payload);
            Object.assign(overlayState, next);

            if (applied.includes('fontSize')) settingsMenuControls?.syncFontSize(overlayState.fontSize);
            if (applied.includes('lightBackground')) settingsMenuControls?.syncPlate(overlayState.lightBackground);

            // Apply all styles to subtitle elements
            applyOverlayStyles();

            // Reposition subtitle if needed (font size affects layout)
            if (overlayState.region && subtitleContainer) {
                subtitlePlate.render();
            }

            if (applied.includes('showDiagnostics')) updateDiagnosticsVisibility();
        });

        // Liveness: ready only after every required listener above registered (#112).
        window.OverlayLiveness.signalReady();
    } catch (error) {
        console.error('❌ Failed to set up event listeners:', error);
    }
}

// UPDATE FUNCTIONS

function updateCaptureFrame(frame, region) {
    if (!region || !frame) return;

    frame.style.left = `${region.x}px`;
    frame.style.top = `${region.y}px`;
    frame.style.width = `${region.width}px`;
    frame.style.height = `${region.height}px`;
}

// Single owner of "the capture region moved". The frame, the subtitle plate,
// the Win32 clip, and the diagnostics readout are four views of one rectangle;
// updating any of them alone leaves the overlay drawn in one place and clipped
// in another. `initOverlay` deliberately does not call this: the region comes
// from the backend once the overlay is shown, and `show_overlay` resets the
// clip so a stale one from a previous session cannot hide the new frame (#113).
function applyRegionToOverlay(region, preview = false) {
    if (!region) return;
    if (!preview) overlayState.committedRegion = region;
    region = window.SelectorGeometry.containRegion(region, {
        x: 0, y: 0, width: window.innerWidth, height: window.innerHeight,
    });
    overlayState.region = region;

    updateCaptureFrame(document.getElementById('capture-frame'), region);
    subtitlePlate.render();
    sessionStatus?.reposition();
    scheduleWindowClipUpdate();

    const debugRegion = document.getElementById('debug-region');
    if (debugRegion) {
        debugRegion.removeAttribute('data-i18n');
        debugRegion.textContent = t('overlay.region', region);
    }
}

function updateSubtitleText(textElement, newText) {
    if (!newText || newText.trim() === '') {
        subtitlePlate.line(false);
        return;
    }

    if (newText === overlayState.currentText) return;

    overlayState.currentText = newText;
    textElement.textContent = newText;

    subtitlePlate.line(true);
}

// WINDOW REGION CLIPPING (Windows transparency workaround)

// Restrict the overlay to visible UI so WebView2 opacity regressions cannot cover the screen.
let clipUpdateLoopRunning = false;
let clipUpdateLoopUntilMs = 0;
let lastClipPayload = null;

function scheduleWindowClipUpdate() {
    // Many overlay elements (capture frame + subtitle container) animate position/size
    // with CSS transitions. If we only set the window region once, those transitions can
    // get clipped mid-animation. To keep things looking smooth, update the window region
    // for a short period after any change.
    clipUpdateLoopUntilMs = Date.now() + 350;
    if (clipUpdateLoopRunning) return;

    clipUpdateLoopRunning = true;
    requestAnimationFrame(runWindowClipUpdateLoop);
}

async function updateOverlayWindowClip() {
    if (!window.__TAURI__?.core?.invoke) return;

    const captureFrame = document.getElementById('capture-frame');
    const subtitleContainer = document.getElementById('subtitle-container');
    const debugInfo = document.getElementById('debug-info');
    const toolbar = document.getElementById('overlay-toolbar');
    const settingsMenu = document.getElementById('settings-menu');

    const frameVisible = captureFrame &&
        captureFrame.classList.contains('visible') &&
        !captureFrame.classList.contains('faded');

    const frameRegion = frameVisible && overlayState.region ? overlayState.region : null;

    let subtitleBounds = null;
    if (subtitleContainer && subtitleContainer.classList.contains('visible') && !subtitleContainer.classList.contains('hidden')) {
        subtitleBounds = roundedRectBounds(subtitleContainer.getBoundingClientRect());
    }

    try {
        // Rust scales these logical rectangles when installing the native clip.
        const scaleFactor = await getScaleFactor();

        // Keep the frame ring tight. Controls positioned outside the frame must
        // be passed as their own small rectangles or they get clipped.
        const bounds = [];
        const radii = [];

        if (captureFrame && frameVisible) {
            captureFrame.querySelectorAll('.resize-handle')
                .forEach((handle) => appendClipSurface(bounds, radii, handle));
        }

        if (toolbar && frameVisible && !toolbar.hidden) {
            appendClipSurface(bounds, radii, toolbar);
        }

        const status = document.getElementById('overlay-session-status');
        if (status && !status.hidden) appendClipSurface(bounds, radii, status);

        const tip = document.getElementById('plate-tip');
        if (!tip.hidden) appendClipSurface(bounds, radii, tip);

        if (debugInfo) {
            const style = getComputedStyle(debugInfo);
            const opacity = parseFloat(style.opacity || '0');
            if (style.display !== 'none' && opacity > 0.05) {
                appendClipSurface(bounds, radii, debugInfo);
            }
        }

        // Include visible controls that are not children of the frame.
        if (settingsMenu && overlayState.settingsOpen) {
            appendClipSurface(bounds, radii, settingsMenu);
        }

        const payload = {
            frameRegion,
            subtitleBounds,
            handleBounds: bounds.length > 0 ? bounds : null,
            controlRadii: radii.length > 0 ? radii : null,
            scaleFactor,
        };

        // The settle loop runs every animation frame while geometry animates, but
        // the command is synchronous on the Tauri main thread. Resending identical
        // geometry starves capture, OCR, and the click-through monitor.
        if (clipPayloadEquals(payload, lastClipPayload)) return;

        await window.__TAURI__.core.invoke('set_overlay_window_clip', payload);
        lastClipPayload = payload;
    } catch (e) {
        // Ignore - this is a best-effort platform workaround.
    }
}

async function runWindowClipUpdateLoop() {
    try {
        await updateOverlayWindowClip();
    } finally {
        if (Date.now() < clipUpdateLoopUntilMs) {
            requestAnimationFrame(runWindowClipUpdateLoop);
        } else {
            clipUpdateLoopRunning = false;
        }
    }
}

// SETTINGS FUNCTIONS

async function loadOverlaySettings() {
    try {
        const settings = await window.__TAURI__.core.invoke('get_settings');
        if (settings?.overlay) {
            Object.assign(overlayState, hydrateAppearance(settings.overlay));

            // Apply all styles to subtitle elements
            applyOverlayStyles();

            // Apply diagnostics visibility
            updateDiagnosticsVisibility();

        }
    } catch (e) {
        console.error('Failed to load settings:', e);
    }
}

function applyOverlayStyles() {
    const subtitleText = document.getElementById('subtitle-text');
    const subtitleContainer = document.getElementById('subtitle-container');

    if (subtitleText) {
        subtitleText.style.fontSize = `${overlayState.fontSize}px`;
        subtitleText.style.fontFamily = overlayState.fontFamily;
        subtitleText.style.color = overlayState.lightBackground ? '' : overlayState.textColor;
    }

    if (subtitleContainer) {
        // Never write an inline background here. The plate colour is opaque in
        // CSS on purpose - the layered window supplies the translucency - and an
        // rgba() written inline composited against WebView2's opaque white
        // backing, which is what made the plate look washed-out white.
        subtitleContainer.classList.toggle('light', overlayState.lightBackground === true);
    }

    console.log('🎨 Applied overlay styles:', overlayState.fontSize, overlayState.fontFamily);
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

    // The window region still contains the old panel rectangle until it is
    // rebuilt, and a clipped area with nothing painted in it renders as a solid
    // white block over the video.
    scheduleWindowClipUpdate();
}

async function saveOverlaySettings(overlayEdit) {
    try {
        await window.TauriBridge.invoke('save_settings', { overlayEdit });
    } catch (e) {
        console.error('Failed to save settings:', e);
    }
}

// Lets a change made in the main window move the popup's own controls.
let settingsMenuControls = null;

function setupSettingsButton(button, menu, subtitleText, subtitleContainer) {
    const fontSizeSlider = document.getElementById('font-size-slider');
    if (fontSizeSlider) Object.assign(fontSizeSlider, { min: FONT_SIZE_MIN, max: FONT_SIZE_MAX });
    settingsMenuControls = setupSettingsMenu({
        button,
        menu,
        closeButton: document.getElementById('settings-close'),
        fontSizeSlider,
        fontSizeDisplay: document.getElementById('font-size-display'),
        plateInputs: [...document.querySelectorAll('input[name="subtitle-plate"]')],
        initialFontSize: overlayState.fontSize,
        initialLight: overlayState.lightBackground,
        onLight: (on) => { overlayState.lightBackground = on; applyOverlayStyles(); },
        onOpenChange: (open) => {
            overlayState.settingsOpen = open;
            if (open) {
                showCaptureFrame();
            } else {
                scheduleFadeOut();
            }
            scheduleWindowClipUpdate();
        },
        onFontSize: (newSize) => {
            overlayState.fontSize = newSize;
            if (subtitleText) subtitleText.style.fontSize = `${newSize}px`;
            if (overlayState.region && subtitleContainer) {
                subtitlePlate.render();
            }
        },
        onCommit: saveOverlaySettings,
    });
}

// EXPORTS

window.OverlayController = {
    state: overlayState,
};
