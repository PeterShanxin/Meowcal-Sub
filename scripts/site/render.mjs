// Renders product pages and guides as static HTML in each language,
// plus the sitemap. Pure functions over the copy in content.*.mjs and one script,
// so the pages can be checked without building images or touching the network.
//
// Every page is complete without JavaScript; the one script adds the holiday
// decoration in assets/holiday/. Internal links are relative, so the
// output works under any base path; only canonical, hreflang, Open Graph, and
// sitemap URLs are absolute.

import { readFileSync } from "node:fs";
import en from "./content.en.mjs";
import zhCN from "./content.zh-CN.mjs";
import guidesEn from "./guides.en.mjs";
import guidesZhCN from "./guides.zh-CN.mjs";
import { artMarkup, renderArt } from "./art.mjs";
import { renderWarningSketch } from "./sketch.mjs";
import { MIRROR_BASE_URL } from "../mirror-location.mjs";

// Stands in the page itself, so the holiday theme is there when the page opens.
const HOLIDAY_SCRIPT = readFileSync(
  new URL("../../site/assets/holiday/early.js", import.meta.url),
  "utf8",
);

// The canonical home, served from Cloudflare so it loads in mainland China.
// The GitHub Pages copy carries the same pages and points search engines here.
export const SITE_URL = "https://meowcal.shanxin.dev/";
export const CONTENT = { en: { ...en, ...guidesEn }, "zh-CN": { ...zhCN, ...guidesZhCN } };
const IMAGE_WIDTHS = [800, 1600];

const DARK = "(prefers-color-scheme: dark)";
// Where styles.css turns the film to run down the page.
const PHONE = "(max-width: 44rem)";

const SUB1_REPO = "https://github.com/PeterShanxin/Meowcal-Sub";
const SUB2_REPO = "https://github.com/PeterShanxin/Meowcal-Sub-2";
const SUB1_STORE_URL = "https://apps.microsoft.com/detail/9NNK2X23VLWT";
const SUB2_STORE_URL = "https://apps.microsoft.com/detail/9NH782JNLWJP";
// The Sub 2 release that the Sub 2 copy and screenshot describe.
const SUB2_VERSION = "0.5.0";

const LOCALE_PATHS = { en: "", "zh-CN": "zh-CN/" };
export const PAGE_PATHS = {
  sub1: "",
  sub2: "sub-2/",
  hardcoded: "guides/translate-hardcoded-subtitles/",
  compare: "compare/meowcal-sub-vs-sub-2/",
};
const DEFAULT_LOCALE = "en";

// A source per language where the screenshot shows localized UI, one otherwise.
// The Store screenshots are 2560 x 1440 scenes. The page shows the part that a
// section is about: the controls of the selector, and the Subtitle style window.
export const IMAGES = {
  coast: { width: 1672, height: 941, sources: { en: "docs/assets/store/coast.webp" } },
  "sub1-overlay": storeScreenshot("01-overlay"),
  "sub1-selection": {
    ...appPicture("selection", { width: 1110, height: 678 }),
    phone: "sub1-selection-phone",
  },
  "sub1-selection-phone": appPicture("selection-phone", { width: 512, height: 464, widths: [512] }),
  "sub1-style": appPicture("style", { width: 1360, height: 1120 }),
  "sub2-studio": {
    width: 2880,
    height: 1920,
    sources: {
      en: "site/assets/sub2-studio.png",
      "zh-CN": "site/assets/sub2-studio.zh-CN.png",
    },
  },
};

const PRODUCTS = {
  sub1: {
    name: "Meowcal Sub",
    mark: "assets/mark.svg",
    screenshot: "sub1-overlay",
    socialImage: { file: "assets/social-preview.png", width: 1280, height: 640 },
    repository: SUB1_REPO,
    operatingSystem: "Windows 10 22H2, Windows 11",
    interfaceLanguages: ["en", "zh-CN"],
    alternateNames: ["MeowcalSub", "妙影"],
  },
  sub2: {
    name: "Meowcal Sub 2",
    mark: "assets/sub2-icon.svg",
    screenshot: "sub2-studio",
    socialImage: { file: "assets/sub2-social-preview.png", width: 1280, height: 640 },
    repository: SUB2_REPO,
    operatingSystem: "Windows",
    interfaceLanguages: ["en", "zh-CN"],
    alternateNames: ["妙影2"],
  },
};

function storeScreenshot(name) {
  return {
    width: 2560,
    height: 1440,
    sources: {
      en: `docs/assets/store/en-${name}.png`,
      "zh-CN": `docs/assets/store/zh-CN-${name}.png`,
    },
  };
}

/** A picture of the app by capture-app.mjs, in the light and in the dark of its theme. */
function appPicture(name, size) {
  const sources = (scheme) => ({
    en: `site/assets/app/${name}.en.${scheme}.webp`,
    "zh-CN": `site/assets/app/${name}.zh-CN.${scheme}.webp`,
  });
  return { ...size, sources: sources("light"), dark: sources("dark") };
}

export function pagePath(product, locale) {
  return LOCALE_PATHS[locale] + PAGE_PATHS[product];
}

export const imageWidths = (id) => IMAGES[id].widths ?? IMAGE_WIDTHS;

export function imageFile(id, locale, width, scheme = "light") {
  const variant = IMAGES[id].sources[locale] ? locale : DEFAULT_LOCALE;
  return `assets/${id}.${variant}${scheme === "dark" ? "-dark" : ""}-${width}.webp`;
}

/**
 * The published Sub 1 release, read from the README download table.
 *
 * The README is already the reviewed record of the latest published installers,
 * so the site follows it instead of keeping a second version to update.
 */
export function readSub1Release(readme) {
  const found = {};
  for (const architecture of ["x64", "arm64"]) {
    const pattern = new RegExp(
      `${SUB1_REPO.replaceAll(".", "\\.")}/releases/download/v(\\d+\\.\\d+\\.\\d+)/Meowcal\\.Sub_\\1_${architecture}-setup\\.exe`,
    );
    const match = pattern.exec(readme);
    if (!match) {
      throw new Error(`README.md has no ${architecture} installer link for the product site.`);
    }
    found[architecture] = { url: match[0], version: match[1] };
  }
  if (found.x64.version !== found.arm64.version) {
    throw new Error("README.md links x64 and ARM64 installers from different releases.");
  }
  const { version } = found.x64;
  // The same installers on the mainland-friendly mirror, which copies every
  // published release; see .github/workflows/mirror-release.yml.
  const mirror = (architecture) =>
    `${MIRROR_BASE_URL}/v${version}/Meowcal.Sub_${version}_${architecture}-setup.exe`;
  return {
    version,
    x64: found.x64.url,
    arm64: found.arm64.url,
    notes: `${SUB1_REPO}/releases/tag/v${version}`,
    mirror: { x64: mirror("x64"), arm64: mirror("arm64") },
  };
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (placeholder, key) => values[key] ?? placeholder);
}

/** Parts that stay together where the line has room for them. `end` belongs to the last. */
function clauses(text, border, end = "") {
  const parts = text.split(border);
  parts.push(parts.pop() + end);
  return parts.length > 1
    ? parts.map((part) => `<span class="clause">${part}</span>`).join("")
    : parts[0];
}

function pageContext(pageId, locale, release) {
  const product = pageId === "sub2" ? "sub2" : "sub1";
  const path = pagePath(pageId, locale);
  const root = "../".repeat(path.split("/").length - 1);
  const values =
    product === "sub1"
      ? { version: release.version, notes: release.notes, store: SUB1_STORE_URL }
      : { version: SUB2_VERSION };

  const context = {
    product,
    pageId,
    locale,
    root,
    url: SITE_URL + path,
    asset: (file) => root + file,
    // "./" keeps a link to the directory itself valid when root is empty.
    page: (target, targetLocale = locale) => root + pagePath(target, targetLocale) || "./",
    href: (target) => {
      if (target === "@issues") return `${PRODUCTS[product].repository}/issues/new/choose`;
      if (!target.startsWith("@")) return target;
      const [page, anchor] = target.slice(1).split("#");
      return context.page(page) + (anchor ? `#${anchor}` : "");
    },
    text: (text) => escapeHtml(fill(text, values)),
    rich: (text) =>
      escapeHtml(fill(text, values))
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(
          /\[([^\]]+)\]\(([^)\s]+)\)/g,
          (_, label, target) => `<a href="${context.href(target)}">${label}</a>`,
        ),
    // Chinese turns the line after its punctuation, not inside a word.
    heading: (text) => clauses(context.text(text), /(?<=[，：])/),
    sentences: (text, end) => clauses(context.text(text), /(?<=。)(?!$)/, end),
    fill: (text) => fill(text, values),
  };
  return context;
}

function image(context, id, alt, { sizes, eager = false }) {
  const { width, height, dark, phone } = IMAGES[id];
  const largest = imageWidths(id).at(-1);
  const files = (picture, scheme) =>
    imageWidths(picture)
      .map(
        (candidate) =>
          `${context.asset(imageFile(picture, context.locale, candidate, scheme))} ${candidate}w`,
      )
      .join(", ");
  const source = (media, picture, scheme) =>
    `<source media="${media}" srcset="${files(picture, scheme)}" sizes="${sizes}">`;
  const loading = eager ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"';
  const picture =
    `<img src="${context.asset(imageFile(id, context.locale, largest))}" srcset="${files(id, "light")}" ` +
    `sizes="${sizes}" width="${largest}" height="${Math.round((largest * height) / width)}" ` +
    `alt="${context.text(alt)}" ${loading}>`;
  // The browser takes the first source that fits.
  const sources = [
    phone && source(`${PHONE} and ${DARK}`, phone, "dark"),
    phone && source(PHONE, phone, "light"),
    dark && source(DARK, id, "dark"),
  ].filter(Boolean);
  return sources.length ? `<picture>${sources.join("")}${picture}</picture>` : picture;
}

const art = (context, id, className) => artMarkup(id, context.asset, className);

/** Reading that waits behind a short label: points, paragraphs, a note, and columns. */
function renderFold(fold, context) {
  if (!fold) return "";
  const points = (fold.points ?? [])
    .map(
      ({ title, body }) => `<li><h3>${context.text(title)}</h3><p>${context.rich(body)}</p></li>`,
    )
    .join("");
  const paragraphs = (fold.paragraphs ?? []).map((text) => `<p>${context.rich(text)}</p>`).join("");
  return (
    `<details class="more"${fold.open ? " open" : ""}><summary>${context.text(fold.label)}</summary><div class="fold">` +
    (points && `<ul class="points">${points}</ul>`) +
    paragraphs +
    (fold.note ? `<p class="note">${context.rich(fold.note)}</p>` : "") +
    (fold.columns ? renderColumns(fold.columns, context) : "") +
    `</div></details>`
  );
}

function renderColumns(columns, context) {
  // A detailed item folds its fine print behind a short summary.
  const listItem = (item) =>
    typeof item === "string"
      ? `<li>${context.rich(item)}</li>`
      : `<li><details><summary>${context.rich(item.summary)}</summary>` +
        item.details.map((detail) => `<p>${context.rich(detail)}</p>`).join("") +
        `</details></li>`;
  return columns
    .map(
      ({ title, items }) =>
        `<h3>${context.text(title)}</h3><ul class="list">${items.map(listItem).join("")}</ul>`,
    )
    .join("");
}

/** Lines that take turns, drawn from attributes, so only the first one is text. */
function renderPassing(lines, first, context) {
  const turns = lines
    .map((line, index) => `<i style="--turn:${index}" data-line="${context.text(line)}"></i>`)
    .join("");
  return `<span class="passing"><span class="first">${context.text(first)}</span>${turns}</span>`;
}

/** A screenshot in a pencil frame, with the cat looking over its edge. */
function renderWindow(context, { image: id, alt }, frame, options) {
  return (
    `<div class="window">${art(context, "peek", "peek")}` +
    `<div class="shot">${image(context, id, alt, options)}${art(context, frame, "edge")}</div></div>`
  );
}

function renderBirds({ heard, told, alt }, context) {
  return (
    `<div class="birds" role="img" aria-label="${context.text(alt)}">${art(context, "birds")}` +
    `<b class="heard">${renderPassing(heard, heard[0], context)}</b>` +
    `<b class="told">${context.text(told)}</b></div>`
  );
}

const SECTION_RENDERERS = {
  // The steps as the frames of a film: across the page, or down it on a phone.
  film: (section, context) => {
    const strip = (cut) =>
      art(context, `film-${cut}`, "strip") + art(context, `film-down-${cut}`, "strip down");
    const items = section.items
      .map((item, index) => {
        const picture = item.image
          ? `<div class="crop">${image(context, item.image, item.alt, { sizes: "(min-width: 44rem) 23rem, 10rem" })}</div>`
          : art(context, item.art);
        return (
          `<li>${strip(index + 1)}<div class="picture">${picture}</div>` +
          `<div class="step"><h3>${context.text(item.title)}</h3><p>${context.rich(item.body)}</p></div></li>`
        );
      })
      .join("\n");
    const blank = (cut) => `<li class="blank" aria-hidden="true">${strip(cut)}</li>`;
    return (
      `<h2 class="wrap">${context.heading(section.heading)}</h2>\n<div class="reel"><i class="rim"></i>` +
      `<ol class="steps">\n${blank(3)}\n${items}\n${blank(1)}\n</ol></div>\n` +
      (section.fold ? `<div class="wrap">${renderFold(section.fold, context)}</div>` : "")
    );
  },

  // One idea: a picture and a few words.
  feature: (section, context) => {
    let picture;
    if (section.birds) picture = renderBirds(section.birds, context);
    else if (section.image) {
      const sizes = "(min-width: 60rem) 36rem, 30rem";
      picture = renderWindow(context, section, "frame-style", { sizes });
    } else picture = art(context, section.art, section.art);
    return (
      `${picture}\n<div class="say"><h2>${context.heading(section.heading)}</h2>` +
      `<p>${context.rich(section.body)}</p>${renderFold(section.fold, context)}</div>`
    );
  },

  download: (_, context) => {
    const copy = CONTENT[context.locale];
    const { buttons, details } = renderActions(copy[context.pageId], context);
    return (
      `<div class="wrap beam">${art(context, "projector", "projector")}<div class="lit">${art(context, "cone", "cone")}` +
      `<div class="offers"><h2>${context.text(copy.downloadLabel)}</h2>\n${buttons}</div></div></div>\n` +
      `<div class="wrap details">${details}</div>`
    );
  },

  needs: (section, context) => {
    const specs = section.specs
      .map(
        ({ term, detail }) =>
          `<div><dt>${context.text(term)}</dt><dd>${context.text(detail)}</dd></div>`,
      )
      .join("");
    return (
      `${art(context, section.art, section.art)}\n<div class="say"><h2>${context.heading(section.heading)}</h2>` +
      `<dl class="specs">${specs}</dl>${renderFold(section.fold, context)}</div>`
    );
  },

  // Guides compare row by row.
  pairs: (section, context) => {
    const rows = section.items
      .map(
        (item) =>
          `<tr><th scope="row">${context.text(item.term)}</th><td>${context.rich(item.detail)}</td></tr>`,
      )
      .join("\n");
    return (
      `<h2>${context.heading(section.heading)}</h2>\n<table class="pairs">\n` +
      `<thead><tr><th scope="col">${context.text(section.termLabel)}</th>` +
      `<th scope="col">${context.text(section.detailLabel)}</th></tr></thead>\n` +
      `<tbody>\n${rows}\n</tbody>\n</table>`
    );
  },

  faq: (section, context) => {
    // The id is on the answer, not on the details element: a browser opens a
    // folded element for a link to something inside it.
    const answer = (item) =>
      item.sketch
        ? `<div id="${item.id}"><p>${context.rich(item.a)}</p>\n${renderWarningSketch(item.sketch, context.text)}\n<p>${context.rich(item.more)}</p></div>`
        : `<p>${context.rich(item.a)}</p>`;
    const items = section.items
      .map(
        (item, index) =>
          `<details${index === 0 ? " open" : ""}><summary><h3>${context.text(item.q)}</h3></summary>${answer(item)}</details>`,
      )
      .join("\n");
    return (
      `<div class="aside"><h2>${context.heading(section.heading)}</h2>${art(context, section.art)}</div>\n` +
      `<div class="faq">\n${items}\n</div>`
    );
  },

  links: (section, context) => {
    const items = section.items
      .map(
        (item) =>
          `<li>${art(context, item.art)}<h3><a href="${context.href(item.href)}">${context.text(item.name)}</a></h3>` +
          `<p>${context.rich(item.body)}</p></li>`,
      )
      .join("\n");
    return `<h2>${context.heading(section.heading)}</h2>\n<ul class="doors">\n${items}\n</ul>`;
  },
};

// These run from edge to edge; the others keep to the column.
const WIDE_SECTIONS = new Set(["film", "download"]);

function renderSection(section, context) {
  const width = WIDE_SECTIONS.has(section.type) ? "" : "wrap ";
  return `<section id="${section.id}" class="${width}section section-${section.type}">\n${SECTION_RENDERERS[section.type](section, context)}\n</section>`;
}

function renderActions(page, context) {
  const targets = {
    x64: { href: downloadUrl("x64"), primary: true },
    arm64: { href: downloadUrl("arm64"), primary: true },
    store: {
      href: context.product === "sub2" ? SUB2_STORE_URL : SUB1_STORE_URL,
      primary: context.product === "sub2",
    },
    latest: { href: `${SUB2_REPO}/releases/latest` },
  };
  // The copy's own order puts the warning after the installers that cause it.
  const buttons = Object.keys(page.actions)
    .filter((key) => key === "warning" || targets[key])
    .map((key) => {
      if (key === "warning") return `<p class="warning">${context.rich(page.actions.warning)}</p>`;
      const { prefix, label, suffix, hint, note } = page.actions[key];
      const prefixMarkup = prefix ? `<span class="hint">${context.text(prefix)}</span> ` : "";
      const suffixMarkup = suffix ? ` <span class="hint">${context.text(suffix)}</span>` : "";
      const hintMarkup = hint ? `<span class="hint">${context.text(hint)}</span>` : "";
      const variant = targets[key].primary ? " primary" : "";
      const noteId = `${key}-note`;
      const described = note ? ` aria-describedby="${noteId}"` : "";
      const button = `<a class="button${variant}" href="${targets[key].href}"${described}><span>${prefixMarkup}${context.text(label)}${suffixMarkup}</span>${hintMarkup}</a>`;
      return note ? renderNote(button, note, noteId, context) : button;
    })
    .join("\n");
  const links = page.actions.links
    .map((link) => `<li><a href="${context.fill(link.href)}">${context.text(link.label)}</a></li>`)
    .join("");
  return {
    buttons: `<div class="actions">\n${buttons}\n</div>`,
    details: `<p>${context.text(page.actions.meta)}</p>\n<ul class="links">${links}</ul>`,
  };
}

// A side note kept off the button face: a tooltip on hover or keyboard focus,
// and a small info button that opens the same text as a popover on touch screens.
function renderNote(button, note, id, context) {
  return (
    `<span class="noted">${button}` +
    `<button class="note-toggle" type="button" popovertarget="${id}" aria-label="${context.text(note.label)}">i</button>` +
    `<span class="note" id="${id}" role="tooltip" popover>${context.text(note.text)}</span></span>`
  );
}

/**
 * The headline of a product. One with passing words reads as its `rest` and
 * `fixed` parts. The stylesheet draws each word from its attribute, so the
 * words are not part of the page's text.
 */
function renderTagline(tagline, context) {
  if (typeof tagline === "string")
    return `<span class="tagline">${context.heading(tagline)}</span>`;
  const words = tagline.words
    .map((word, index) => `<i style="--turn:${index}" data-word="${context.text(word)}"></i>`)
    .join("");
  return (
    `<span class="tagline"><span class="turning"><span class="rest">${context.text(tagline.rest)}</span>` +
    `<span class="words" aria-hidden="true">${words}</span></span><span class="fixed">${context.text(tagline.fixed)}</span></span>`
  );
}

/** The line under the headline. Its end can come in turns, drawn like the headline's words. */
function renderPromise(promise, context) {
  if (typeof promise === "string") return context.sentences(promise);
  const turns = [...promise.words, ...promise.words]
    .map((word, index) => `<i style="--turn:${index}" data-word="${context.text(word)}"></i>`)
    .join("");
  const end =
    `<span class="perks"><span class="rest">${context.text(promise.end)}</span>` +
    `<span class="words" aria-hidden="true">${turns}</span></span>`;
  return context.sentences(promise.text, end);
}

const icon = (drawn) => `<svg viewBox="0 0 24 24"><path d="${drawn}"/></svg>`;

/** What the app's translation island shows beside the two languages. */
const ICONS = {
  open: icon("m7 10 5 5 5-5"),
  swap: icon("M4 8h16m-5-5 5 5-5 5M19 17H7m3-3-3 3 3 3"),
  exit: icon("m16 17 5-5-5-5M21 12H9M9 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4"),
};

// The film scene of the app at work, set in type over the picture, so the subtitle can
// take turns in several languages and stays sharp at every size.
function renderScene(scene, context) {
  const line = (lines) => renderPassing(lines, lines.at(-1), context);
  const sizes = "(min-width: 72rem) 50rem, (min-width: 60rem) 70vw, 124vw";
  return (
    `<div class="cinema"><div class="screen" role="img" aria-label="${context.text(scene.alt)}"><div class="film">` +
    `${image(context, "coast", "", { sizes, eager: true })}` +
    `<div class="pill">${line(scene.from)}${ICONS.open}${ICONS.swap}<span>${context.text(scene.to)}</span>${ICONS.open}` +
    `<i></i>${ICONS.exit}</div>` +
    `<div class="heard">${line(scene.lines)}</div><div class="told">${context.text(scene.line)}</div></div>` +
    `${art(context, "frame-screen", "edge")}</div>${art(context, "audience", "audience")}</div>`
  );
}

function structuredData(page, context, release) {
  const product = PRODUCTS[context.product];
  if (!PRODUCTS[context.pageId]) {
    return JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: page.name,
      description: page.description,
      url: context.url,
      inLanguage: context.locale,
    }).replaceAll("<", "\\u003c");
  }
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: product.name,
    ...(product.alternateNames.length > 0 && { alternateName: product.alternateNames }),
    description: page.description,
    url: context.url,
    image: SITE_URL + product.socialImage.file,
    screenshot:
      SITE_URL +
      imageFile(product.screenshot, context.locale, imageWidths(product.screenshot).at(-1)),
    applicationCategory: "MultimediaApplication",
    operatingSystem: product.operatingSystem,
    softwareVersion: context.product === "sub1" ? release.version : SUB2_VERSION,
    downloadUrl: `${product.repository}/releases/latest`,
    inLanguage: product.interfaceLanguages,
    isAccessibleForFree: true,
    license: "https://www.gnu.org/licenses/agpl-3.0.html",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    author: { "@type": "Person", name: "Shanxin Li", url: "https://github.com/PeterShanxin" },
    sameAs: context.product === "sub1" ? [SUB1_REPO, SUB1_STORE_URL] : [SUB2_REPO, SUB2_STORE_URL],
  };
  // "<" cannot end the script element early once it is escaped.
  return JSON.stringify(data, null, 2).replaceAll("<", "\\u003c");
}

function renderHead(page, context, release) {
  const product = PRODUCTS[context.product];
  const copy = CONTENT[context.locale];
  const alternates = Object.keys(CONTENT)
    .map(
      (locale) =>
        `<link rel="alternate" hreflang="${locale}" href="${SITE_URL + pagePath(context.pageId, locale)}">`,
    )
    .join("\n");
  const otherLocales = Object.keys(CONTENT)
    .filter((locale) => locale !== context.locale)
    .map((locale) => `<meta property="og:locale:alternate" content="${CONTENT[locale].ogLocale}">`)
    .join("\n");

  return `<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${context.text(page.title)}</title>
<meta name="description" content="${context.text(page.description)}">
<link rel="canonical" href="${context.url}">
${alternates}
<link rel="alternate" hreflang="x-default" href="${SITE_URL + pagePath(context.pageId, DEFAULT_LOCALE)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Meowcal Sub">
<meta property="og:title" content="${context.text(page.title)}">
<meta property="og:description" content="${context.text(page.description)}">
<meta property="og:url" content="${context.url}">
<meta property="og:image" content="${SITE_URL + product.socialImage.file}">
<meta property="og:image:width" content="${product.socialImage.width}">
<meta property="og:image:height" content="${product.socialImage.height}">
<meta property="og:locale" content="${copy.ogLocale}">
${otherLocales}
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#fcf9f3" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#131827" media="(prefers-color-scheme: dark)">
<link rel="icon" href="${context.asset("assets/favicon.svg")}" type="image/svg+xml">
<script data-at="${context.asset("assets/holiday/")}">
${HOLIDAY_SCRIPT}</script>
<link rel="stylesheet" href="${context.asset("styles.css")}">
<script type="application/ld+json">
${structuredData(page, context, release)}
</script>
</head>`;
}

function renderHeader(context) {
  const copy = CONTENT[context.locale];
  const current = (product) => (product === context.pageId ? ' aria-current="page"' : "");
  const [otherLocale] = Object.keys(CONTENT).filter((locale) => locale !== context.locale);
  const other = CONTENT[otherLocale];

  return `<header class="site-header">
<div class="wrap">
<a class="brand" href="${context.page("sub1")}"${current("sub1")}><img src="${context.asset(PRODUCTS.sub1.mark)}" width="28" height="28" alt="">${context.text(copy.sub1.navName)}</a>
<nav aria-label="${context.text(copy.navLabel)}">
<a href="${context.page("sub2")}"${current("sub2")}>${context.text(copy.sub2.navName)}</a>
<a class="source" href="${PRODUCTS[context.product].repository}">${context.text(copy.source)}</a>
<a class="language" href="${context.page(context.pageId, otherLocale)}" lang="${other.lang}" hreflang="${other.lang}" aria-label="${context.text(copy.languageLabel)}: ${other.languageName}"><span class="full">${other.languageName}</span><span class="short" aria-hidden="true">${other.languageShort}</span></a>
</nav>
</div>
</header>`;
}

function renderFooter(context) {
  const { footer } = CONTENT[context.locale];
  const links = footer.links
    .map((link) => `<li><a href="${context.href(link.href)}">${context.text(link.label)}</a></li>`)
    .join("");
  return `<footer class="site-footer">
<div class="wrap">
<ul class="links">${links}</ul>
</div>
</footer>`;
}

export function renderPage(product, locale, release) {
  const copy = CONTENT[locale];
  const page = copy[product];
  const context = pageContext(product, locale, release);

  if (!PRODUCTS[product]) return renderGuide(page, copy, context, release);

  return `<!doctype html>
<html lang="${copy.lang}" data-product="${product}">
${renderHead(page, context, release)}
<body>
<a class="skip" href="#main">${context.text(copy.skipLink)}</a>
${renderHeader(context)}
<main id="main">
<section class="hero">
<div class="wrap hero-layout">
<div class="hero-copy">
<h1><span class="name">${context.text(page.name)}</span>${renderTagline(page.tagline, context)}</h1>
<p class="promise">${renderPromise(page.promise, context)}</p>
<div class="hero-actions">
<a class="button primary" href="#download">${context.text(copy.downloadLabel)}</a>
<a class="button" href="#how-it-works">${context.text(copy.howLabel)}</a>
</div>
</div>
${page.scene ? renderScene(page.scene, context) : renderWindow(context, page.figure, "frame-studio", { sizes: "(min-width: 72rem) 41rem, (min-width: 60rem) 56vw, 92vw", eager: true })}
</div>
<div class="wrap ground">${art(context, "ground")}</div>
</section>
${page.sections.map((section) => renderSection(section, context)).join("\n")}
</main>
${renderFooter(context)}
</body>
</html>
`;
}

function renderGuide(page, copy, context, release) {
  const contents = page.sections
    .map((section) => `<li><a href="#${section.id}">${context.text(section.heading)}</a></li>`)
    .join("\n");
  return `<!doctype html>
<html lang="${copy.lang}" data-product="${context.product}">
${renderHead(page, context, release)}
<body>
<a class="skip" href="#main">${context.text(copy.skipLink)}</a>
${renderHeader(context)}
<main id="main" class="guide">
<header class="hero">
<div class="wrap guide-header">
<div>
<h1>${context.heading(page.name)}</h1>
<p class="lead">${context.rich(page.lead)}</p>
<nav aria-label="${context.text(copy.contentsLabel)}"><ul class="links">${contents}</ul></nav>
</div>
${art(context, page.art)}
</div>
<div class="wrap ground">${art(context, "ground")}</div>
</header>
${page.sections.map((section) => renderSection(section, context)).join("\n")}
</main>
${renderFooter(context)}
</body>
</html>
`;
}

export function renderSitemap() {
  const entries = Object.keys(PAGE_PATHS).flatMap((product) =>
    Object.keys(CONTENT).map((locale) => {
      const alternates = Object.keys(CONTENT)
        .map(
          (alternate) =>
            `    <xhtml:link rel="alternate" hreflang="${alternate}" href="${SITE_URL + pagePath(product, alternate)}"/>`,
        )
        .join("\n");
      return `  <url>\n    <loc>${SITE_URL + pagePath(product, locale)}</loc>\n${alternates}\n  </url>`;
    }),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.join("\n")}
</urlset>
`;
}

/**
 * Where an installer button points. The Cloudflare Worker in scripts/site/worker.js
 * answers these addresses with a redirect to the source that suits the
 * visitor, so the GitHub Pages copy links to them too.
 */
export function downloadUrl(architecture) {
  return `${SITE_URL}download/${architecture}`;
}

/** The installers the Worker redirects to, read from `downloads.json`. */
export function renderDownloadTargets(release) {
  const github = { x64: release.x64, arm64: release.arm64 };
  return `${JSON.stringify({ version: release.version, github, mirror: release.mirror }, null, 2)}\n`;
}

/** Every text file of the site, as `{ path, contents }` relative to its root. */
export function renderSite(release) {
  const pages = Object.keys(PAGE_PATHS).flatMap((product) =>
    Object.keys(CONTENT).map((locale) => ({
      path: `${pagePath(product, locale)}index.html`,
      contents: renderPage(product, locale, release),
    })),
  );
  return [
    ...pages,
    { path: "sitemap.xml", contents: renderSitemap() },
    { path: "downloads.json", contents: renderDownloadTargets(release) },
    ...renderArt(),
  ];
}
