/* global module */

// Overlay settings popup wiring.
//
// The overlay window is click-through outside its interactive surfaces, so a
// click on the desktop never reaches this document. The popup must therefore own an
// explicit close affordance (close button, Escape, and the gear toggle) rather
// than relying on an outside-click handler alone.
//
// It holds quick adjustments only - text size and plate scheme. The main
// window's Subtitle style page changes the same settings.
(function exposeOverlaySettingsMenu(root) {
  function setMenuOpen(menu, open) {
    menu.classList.toggle("visible", open);
    menu.classList.toggle("hidden", !open);
  }

  function syncFontSize(slider, display, value) {
    if (slider) {
      slider.value = String(value);
      const min = Number(slider.min);
      const max = Number(slider.max);
      if (max > min) slider.style.setProperty("--ratio", String((value - min) / (max - min)));
    }
    if (display) display.textContent = `${value} px`;
  }

  function syncPlate(inputs, light) {
    for (const input of inputs) {
      input.checked = input.value === (light ? "light" : "dark");
    }
  }

  // options: { button, menu, closeButton, fontSizeSlider, fontSizeDisplay,
  //            plateInputs, initialFontSize, initialLight,
  //            onOpenChange, onFontSize, onLight, onCommit }
  function setupSettingsMenu(options) {
    const {
      button,
      menu,
      closeButton,
      fontSizeSlider,
      fontSizeDisplay,
      plateInputs = [],
      initialFontSize,
      initialLight,
      onOpenChange,
      onFontSize,
      onLight,
      onCommit,
    } = options;

    if (!button || !menu) return null;

    let open = false;
    button.setAttribute("aria-expanded", "false");

    syncFontSize(fontSizeSlider, fontSizeDisplay, initialFontSize);
    syncPlate(plateInputs, initialLight === true);

    const applyOpen = (next, restoreFocus = true) => {
      if (open === next) return;
      open = next;
      setMenuOpen(menu, open);
      button.setAttribute("aria-expanded", String(open));
      onOpenChange(open);
      if (open) (closeButton || fontSizeSlider)?.focus();
      else if (restoreFocus) button.focus();
    };

    // Keep the capture frame from starting a drag when the gear is pressed.
    button.addEventListener("mousedown", (event) => {
      event.stopPropagation();
    });

    button.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      applyOpen(!open);
    });

    if (closeButton) {
      closeButton.addEventListener("mousedown", (event) => event.stopPropagation());
      closeButton.addEventListener("click", (event) => {
        event.stopPropagation();
        event.preventDefault();
        applyOpen(false);
      });
    }

    // Only reaches us when the click lands on an interactive overlay surface.
    document.addEventListener("click", (event) => {
      if (!open) return;
      if (menu.contains(event.target) || event.target === button) return;
      applyOpen(false, false);
    });

    document.addEventListener("keydown", (event) => {
      if (open && event.key === "Escape") {
        event.preventDefault();
        applyOpen(false);
      }
    });

    if (fontSizeSlider) {
      fontSizeSlider.addEventListener("input", (event) => {
        const value = Number.parseInt(event.target.value, 10);
        if (!Number.isFinite(value)) return;
        syncFontSize(fontSizeSlider, fontSizeDisplay, value);
        onFontSize(value);
      });
      fontSizeSlider.addEventListener("change", () =>
        onCommit({ kind: "fontSize", value: Number(fontSizeSlider.value) }),
      );
    }

    for (const input of plateInputs) {
      input.addEventListener("change", () => {
        if (!input.checked) return;
        onLight(input.value === "light");
        onCommit({ kind: "lightBackground", value: input.value === "light" });
      });
    }

    // Never write pointer-events inline. The controls already opt in through
    // CSS, and an inline value outranks the hidden-state rules - leaving a popup
    // sitting at screen centre swallowing every click that reaches the overlay.
    return {
      isOpen: () => open,
      close: () => applyOpen(false, false),
      syncFontSize: (value) => syncFontSize(fontSizeSlider, fontSizeDisplay, value),
      syncPlate: (light) => syncPlate(plateInputs, light),
    };
  }

  const api = { setupSettingsMenu };
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.OverlaySettingsMenu = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
