import { t, subscribeLocale } from "../i18n/index";
import { createActionBar } from "./selector-action-bar";
import { createSubtitleSpaceNotice } from "./selector-subtitle-space";
import { showScreenHint } from "./selector-screen-hint";

const {
    buildCaptureRegionPayload,
    buildDimOverlaySegments,
    containRegion,
    defaultSelectionRect,
    meetsMinimumSelection,
    selectionRectFromPoints,
} = window.SelectorGeometry;
// Shared with the overlay, which enforces a larger minimum rectangle.
const { adjustWithArrow, moveRegion, resizeRegion } = window.RegionGeometry;
const MIN_RESIZE_SIZE = 30;

// Shown in the hint bar instead of a native dialog or a silently dropped drag (#76).
const TOO_SMALL_MESSAGE = 'selector.tooSmall';
const SAVE_FAILED_MESSAGE = 'selector.saveFailed';

const state = {
    isSelecting: false,
    hasSelection: false,
    isSaving: false,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    region: null,
    request: null,
    selectionId: null,
    errorKey: null,
};

let subtitleSpace = null;
let selectionBox = null;
let actionButtons = null;
let actionBar = null;
let confirmBtn = null;
let retryBtn = null;
let cancelBtn = null;
let saveExitBtn = null;
let exitBtn = null;
let errorText = null;
let desktopSnapshot = null;
let overlayTop = null;
let overlayLeft = null;
let overlayRight = null;
let overlayBottom = null;

document.addEventListener('DOMContentLoaded', async () => {
    // Force transparent background via WebView2 API (workaround for Tauri 2.0 transparency issues)
    // On Windows 8+, alpha=0 creates true transparency
    try {
        const currentWebview = window.__TAURI__.webview.getCurrentWebview();
        await currentWebview.setBackgroundColor([0, 0, 0, 0]);
    } catch (e) {
        console.warn('Could not set transparent background via webview API:', e);
        // Fallback: try window API (WebviewWindow combines window + webview)
        try {
            const currentWindow = window.__TAURI__.window.getCurrentWindow();
            await currentWindow.setBackgroundColor([0, 0, 0, 0]);
        } catch (e2) {
            console.warn('Could not set transparent background:', e2);
        }
    }

    selectionBox = document.getElementById('selection-box');
    actionButtons = document.getElementById('action-buttons');
    confirmBtn = document.getElementById('confirm-btn');
    retryBtn = document.getElementById('retry-btn');
    cancelBtn = document.getElementById('cancel-btn');
    saveExitBtn = document.getElementById('save-exit-btn');
    exitBtn = document.getElementById('exit-btn');
    errorText = document.getElementById('selector-error');
    desktopSnapshot = document.getElementById('desktop-snapshot');
    overlayTop = document.getElementById('overlay-top');
    overlayLeft = document.getElementById('overlay-left');
    overlayRight = document.getElementById('overlay-right');
    overlayBottom = document.getElementById('overlay-bottom');

    if (!selectionBox || !actionButtons) {
        console.error('Failed to find required DOM elements');
        return;
    }

    subtitleSpace = createSubtitleSpaceNotice(window.TauriBridge.invoke, () => {
        confirmBtn?.focus({ preventScroll: true });
        updateSelectionBox();
    });
    actionBar = createActionBar(actionButtons, subtitleSpace);

    // A desktop snapshot works around WebView2 transparency regressions.
    await setupSelectorSnapshotBackground();
    await loadSelectionRequest();
    const unsubscribeLocale = subscribeLocale(() => {
        applySelectionRequest(state.request);
        if (state.errorKey) errorText.textContent = t(state.errorKey);
    });
    window.addEventListener("pagehide", unsubscribeLocale, { once: true });

    setupEventListeners();
    dimOverlayFull();
    await restoreExistingSelection();

    try {
        const currentWindow = window.__TAURI__.window.getCurrentWindow();
        await currentWindow.setFocus();
    } catch (e) {
        console.warn('Could not set window focus:', e);
    }

    document.body.setAttribute('tabindex', '-1');
    if (!state.hasSelection) document.body.focus();
});

// DESKTOP SNAPSHOT BACKGROUND (TRANSPARENCY WORKAROUND)

async function setupSelectorSnapshotBackground() {
    if (!window.TauriBridge.isTauri || !desktopSnapshot) return;

    // A reused selector receives its background before the selector-opened event.
    try {
        await window.TauriBridge.event.listen('selector-background-snapshot', (event) => {
            applySelectorSnapshot(event.payload);
        });
        await window.TauriBridge.event.listen('selector-opened', async () => {
            await loadSelectionRequest();
            resetSelection();
            await restoreExistingSelection();
        });
    } catch (e) {
        console.warn('Failed to listen for selector background snapshot events:', e);
    }

    try {
        const snapshot = await window.TauriBridge.invoke('get_selector_snapshot');
        applySelectorSnapshot(snapshot);
    } catch (e) {
        console.warn('Failed to load selector background snapshot:', e);
    }
}

async function loadSelectionRequest() {
    applySelectionRequest(await window.TauriBridge.invoke('get_area_selection_request'));
    await Promise.all([subtitleSpace.load(), showScreenHint(window.TauriBridge.invoke)]);
}

function applySelectionRequest(request) {
    state.request = request;
    const label = t(request?.startTranslation ? 'selector.start' : 'selector.use');
    document.querySelectorAll('[data-confirm-label]').forEach(element => { element.textContent = label; });
    if (saveExitBtn) saveExitBtn.hidden = !request?.startTranslation;
}

function applySelectorSnapshot(snapshot) {
    if (!desktopSnapshot) return;
    // The initial IPC read can resolve after a newer snapshot event. Tokens
    // increase with each open, even when native capture produced no image.
    const id = snapshot?.selectionId ?? null;
    if (state.selectionId !== null && (id === null || id < state.selectionId)) return;
    state.selectionId = id;
    if (snapshot?.imageUrl) desktopSnapshot.src = snapshot.imageUrl;
    else desktopSnapshot.removeAttribute('src');
}

// DIM OVERLAY ("HOLE" AROUND SELECTION)

function dimOverlayFull() {
    if (!overlayTop || !overlayLeft || !overlayRight || !overlayBottom) return;

    overlayTop.style.top = '0px';
    overlayTop.style.left = '0px';
    overlayTop.style.width = '100%';
    overlayTop.style.height = '100%';

    // Collapse the other segments to avoid seams.
    overlayLeft.style.width = '0px';
    overlayLeft.style.height = '0px';
    overlayRight.style.width = '0px';
    overlayRight.style.height = '0px';
    overlayBottom.style.width = '0px';
    overlayBottom.style.height = '0px';
}

function dimOverlayWithHole(left, top, width, height) {
    if (!overlayTop || !overlayLeft || !overlayRight || !overlayBottom) return;

    const segments = buildDimOverlaySegments(
        { x: left, y: top, width, height },
        { width: window.innerWidth, height: window.innerHeight },
    );

    applyDimSegmentStyle(overlayTop, segments.top, true);
    applyDimSegmentStyle(overlayBottom, segments.bottom, true);
    applyDimSegmentStyle(overlayLeft, segments.left);
    applyDimSegmentStyle(overlayRight, segments.right);
}

function applyDimSegmentStyle(element, segment, fullWidth = false) {
    element.style.top = `${segment.top}px`;
    element.style.left = `${segment.left}px`;
    element.style.width = fullWidth ? '100%' : `${segment.width}px`;
    element.style.height = `${segment.height}px`;
}

function setupEventListeners() {
    // Mouse events for selection (on overlay area only)
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    // Capture phase on the window, so the selector's keys work whichever
    // element holds focus.
    window.addEventListener('keydown', handleKeyDown, true);

    // Right-click cancels (common in region selectors)
    document.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        cancelSelection();
    });

    cancelBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelSelection();
    });
    confirmBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        confirmSelection();
    });
    retryBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        resetSelection();
    });
    saveExitBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        confirmSelection(false);
    });
    exitBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelSelection();
    });
}

async function restoreExistingSelection() {
    if (!window.TauriBridge.isTauri) return;

    try {
        const existing = await window.TauriBridge.invoke('get_capture_region');
        if (!existing) return;
        if (!Number.isFinite(existing.width) || existing.width <= 0) return;
        if (!Number.isFinite(existing.height) || existing.height <= 0) return;

        showSelection({ ...existing });
    } catch (e) {
        console.warn('Failed to restore existing selection:', e);
    }
}

function setPhase(phase, messageKey = null) {
    document.body.dataset.phase = phase;
    state.errorKey = messageKey;
    if (errorText) errorText.textContent = messageKey ? t(messageKey) : '';
}

function setRegion(region) {
    state.region = region;
    state.startX = region.x;
    state.startY = region.y;
    state.currentX = region.x + region.width;
    state.currentY = region.y + region.height;
}

// Single entry to "a selection exists": a finished drag, a restored region,
// or a box placed from the keyboard.
function showSelection(region) {
    state.isSelecting = false;
    state.hasSelection = true;
    setRegion(containRegion(region, selectorViewport()));

    selectionBox.classList.add('active', 'has-selection');
    actionButtons.classList.add('visible');
    setupDragAndResize();
    document.body.classList.add('selection-ready');
    setPhase('adjust');
    updateSelectionBox();
}

// All selector geometry is in local CSS pixels; the backend adds the display origin.
function selectorViewport() {
    return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
}

function selectorPoint(event) {
    return {
        x: Math.max(0, Math.min(event.clientX, window.innerWidth)),
        y: Math.max(0, Math.min(event.clientY, window.innerHeight)),
    };
}

function handleMouseDown(e) {
    // Clicks on the hint bar and the buttons are not the start of a drag.
    if (e.target.closest('.instructions, .action-buttons')) {
        return;
    }

    if (state.hasSelection) {
        return;
    }

    e.preventDefault();
    // Drawing returns Enter to the selector's confirmation shortcut.
    document.body.focus({ preventScroll: true });

    state.isSelecting = true;
    const { x, y } = selectorPoint(e);
    state.startX = state.currentX = x;
    state.startY = state.currentY = y;

    actionButtons.classList.remove('visible');
    selectionBox.classList.add('active');
    setPhase('draw');
    updateSelectionBox();
}

// Single owner of the document mousemove. Once a selection exists the same
// gesture means drag or resize instead of "draw a new rectangle", so the mode
// is branched here rather than by rebinding this handler later in the file.
function handleMouseMove(e) {
    if (isDragging) {
        e.preventDefault();
        handleDrag(e);
        return;
    }
    if (isResizing) {
        e.preventDefault();
        handleResize(e);
        return;
    }

    if (!state.isSelecting) return;

    e.preventDefault();
    const { x, y } = selectorPoint(e);
    state.currentX = x;
    state.currentY = y;

    updateSelectionBox();
}

// Single owner of the document mouseup, branching on the same three modes.
function handleMouseUp(e) {
    if (isDragging || isResizing) {
        e.preventDefault();
        isDragging = isResizing = false;
        resizeHandle = dragRegionStart = null;
        actionBar.release();
        updateSelectionBox();
        return;
    }

    if (!state.isSelecting) return;

    e.preventDefault();
    state.isSelecting = false;
    const { x, y } = selectorPoint(e);
    state.currentX = x;
    state.currentY = y;

    const region = calculateRegion();

    // Keep the rejected box on screen so the user can see what was too small.
    if (!meetsMinimumSelection(region)) {
        setPhase('error', TOO_SMALL_MESSAGE);
        return;
    }

    showSelection(region);
}

function handleKeyDown(e) {
    if (e.key === 'Escape') {
        e.preventDefault();
        cancelSelection();
        return;
    }

    const viewport = selectorViewport();
    if (e.key === 'Enter') {
        // A focused button acts on Enter itself - Redraw must not confirm.
        if (e.target instanceof Element && e.target.closest('button')) return;
        e.preventDefault();
        if (state.hasSelection) {
            confirmSelection();
        } else if (!state.isSelecting) {
            showSelection(defaultSelectionRect(viewport));
            confirmBtn?.focus({ preventScroll: true });
        }
        return;
    }
    // Shift resizes. Arrows with any other modifier belong to the system.
    if (!state.hasSelection || state.isSaving || isDragging || isResizing) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const adjusted = adjustWithArrow(state.region, e.key, e.shiftKey, viewport, MIN_RESIZE_SIZE);
    if (!adjusted) return;
    e.preventDefault();
    setRegion(adjusted);
    setPhase('adjust');
    updateSelectionBox();
}

function updateSelectionBox() {
    const region = calculateRegion();

    selectionBox.style.left = `${region.x}px`;
    selectionBox.style.top = `${region.y}px`;
    selectionBox.style.width = `${region.width}px`;
    selectionBox.style.height = `${region.height}px`;

    // Dim outside the selection for a "snipping tool" feel
    dimOverlayWithHole(region.x, region.y, region.width, region.height);

    if (actionButtons.classList.contains('visible')) {
        actionBar.place(region);
    }
}

function calculateRegion() {
    return selectionRectFromPoints(
        state.startX,
        state.startY,
        state.currentX,
        state.currentY,
    );
}

async function confirmSelection(startTranslation = Boolean(state.request?.startTranslation)) {
    if (!state.region || state.isSaving || subtitleSpace.saving()) return;
    state.isSaving = true;

    let scaleFactor = 1;
    try {
        const currentWindow = window.__TAURI__.window.getCurrentWindow();
        scaleFactor = await currentWindow.scaleFactor();
    } catch (e) {
        console.warn('Failed to read scale factor, defaulting to 1:', e);
    }

    const regionData = buildCaptureRegionPayload(
        state.region,
        { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
        scaleFactor,
    );

    try {
        if (state.request) {
            const { scaleFactor: scale, ...region } = regionData;
            await window.selectorLeave(() => window.TauriBridge.invoke('complete_area_selection', {
                requestId: state.request.requestId, region, scaleFactor: scale, selectionId: state.selectionId, startTranslation,
            }));
        } else {
            await window.TauriBridge.invoke('set_capture_region', { ...regionData, selectionId: state.selectionId });
            await closeWindow();
        }
        resetSelection();
    } catch (error) {
        console.error('Failed to save region:', error);
        setPhase('error', String(error).includes('display changed') ? 'selector.displayChanged' : SAVE_FAILED_MESSAGE);
    } finally {
        state.isSaving = false;
    }
}

function resetSelection() {
    isDragging = isResizing = false;
    resizeHandle = dragRegionStart = null;
    actionBar.release();
    state.isSelecting = false;
    state.hasSelection = false;
    state.region = null;

    selectionBox.classList.remove('active', 'has-selection');
    actionButtons.classList.remove('visible');

    document.body.classList.remove('selection-ready');
    setPhase('draw');
    dimOverlayFull();
    document.body.focus({ preventScroll: true });
}

async function cancelSelection() {
    if (state.isSaving || subtitleSpace.saving()) return;
    state.isSaving = true;
    try {
        if (state.request) {
            await window.selectorLeave(() => window.TauriBridge.invoke('complete_area_selection', {
                requestId: state.request.requestId, region: null,
            }));
        } else await closeWindow();
        resetSelection();
    } catch (error) {
        console.error('Failed to cancel area selection:', error);
        setPhase('error', 'selector.closeFailed');
    } finally {
        state.isSaving = false;
    }
}

async function closeWindow() {
    await window.selectorLeave(() => window.TauriBridge.invoke('close_area_selector'));
}

let isDragging = false;
let isResizing = false;
let resizeHandle = null;
let dragStartX = 0;
let dragStartY = 0;
let dragRegionStart = null;
let dragResizeListenersAttached = false;

function setupDragAndResize() {
    if (dragResizeListenersAttached) return;
    dragResizeListenersAttached = true;

    // Handle resize handle mouse down
    const handles = selectionBox.querySelectorAll('.resize-handle');
    handles.forEach(handle => {
        handle.addEventListener('mousedown', handleResizeStart);
    });

    // Handle drag start on the selection box itself
    selectionBox.addEventListener('mousedown', handleDragStart);
}

function handleResizeStart(e) {
    if (!state.hasSelection) return;

    e.preventDefault();
    e.stopPropagation();

    isResizing = true;
    resizeHandle = e.target.dataset.position;
    const point = selectorPoint(e);
    dragStartX = point.x;
    dragStartY = point.y;
    dragRegionStart = { ...state.region };
    actionBar.hold();
    setPhase('adjust');
}

function handleDragStart(e) {
    if (!state.hasSelection) return;

    // Ignore if clicking on resize handle or button
    if (e.target.classList.contains('resize-handle') || e.target.closest('button')) {
        return;
    }

    e.preventDefault();
    e.stopPropagation();

    isDragging = true;
    const point = selectorPoint(e);
    dragStartX = point.x;
    dragStartY = point.y;
    dragRegionStart = { ...state.region };
    actionBar.hold();
    setPhase('adjust');
}

function handleDrag(e) {
    if (!dragRegionStart) return;

    const point = selectorPoint(e);
    const deltaX = point.x - dragStartX;
    const deltaY = point.y - dragStartY;

    setRegion(containRegion(moveRegion(dragRegionStart, deltaX, deltaY), selectorViewport()));
    updateSelectionBox();
}

function handleResize(e) {
    if (!dragRegionStart || !resizeHandle) return;

    const point = selectorPoint(e);
    const deltaX = point.x - dragStartX;
    const deltaY = point.y - dragStartY;

    setRegion(containRegion(resizeRegion(dragRegionStart, resizeHandle, deltaX, deltaY, MIN_RESIZE_SIZE), selectorViewport()));
    updateSelectionBox();
}
