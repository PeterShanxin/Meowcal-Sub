/* global console, document, window, location, history, matchMedia, requestAnimationFrame */
// The canvas page of a user flow. Everything it shows is in #flow-data, so the
// page also works when it is opened from a folder.
(() => {
  const data = JSON.parse(document.getElementById("flow-data").textContent);
  const { flow, layout, shots, findings, changed } = data;
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const $ = (id) => document.getElementById(id);
  const viewport = $("viewport");
  const world = $("world");

  const WORDS = {
    zh: {
      fit: "全图",
      language: "English",
      findings: "改进清单",
      changes: (count) => `有变化的 ${count} 张`,
      close: "关闭",
      back: "上一步",
      next: "下一步",
      from: "怎么到这里",
      to: "接下来",
      code: "相关代码",
      improve: "可以改进",
      mark: (numbers) => `改进 ${numbers.join("、")}`,
      mockup: "这张是示意图：画面属于 Windows 或微软商店，脚本截不到。",
      missing: "这张还没有截图。",
      now: "现在",
      before: "改之前",
      zoomIn: "放大",
      zoomOut: "缩小",
      canvas: "流程画布，可以拖动和缩放",
      impact: { high: "先改这些", medium: "值得改", low: "有空再改" },
    },
    en: {
      fit: "Whole map",
      language: "中文",
      findings: "Improvements",
      changes: (count) => `${count} changed`,
      close: "Close",
      back: "Back",
      next: "Next",
      from: "How the user gets here",
      to: "What comes next",
      code: "Code",
      improve: "Can be better",
      mark: (numbers) =>
        `${numbers.length > 1 ? "Improvements" : "Improvement"} ${numbers.join(", ")}`,
      mockup: "This is a sketch. The screen belongs to Windows or the Microsoft Store.",
      missing: "There is no picture yet.",
      now: "Now",
      before: "Before",
      zoomIn: "Zoom in",
      zoomOut: "Zoom out",
      canvas: "Flow canvas. Drag to move it.",
      impact: { high: "Fix first", medium: "Worth fixing", low: "Later" },
    },
  };
  let language = "zh";
  let onlyChanged = false;
  const words = () => WORDS[language];

  // A packed page keeps its pictures in a few scripts instead of many files.
  const packs = new Map();
  window.addPictures = (name, pictures) => packs.get(name).resolve(pictures);
  function openPack(name) {
    if (!packs.has(name)) {
      const pack = {};
      pack.pictures = new Promise((resolve, reject) => Object.assign(pack, { resolve, reject }));
      packs.set(name, pack);
      const script = document.createElement("script");
      script.src = `pictures/${name}.js`;
      script.onerror = () => {
        packs.delete(name);
        pack.reject(new Error(`Could not load ${script.src}`));
      };
      document.head.append(script);
    }
    return packs.get(name).pictures;
  }
  function image(id, { small = false, before = false, ...properties }) {
    const made = element("img", properties);
    const group = `${before ? "before-" : ""}${language}${small ? "-small" : ""}`;
    if (data.packed)
      openPack(group).then(
        (pictures) => (made.src = pictures[id]),
        (error) => console.warn(error),
      );
    else
      made.src = `images/${before ? "before/" : ""}${language}/${encodeURIComponent(id)}${small ? ".small" : ""}.webp`;
    return made;
  }

  const element = (tag, properties = {}, ...children) => {
    const made = document.createElement(tag);
    for (const [name, value] of Object.entries(properties)) {
      if (name === "class") made.className = value;
      else if (name === "style") Object.assign(made.style, value);
      else if (name.startsWith("on")) made.addEventListener(name.slice(2), value);
      else if (name.includes("-")) made.setAttribute(name, value);
      else made[name] = value;
    }
    made.append(...children.filter((child) => child !== null && child !== undefined));
    return made;
  };
  const px = (value) => `${value}px`;
  const box = ({ x, y, width, height }) => ({
    left: px(x),
    top: px(y),
    width: px(width),
    height: px(height),
  });

  // Drawing

  function drawNodes() {
    $("lanes").replaceChildren(
      ...layout.lanes.map((lane, index) =>
        element(
          "section",
          { class: "lane", style: box(lane) },
          element("h2", {}, `${index + 1}  ${flow.stages[index].title[language]}`),
        ),
      ),
    );
    const parts = [];
    for (const { edge, label } of layout.routes)
      parts.push(
        element("div", { class: `trigger ${edge.kind}`, style: box(label) }, edge.when[language]),
      );
    for (const node of flow.nodes) parts.push(drawCard(node));
    $("nodes").replaceChildren(...parts);
  }

  function drawCard(node) {
    const place = layout.cards[node.id];
    const numbers = findings.flatMap((finding, index) =>
      finding.nodes.includes(node.id) ? [index + 1] : [],
    );
    const shot = shots[node.id]?.[language];
    const picture = shot
      ? image(node.id, {
          small: true,
          class: "shot",
          alt: "",
          loading: "lazy",
          draggable: false,
          style: { aspectRatio: `${shot.width} / ${shot.height}` },
        })
      : element(
          "span",
          { class: "shot no-shot" },
          node.shot ? words().missing : node.note[language],
        );
    const links = flow.edges.filter((edge) => edge.from === node.id && edge.kind === "link");
    return element(
      "article",
      {
        class: `card${onlyChanged && !changed[node.id] ? " dimmed" : ""}`,
        id: `node-${node.id}`,
        style: box(place),
      },
      element(
        "button",
        { class: "open", type: "button", onclick: () => openDetail(node.id) },
        picture,
        element("span", { class: "name" }, node.title[language]),
      ),
      numbers.length
        ? element(
            "button",
            { class: "mark", type: "button", onclick: () => showFindings(numbers) },
            words().mark(numbers),
          )
        : null,
      ...links.map((edge) =>
        element(
          "button",
          { class: "jump", type: "button", onclick: () => goTo(edge.to) },
          `${edge.when[language]} → ${byId.get(edge.to).title[language]}`,
        ),
      ),
    );
  }

  function drawEdges() {
    const namespace = "http://www.w3.org/2000/svg";
    const paths = layout.routes.flatMap(({ edge, path, tip }) =>
      [
        [path, edge.kind],
        [`M${tip.x} ${tip.y}l-13 -7v14z`, `arrow ${edge.kind}`],
      ].map(([d, name]) => {
        const line = document.createElementNS(namespace, "path");
        line.setAttribute("d", d);
        line.setAttribute("class", name);
        return line;
      }),
    );
    $("edges").replaceChildren(...paths);
  }

  function drawChrome() {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    $("flow-title").textContent = flow.title[language];
    $("stages").replaceChildren(
      ...flow.stages.map((stage, index) =>
        element(
          "button",
          { type: "button", onclick: () => showLane(index) },
          stage.title[language],
        ),
      ),
    );
    $("language").textContent = words().language;
    $("zoom-fit").textContent = words().fit;
    $("zoom-in").ariaLabel = words().zoomIn;
    $("zoom-out").ariaLabel = words().zoomOut;
    viewport.ariaLabel = words().canvas;
    $("show-findings").hidden = !findings.length;
    $("show-findings").textContent = words().findings;
    const changes = Object.keys(changed).length;
    $("show-changes").hidden = !changes;
    $("show-changes").textContent = words().changes(changes);
  }

  function drawFindings() {
    const parts = [element("h2", {}, words().findings)];
    for (const impact of ["high", "medium", "low"]) {
      const group = findings.filter((finding) => finding.impact === impact);
      if (!group.length) continue;
      parts.push(element("h3", {}, words().impact[impact]));
      for (const finding of group)
        parts.push(
          element(
            "article",
            { class: "finding", id: `finding-${findings.indexOf(finding) + 1}` },
            element("b", {}, `${findings.indexOf(finding) + 1}`),
            element(
              "div",
              {},
              element("h4", {}, finding.title[language]),
              element("p", {}, finding.detail[language]),
              element(
                "div",
                { class: "where" },
                ...finding.nodes.map((id) =>
                  element(
                    "button",
                    { type: "button", onclick: () => goTo(id) },
                    byId.get(id).title[language],
                  ),
                ),
              ),
            ),
          ),
        );
    }
    $("findings").replaceChildren(...parts);
  }

  function toggleFindings(open) {
    $("findings").hidden = !open;
    $("show-findings").setAttribute("aria-expanded", String(open));
  }

  /** Opens the list at the improvements that a card names. */
  function showFindings(numbers) {
    toggleFindings(true);
    for (const item of $("findings").querySelectorAll(".finding"))
      item.classList.toggle("picked", numbers.includes(Number(item.id.slice("finding-".length))));
    $(`finding-${numbers[0]}`).scrollIntoView({ block: "center" });
  }

  function draw() {
    world.style.width = px(layout.width);
    world.style.height = px(layout.height);
    drawChrome();
    drawEdges();
    drawNodes();
    drawFindings();
    paint();
  }

  // Moving around

  const view = { x: 0, y: 0, z: 1 };
  const MAX_ZOOM = 2;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let gliding = 0;
  const top = () => $("bar").getBoundingClientRect().bottom;
  const fitZoom = () =>
    Math.min((innerWidth - 32) / layout.width, (innerHeight - top() - 48) / layout.height);
  const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(fitZoom() * 0.8, z));

  function paint() {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
    world.style.setProperty("--z", view.z);
    world.classList.toggle("far", view.z < 0.36);
    world.classList.toggle("tiny", view.z < 0.15);
    $("zoom-level").textContent = `${Math.round(view.z * 100)}%`;
    const middle = (innerHeight / 2 - view.y) / view.z;
    const current = layout.lanes.findLastIndex((lane) => lane.y - 80 <= middle);
    [...$("stages").children].forEach((button, index) => {
      const active = index === Math.max(0, current);
      if ((button.getAttribute("aria-current") === "true") === active) return;
      button.setAttribute("aria-current", String(active));
      if (active) button.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  function moveTo(target, glide = true) {
    gliding += 1;
    if (!glide || reducedMotion.matches) {
      Object.assign(view, target);
      return paint();
    }
    const mine = gliding;
    const from = { ...view };
    const started = performance.now();
    const step = (now) => {
      if (mine !== gliding) return;
      const progress = Math.min(1, (now - started) / 420);
      const eased = 1 - (1 - progress) ** 3;
      for (const axis of ["x", "y", "z"])
        view[axis] = from[axis] + (target[axis] - from[axis]) * eased;
      paint();
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function zoomAt(x, y, factor) {
    gliding += 1;
    const z = clampZoom(view.z * factor);
    view.x = x - ((x - view.x) * z) / view.z;
    view.y = y - ((y - view.y) * z) / view.z;
    view.z = z;
    paint();
  }

  function showAll() {
    const z = fitZoom();
    moveTo({
      z,
      x: (innerWidth - layout.width * z) / 2,
      y: top() + (innerHeight - top() - layout.height * z) / 2,
    });
  }

  const readingZoom = () => (innerWidth < 820 ? 0.78 : Math.min(0.8, innerWidth / 1900));

  function showLane(index, glide = true) {
    const z = readingZoom();
    const lane = layout.lanes[index];
    moveTo({ z, x: 14 - lane.x * z, y: top() + 14 - lane.y * z }, glide);
  }

  function goTo(id) {
    const card = layout.cards[id];
    const z = Math.max(view.z, readingZoom());
    const panel = !$("findings").hidden;
    const width = panel && innerWidth >= 820 ? innerWidth - 450 : innerWidth;
    const height = panel && innerWidth < 820 ? innerHeight * 0.42 : innerHeight;
    moveTo({
      z,
      x: width / 2 - (card.x + card.width / 2) * z,
      y: Math.max(top() + 60 - card.y * z, (top() + height) / 2 - (card.y + card.height / 2) * z),
    });
    document.querySelector(".card.found")?.classList.remove("found");
    $(`node-${id}`).classList.add("found");
  }

  const pointers = new Map();
  let dragged = false;
  viewport.addEventListener("pointerdown", (event) => {
    if (event.button > 1) return;
    gliding += 1;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) dragged = false;
  });
  window.addEventListener("pointermove", (event) => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const next = { x: event.clientX, y: event.clientY };
    const others = [...pointers].filter(([id]) => id !== event.pointerId).map(([, point]) => point);
    if (!dragged && !others.length && Math.hypot(next.x - last.x, next.y - last.y) < 5) return;
    dragged = true;
    viewport.classList.add("panning");
    if (others.length) {
      const [other] = others;
      const spread = (point) => Math.hypot(point.x - other.x, point.y - other.y);
      zoomAt((next.x + other.x) / 2, (next.y + other.y) / 2, spread(next) / (spread(last) || 1));
      view.x += (next.x - last.x) / 2;
      view.y += (next.y - last.y) / 2;
    } else {
      view.x += next.x - last.x;
      view.y += next.y - last.y;
    }
    pointers.set(event.pointerId, next);
    paint();
  });
  for (const name of ["pointerup", "pointercancel"])
    window.addEventListener(name, (event) => {
      pointers.delete(event.pointerId);
      if (!pointers.size) viewport.classList.remove("panning");
    });
  // The end of a drag is not a click on the card below the pointer.
  viewport.addEventListener(
    "click",
    (event) => {
      if (!dragged) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  viewport.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey)
        return zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY / 220));
      gliding += 1;
      const unit = event.deltaMode === 1 ? 30 : 1;
      const [x, y] = event.shiftKey ? [event.deltaY, event.deltaX] : [event.deltaX, event.deltaY];
      view.x -= x * unit;
      view.y -= y * unit;
      paint();
    },
    { passive: false },
  );
  viewport.addEventListener("keydown", (event) => {
    const move = {
      ArrowLeft: [120, 0],
      ArrowRight: [-120, 0],
      ArrowUp: [0, 120],
      ArrowDown: [0, -120],
    }[event.key];
    if (move) moveTo({ ...view, x: view.x + move[0], y: view.y + move[1] }, false);
    else if (event.key === "+" || event.key === "=") zoomAt(innerWidth / 2, innerHeight / 2, 1.25);
    else if (event.key === "-") zoomAt(innerWidth / 2, innerHeight / 2, 0.8);
    else if (event.key === "0") showAll();
    else return;
    event.preventDefault();
  });
  // Keyboard focus can land on a card outside the window.
  $("nodes").addEventListener("focusin", (event) => {
    if (!event.target.matches(":focus-visible")) return;
    viewport.scrollTo(0, 0);
    const card = event.target.closest(".card");
    if (card) goTo(card.id.slice("node-".length));
  });

  // One screen up close

  const detail = $("detail");
  let shown = null;

  function openDetail(id, before = false) {
    shown = id;
    const node = byId.get(id);
    const step = data.path.indexOf(id);
    const shot = shots[id]?.[language];
    const route = (edge, target) =>
      element(
        "button",
        { class: `route ${edge.kind}`, type: "button", onclick: () => openDetail(target) },
        element("small", {}, edge.when[language]),
        byId.get(target).title[language],
      );
    const list = (title, items) => (items.length ? [element("h3", {}, title), ...items] : []);
    const picture = element(
      "div",
      { class: "picture" },
      shot
        ? image(id, { before, alt: node.title[language] })
        : element("p", {}, node.shot ? words().missing : node.note[language]),
      changed[id]?.includes(language)
        ? element(
            "div",
            { class: "versions" },
            ...[false, true].map((old) =>
              element(
                "button",
                {
                  type: "button",
                  "aria-pressed": String(old === before),
                  onclick: () => openDetail(id, old),
                },
                old ? words().before : words().now,
              ),
            ),
          )
        : null,
    );
    const about = element(
      "div",
      { class: "about" },
      element(
        "header",
        {},
        element("span", {}, step >= 0 ? `${step + 1} / ${data.path.length}` : ""),
        element(
          "span",
          {},
          ...(step > 0
            ? [element("button", { type: "button", onclick: () => walk(-1) }, words().back)]
            : []),
          ...(step >= 0 && step < data.path.length - 1
            ? [element("button", { type: "button", onclick: () => walk(1) }, words().next)]
            : []),
          element(
            "button",
            { type: "button", "aria-label": words().close, onclick: () => detail.close() },
            "✕",
          ),
        ),
      ),
      element("h2", { id: "detail-title" }, node.title[language]),
      element("p", {}, node.note[language]),
      node.shot === "mockup" ? element("p", {}, words().mockup) : null,
      ...list(
        words().improve,
        findings.flatMap((finding, index) =>
          finding.nodes.includes(id)
            ? [element("p", {}, `${index + 1}. ${finding.title[language]}`)]
            : [],
        ),
      ),
      ...list(
        words().to,
        flow.edges.filter((edge) => edge.from === id).map((edge) => route(edge, edge.to)),
      ),
      ...list(
        words().from,
        flow.edges.filter((edge) => edge.to === id).map((edge) => route(edge, edge.from)),
      ),
      ...list(
        words().code,
        (node.code ?? []).map((file) => element("code", {}, file)),
      ),
    );
    detail.replaceChildren(element("div", { class: "detail" }, picture, about));
    if (!detail.open) detail.showModal();
    detail.focus();
    remember(id);
  }

  function walk(offset) {
    const next = data.path[data.path.indexOf(shown) + offset];
    if (next) openDetail(next);
  }
  function remember(id) {
    // A sandboxed page may not have an address to change.
    try {
      history.replaceState(null, "", id ? `#${id}` : location.pathname);
    } catch {
      return;
    }
  }
  detail.tabIndex = -1;
  detail.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") walk(1);
    if (event.key === "ArrowLeft") walk(-1);
  });
  detail.addEventListener("click", (event) => {
    if (event.target === detail) detail.close();
  });
  detail.addEventListener("close", () => {
    goTo(shown);
    remember(null);
  });

  // Controls

  $("zoom-in").onclick = () => zoomAt(innerWidth / 2, innerHeight / 2, 1.3);
  $("zoom-out").onclick = () => zoomAt(innerWidth / 2, innerHeight / 2, 1 / 1.3);
  $("zoom-fit").onclick = showAll;
  $("language").onclick = () => {
    language = language === "zh" ? "en" : "zh";
    draw();
  };
  $("show-findings").onclick = () => toggleFindings($("findings").hidden);
  $("show-changes").onclick = () => {
    onlyChanged = !onlyChanged;
    $("show-changes").setAttribute("aria-pressed", String(onlyChanged));
    drawNodes();
    if (onlyChanged) showAll();
  };
  window.addEventListener("resize", paint);

  draw();
  showLane(0, false);
  const linked = decodeURIComponent(location.hash.slice(1));
  if (byId.has(linked)) openDetail(linked);
})();
