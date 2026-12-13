// Renders product pages and guides as static HTML in each language,
// plus the sitemap. Pure functions over the copy in content.*.mjs, so the pages
// can be checked without building images or touching the network.
//
// Every page is complete without JavaScript. Internal links are relative, so the
// output works under any base path; only canonical, hreflang, Open Graph, and
// sitemap URLs are absolute.

import en from "./content.en.mjs";
import zhCN from "./content.zh-CN.mjs";
import guidesEn from "./guides.en.mjs";
import guidesZhCN from "./guides.zh-CN.mjs";
import { MIRROR_BASE_URL } from "../mirror-location.mjs";

// The canonical home, served from Cloudflare so it loads in mainland China.
// The GitHub Pages copy carries the same pages and points search engines here.
export const SITE_URL = "https://meowcal.shanxin.dev/";
export const CONTENT = { en: { ...en, ...guidesEn }, "zh-CN": { ...zhCN, ...guidesZhCN } };
export const IMAGE_WIDTHS = [800, 1600];

const SUB1_REPO = "https://github.com/PeterShanxin/Meowcal-Sub";
const SUB2_REPO = "https://github.com/PeterShanxin/Meowcal-Sub-2";
const SUB1_STORE_URL = "https://apps.microsoft.com/detail/9NNK2X23VLWT";
const SUB2_STORE_URL = "https://apps.microsoft.com/detail/9NH782JNLWJP";
// The Sub 2 release that the Sub 2 copy and screenshot describe.
const SUB2_VERSION = "0.4.0";

const LOCALE_PATHS = { en: "", "zh-CN": "zh-CN/" };
export const PAGE_PATHS = {
  sub1: "",
  sub2: "sub-2/",
  hardcoded: "guides/translate-hardcoded-subtitles/",
  compare: "compare/meowcal-sub-vs-sub-2/",
};
const DEFAULT_LOCALE = "en";

// A source per language where the screenshot shows localized UI, one otherwise.
// The Store screenshots are 2560 x 1440 scenes. The step images crop them to
// 3:2: the app window for Home and Subtitle style, the scene centre for the selector.
const APP_WINDOW = { left: 500, top: 200, width: 1560, height: 1040 };
export const IMAGES = {
  "sub1-overlay": storeScreenshot("01-overlay"),
  "sub1-home": storeScreenshot("02-home", APP_WINDOW),
  "sub1-selection": storeScreenshot("03-selection", {
    left: 200,
    top: 0,
    width: 2160,
    height: 1440,
  }),
  "sub1-style": storeScreenshot("04-style", APP_WINDOW),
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
    socialImage: { file: "assets/social-preview.png", width: 1280, height: 640 },
    repository: SUB1_REPO,
    operatingSystem: "Windows 11",
    interfaceLanguages: ["en", "zh-CN"],
    alternateNames: ["MeowcalSub", "妙影"],
  },
  sub2: {
    name: "Meowcal Sub 2",
    mark: "assets/sub2-icon.svg",
    socialImage: { file: "assets/sub2-social-preview.png", width: 1280, height: 640 },
    repository: SUB2_REPO,
    operatingSystem: "Windows",
    interfaceLanguages: ["en", "zh-CN"],
    alternateNames: ["妙影2"],
  },
};

function storeScreenshot(name, crop) {
  return {
    width: crop?.width ?? 2560,
    height: crop?.height ?? 1440,
    crop,
    sources: {
      en: `docs/assets/store/en-${name}.png`,
      "zh-CN": `docs/assets/store/zh-CN-${name}.png`,
    },
  };
}

export function pagePath(product, locale) {
  return LOCALE_PATHS[locale] + PAGE_PATHS[product];
}

export function imageFile(id, locale, width) {
  const variant = IMAGES[id].sources[locale] ? locale : DEFAULT_LOCALE;
  return `assets/${id}.${variant}-${width}.webp`;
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

function pageContext(pageId, locale, release) {
  const product = pageId === "sub2" ? "sub2" : "sub1";
  const path = pagePath(pageId, locale);
  const root = "../".repeat(path.split("/").length - 1);
  const values =
    product === "sub1"
      ? { version: release.version, notes: release.notes }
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
    fill: (text) => fill(text, values),
  };
  return context;
}

function image(context, id, alt, { sizes, eager = false }) {
  const { width, height } = IMAGES[id];
  const largest = IMAGE_WIDTHS.at(-1);
  const srcset = IMAGE_WIDTHS.map(
    (candidate) => `${context.asset(imageFile(id, context.locale, candidate))} ${candidate}w`,
  ).join(", ");
  const loading = eager ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"';
  return (
    `<img src="${context.asset(imageFile(id, context.locale, largest))}" srcset="${srcset}" ` +
    `sizes="${sizes}" width="${largest}" height="${Math.round((largest * height) / width)}" ` +
    `alt="${context.text(alt)}" ${loading}>`
  );
}

const SECTION_RENDERERS = {
  callout: (section, context) =>
    `<aside class="callout"><p><strong>${context.text(section.title)}</strong> ${context.rich(section.body)}</p></aside>`,

  steps: (section, context) => {
    const items = section.items
      .map((item) => {
        const picture = item.image
          ? image(context, item.image, item.alt, {
              sizes: "(min-width: 72rem) 34rem, (min-width: 40rem) 50vw, 100vw",
            })
          : "";
        return `<li><div class="step-copy"><h3>${context.text(item.title)}</h3><p>${context.rich(item.body)}</p></div>${picture}</li>`;
      })
      .join("\n");
    return `<h2>${context.text(section.heading)}</h2>\n<ol class="steps">\n${items}\n</ol>`;
  },

  pairs: (section, context) => {
    const rows = section.items
      .map(
        (item) =>
          `<tr><th scope="row">${context.text(item.term)}</th><td>${context.rich(item.detail)}</td></tr>`,
      )
      .join("\n");
    return (
      `<h2>${context.text(section.heading)}</h2>\n<table class="pairs">\n` +
      `<thead><tr><th scope="col">${context.text(section.termLabel)}</th>` +
      `<th scope="col">${context.text(section.detailLabel)}</th></tr></thead>\n` +
      `<tbody>\n${rows}\n</tbody>\n</table>`
    );
  },

  columns: (section, context) => {
    const columns = section.columns
      .map((column) => {
        const items = column.items.map((item) => `<li>${context.rich(item)}</li>`).join("");
        return `<div class="panel"><h3>${context.text(column.title)}</h3><ul>${items}</ul></div>`;
      })
      .join("\n");
    return (
      `<h2>${context.text(section.heading)}</h2>\n<div class="columns">\n${columns}\n</div>\n` +
      `<p class="note">${context.rich(section.body)}</p>`
    );
  },

  faq: (section, context) => {
    const items = section.items
      .map((item) => `<div><h3>${context.text(item.q)}</h3><p>${context.rich(item.a)}</p></div>`)
      .join("\n");
    return `<h2>${context.text(section.heading)}</h2>\n<div class="faq">\n${items}\n</div>`;
  },

  products: (section, context) => {
    const items = section.items
      .map((item) => {
        const name = item.href
          ? `<a href="${context.href(item.href)}">${context.text(item.name)}</a>`
          : `${context.text(item.name)} <span class="badge">${context.text(item.current)}</span>`;
        return `<li><h3>${name}</h3><p>${context.rich(item.body)}</p></li>`;
      })
      .join("\n");
    return (
      `<h2>${context.text(section.heading)}</h2>\n<p class="intro">${context.rich(section.intro)}</p>\n` +
      `<ul class="products">\n${items}\n</ul>`
    );
  },
};

function renderSection(section, context) {
  const id = section.id ? ` id="${section.id}"` : "";
  return `<section${id} class="wrap section section-${section.type}">\n${SECTION_RENDERERS[section.type](section, context)}\n</section>`;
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
  const buttons = Object.keys(targets)
    .filter((key) => page.actions[key])
    .map((key) => {
      const { label, hint } = page.actions[key];
      const hintMarkup = hint ? `<span class="hint">${context.text(hint)}</span>` : "";
      const variant = targets[key].primary ? " primary" : "";
      return `<a class="button${variant}" href="${targets[key].href}"><span>${context.text(label)}</span>${hintMarkup}</a>`;
    })
    .join("\n");
  const links = page.actions.links
    .map((link) => `<li><a href="${context.fill(link.href)}">${context.text(link.label)}</a></li>`)
    .join("");
  return (
    `<div class="actions">\n${buttons}\n</div>\n` +
    `<p class="meta">${context.text(page.actions.meta)}</p>\n<ul class="links">${links}</ul>`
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
    screenshot: SITE_URL + imageFile(page.figure.image, context.locale, IMAGE_WIDTHS.at(-1)),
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
<meta name="theme-color" content="#0b0c11">
<link rel="icon" href="${context.asset("assets/favicon.svg")}" type="image/svg+xml">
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
<a href="${PRODUCTS[context.product].repository}">${context.text(copy.source)}</a>
<a class="language" href="${context.page(context.pageId, otherLocale)}" lang="${other.lang}" hreflang="${other.lang}" aria-label="${context.text(copy.languageLabel)}: ${other.languageName}">${other.languageName}</a>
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
<div class="wrap hero-copy">
<h1>${context.text(page.name)}<span class="tagline">${context.text(page.tagline)}</span></h1>
<p class="promise">${context.text(page.promise)}</p>
<div class="hero-actions">
<a class="button primary" href="#download">${context.text(copy.downloadLabel)}</a>
<a class="button" href="#how-it-works">${context.text(copy.howLabel)}</a>
</div>
</div>
<figure class="wrap showcase">
${image(context, page.figure.image, page.figure.alt, { sizes: "(min-width: 72rem) 70rem, 100vw", eager: true })}
<figcaption>${context.text(page.figure.caption)}</figcaption>
</figure>
</section>
<section class="wrap section download" id="download">
<div><h2>${context.text(copy.downloadLabel)}</h2>
<p class="lead">${context.rich(page.lead)}</p></div>
<div>${renderActions(page, context)}</div>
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
<header class="wrap guide-header">
<p><a href="${context.page("sub1")}">${context.text(copy.sub1.navName)}</a></p>
<h1>${context.text(page.name)}</h1>
<p class="lead">${context.rich(page.lead)}</p>
<nav aria-label="${context.text(copy.contentsLabel)}"><ul class="links">${contents}</ul></nav>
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
  ];
}
