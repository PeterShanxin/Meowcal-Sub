import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  CONTENT,
  PAGE_PATHS,
  SITE_URL,
  downloadUrl,
  pagePath,
  readSub1Release,
  renderPage,
  renderSite,
  renderSitemap,
} from "../../scripts/site/render.mjs";
import { holidayOn, lunarNewYear } from "../../site/assets/holiday/holiday.js";
import { idle } from "../../site/assets/holiday/idle.js";
import { renderArt } from "../../scripts/site/art.mjs";
import worker, { downloadTarget } from "../../scripts/site/worker.js";

const DOWNLOAD = "https://github.com/PeterShanxin/Meowcal-Sub/releases/download";
const readme = (x64 = "1.2.3", arm64 = x64) =>
  `[x64](${DOWNLOAD}/v${x64}/Meowcal.Sub_${x64}_x64-setup.exe)\n` +
  `[ARM64](${DOWNLOAD}/v${arm64}/Meowcal.Sub_${arm64}_arm64-setup.exe)\n`;

const release = readSub1Release(readme());
const HOLIDAY_SCRIPT = readFileSync(
  new URL("../../site/assets/holiday/early.js", import.meta.url),
  "utf8",
);
const PRODUCTS = ["sub1", "sub2"];
const PAGE_IDS = Object.keys(PAGE_PATHS);
const LOCALES = Object.keys(CONTENT);
const pages = PAGE_IDS.flatMap((product) =>
  LOCALES.map((locale) => ({ product, locale, html: renderPage(product, locale, release) })),
);

it("refuses to clean a directory outside the designated build outputs", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "meowcal-site-output-test-"));
  const sentinel = path.join(directory, "keep.txt");
  writeFileSync(sentinel, "unrelated file");
  try {
    const build = fileURLToPath(new URL("../../scripts/site/build.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [build, "--out", directory], {
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("designated build output");
    expect(readFileSync(sentinel, "utf8")).toBe("unrelated file");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("the holiday themes", () => {
  const on = (text) => holidayOn(new Date(text));

  it("start and end at the visitor's own midnight, every year", () => {
    for (let year = 2026; year <= 2100; year += 1) {
      expect(on(`${year}-12-11T23:59:59`)).toBe(null);
      expect(on(`${year}-12-12T00:00:00`)).toBe("christmas");
      expect(on(`${year}-12-26T23:59:59`)).toBe("christmas");
      expect(on(`${year}-12-27T00:00:00`)).toBe("newyear");
      expect(on(`${year + 1}-01-03T23:59:59`)).toBe("newyear");
      expect(on(`${year + 1}-01-04T00:00:00`)).toBe(null);
    }
  });

  it.each([
    ["2027-02-06", "2027-01-30", "2027-02-20"],
    ["2028-01-26", "2028-01-19", "2028-02-09"],
    ["2029-02-13", "2029-02-06", "2029-02-27"],
    ["2030-02-03", "2030-01-27", "2030-02-17"],
    ["2034-02-19", "2034-02-12", "2034-03-05"],
  ])("follow Lunar New Year on %s", (first, start, end) => {
    expect(lunarNewYear(Number(first.slice(0, 4)))).toEqual(new Date(`${first}T00:00:00`));
    expect(on(`${start}T00:00:00`)).toBe("lunar");
    expect(on(new Date(new Date(`${start}T00:00:00`) - 1))).toBe(null);
    expect(on(`${end}T23:59:59`)).toBe("lunar");
    expect(on(new Date(new Date(`${end}T23:59:59`).getTime() + 1000))).toBe(null);
  });

  it("doze off after two minutes without anybody and wake at the first sign", () => {
    vi.useFakeTimers();
    const page = new EventTarget();
    vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
    vi.stubGlobal("document", page);
    const seen = [];
    const abort = new AbortController();
    const sign = (type, screenX = 0) =>
      page.dispatchEvent(Object.assign(new Event(type), { screenX, screenY: 0 }));
    try {
      idle({
        after: 120_000,
        doze: () => seen.push("doze"),
        stir: () => seen.push("stir"),
        signal: abort.signal,
      });
      vi.advanceTimersByTime(100_000);
      sign("pointermove", 5);
      vi.advanceTimersByTime(100_000);
      expect(seen).toEqual([]);
      sign("pointermove", 5); // The page moved under a pointer that lies still.
      vi.advanceTimersByTime(20_000);
      expect(seen).toEqual(["doze"]);
      for (const type of ["keydown", "scroll", "wheel", "touchstart", "pointerdown"]) {
        seen.length = 0;
        sign(type);
        vi.advanceTimersByTime(119_999);
        expect(seen, type).toEqual(["stir"]);
        vi.advanceTimersByTime(1);
        expect(seen, type).toEqual(["stir", "doze"]);
      }
      abort.abort();
      sign("keydown");
      expect(seen.at(-1)).toBe("doze");
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

function attributes(html, pattern) {
  return [...html.matchAll(pattern)].map((match) => match[1]);
}

describe("the published Sub 1 release", () => {
  it("comes from the README download links", () => {
    expect(release).toEqual({
      version: "1.2.3",
      x64: `${DOWNLOAD}/v1.2.3/Meowcal.Sub_1.2.3_x64-setup.exe`,
      arm64: `${DOWNLOAD}/v1.2.3/Meowcal.Sub_1.2.3_arm64-setup.exe`,
      notes: "https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/v1.2.3",
      mirror: {
        x64: "https://dl.shanxin.dev/meowcal-sub/v1.2.3/Meowcal.Sub_1.2.3_x64-setup.exe",
        arm64: "https://dl.shanxin.dev/meowcal-sub/v1.2.3/Meowcal.Sub_1.2.3_arm64-setup.exe",
      },
    });
  });

  it("is refused when an installer link is missing", () => {
    expect(() => readSub1Release(readme().split("\n")[0])).toThrow(/no arm64 installer link/);
  });

  it("is refused when the two installers come from different releases", () => {
    expect(() => readSub1Release(readme("1.2.3", "1.2.2"))).toThrow(/different releases/);
  });
});

describe.each(pages)("the $product page in $locale", ({ product, locale, html }) => {
  const url = SITE_URL + pagePath(product, locale);

  it("sends support requests to this product's issue tracker", () => {
    const repository = product === "sub2" ? "Meowcal-Sub-2" : "Meowcal-Sub";
    expect(html).toContain(
      `href="https://github.com/PeterShanxin/${repository}/issues/new/choose"`,
    );
  });

  it("declares its language, one heading, and its own canonical URL", () => {
    expect(html).toContain(`<html lang="${locale}"`);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(attributes(html, /<link rel="canonical" href="([^"]+)">/g)).toEqual([url]);
    expect(html).toContain(`<meta property="og:url" content="${url}">`);
  });

  it("names every language version, itself included, and an x-default", () => {
    const alternates = attributes(html, /<link rel="alternate" hreflang="[^"]+" href="([^"]+)">/g);
    expect(alternates).toEqual([
      ...LOCALES.map((alternate) => SITE_URL + pagePath(product, alternate)),
      SITE_URL + pagePath(product, "en"),
    ]);
  });

  it("describes the same product in its structured data as on the page", () => {
    const [json] = attributes(
      html,
      /<script type="application\/ld\+json">\n([\s\S]+?)\n<\/script>/g,
    );
    const data = JSON.parse(json);
    const page = CONTENT[locale][product];

    if (!PRODUCTS.includes(product)) {
      expect(data["@type"]).toBe("WebPage");
      expect(data.inLanguage).toBe(locale);
      expect(data.name).toBe(page.name);
      expect(data.description).toBe(page.description);
      expect(data.url).toBe(url);
      expect(data).not.toHaveProperty("offers");
      return;
    }
    expect(data["@type"]).toBe("SoftwareApplication");
    expect(html).toMatch(new RegExp(`<h1>(<span class="name">)?${data.name}`));
    expect(data.description).toBe(page.description);
    expect(data.url).toBe(url);
    expect(data.offers.price).toBe("0");
    // Ratings and reviews are never invented for a rich result.
    expect(data).not.toHaveProperty("aggregateRating");
    expect(data).not.toHaveProperty("review");
    expect(data.alternateName ?? []).toEqual(
      product === "sub1" ? ["MeowcalSub", "妙影"] : ["妙影2"],
    );
  });

  it("is complete without JavaScript, apart from the holiday decoration", () => {
    const [before, after, ...more] = html.split(HOLIDAY_SCRIPT);
    expect(more).toEqual([]);
    expect(before).toMatch(/<script data-at="(\.\.\/)*assets\/holiday\/">\n$/);
    expect(attributes(before + after, /<script\b([^>]*)>/gi)).toEqual([
      expect.stringMatching(/^ data-at=/),
      ' type="application/ld+json"',
    ]);
    expect(html).not.toMatch(/\son[a-z]+="/i);
  });

  it("offers working in-page download and setup navigation", () => {
    const anchors = attributes(html, /href="#([^"]+)"/g);
    if (PRODUCTS.includes(product)) {
      expect(anchors).toEqual(expect.arrayContaining(["download", "how-it-works"]));
      expect(html).toContain('fetchpriority="high"');
    } else {
      expect(anchors).toContain("next");
      expect(html).toContain(
        `href="${"../".repeat(pagePath(product, locale).split("/").length - 1)}${pagePath(product, locale === "en" ? "zh-CN" : "en")}" lang=`,
      );
    }
    for (const anchor of anchors) {
      expect(html).toContain(`id="${anchor}"`);
    }
  });

  it("keeps the footer to repository and support navigation", () => {
    const footer = html.match(/<footer\b[\s\S]*?<\/footer>/)[0];
    expect(footer).not.toContain("<p");
    expect(footer.match(/<a /g)).toHaveLength(4);
    expect(footer).toContain("TRADEMARKS.md");
    expect(footer).toContain("issues/new/choose");
  });

  it("links only to pages and files the site contains", () => {
    const directory = pagePath(product, locale);
    const siteFiles = new Set(renderSite(release).map((file) => file.path));
    const local = attributes(html, /href="([^"]+)"/g).filter(
      (href) => !/^(?:https?:|#)/.test(href) && !/(?:^|\/)(?:assets\/|styles\.css$)/.test(href),
    );

    expect(local.length).toBeGreaterThan(0);
    for (const href of local) {
      const targetUrl = new URL(href, `https://site.test/${directory}`);
      const target = targetUrl.pathname.slice(1) + "index.html";
      expect(siteFiles, `${href} from ${directory || "/"}`).toContain(target);
      if (targetUrl.hash) {
        const targetHtml = renderSite(release).find((file) => file.path === target).contents;
        expect(targetHtml).toContain(`id="${targetUrl.hash.slice(1)}"`);
      }
    }
  });

  it("leaves no placeholder unfilled", () => {
    expect(html.replace(HOLIDAY_SCRIPT, "")).not.toMatch(/\{\w+\}|\*\*|\]\(/);
  });
});

describe("product download channels", () => {
  const sub1Store = "https://apps.microsoft.com/detail/9NNK2X23VLWT";
  const sub2Store = "https://apps.microsoft.com/detail/9NH782JNLWJP";
  const sub2GitHub = "https://github.com/PeterShanxin/Meowcal-Sub-2/releases/latest";

  for (const locale of LOCALES) {
    it("links each product to its own Store listing in " + locale, () => {
      const sub1 = renderPage("sub1", locale, release);
      const sub2 = renderPage("sub2", locale, release);
      expect(sub1).toContain('href="' + sub1Store + '"');
      expect(sub1).not.toContain(sub2Store);
      expect(sub2).toContain('class="button primary" href="' + sub2Store + '"');
      expect(sub2).not.toContain(sub1Store);
      expect(sub2).toContain('class="button" href="' + sub2GitHub + '"');
      const [json] = attributes(
        sub2,
        /<script type="application\/ld\+json">\n([\s\S]+?)\n<\/script>/g,
      );
      expect(JSON.parse(json).sameAs).toContain(sub2Store);
    });

    it("keeps the Sub 1 Store note off the button face in " + locale, () => {
      const sub1 = renderPage("sub1", locale, release);
      expect(sub1).toContain('href="' + sub1Store + '" aria-describedby="store-note"');
      expect(sub1).toMatch(
        /<button class="note-toggle" type="button" popovertarget="store-note" aria-label="[^"]+">/,
      );
      expect(sub1).toMatch(
        /<span class="note" id="store-note" role="tooltip" popover>[^<]+<\/span>/,
      );
    });
  }
});

describe("the drawings", () => {
  const art = renderArt();
  const files = new Map(art.map(({ path: file, contents }) => [file, contents]));

  it("are the files and layers that the pages show", () => {
    const shown = new Set();
    for (const { html } of pages) {
      for (const [, file, layer] of html.matchAll(
        /<use[^>]* href="(?:\.\.\/)*([^"#]+)#([^"]+)"/g,
      )) {
        expect(files.get(file), file).toContain(`id="${layer}"`);
        shown.add(file);
      }
    }
    expect([...files.keys()].filter((file) => !shown.has(file))).toEqual([]);
  });

  it("take every colour from the page", () => {
    const styles = readFileSync(new URL("../../site/styles.css", import.meta.url), "utf8");
    for (const contents of files.values()) {
      expect(contents).not.toMatch(/<(?:script|style)|#[0-9a-f]{3,8}\b/i);
      for (const [, colour] of contents.matchAll(/var\((--art-[a-z]+)\)/g)) {
        expect(styles).toContain(`${colour}:`);
      }
    }
  });
});

describe("release-specific content", () => {
  it("offers the Sub 1 installers through the download routes", () => {
    for (const locale of LOCALES) {
      const html = renderPage("sub1", locale, release);
      const buttons = attributes(html, /<a class="button primary" href="([^"]+)"/g);
      expect(buttons).toEqual(["#download", downloadUrl("x64"), downloadUrl("arm64")]);
      expect(downloadUrl("x64")).toBe(`${SITE_URL}download/x64`);
      expect(html).not.toContain(release.x64);
      expect(html).not.toContain(release.mirror.x64);
      expect(html).toContain(`href="${release.notes}"`);
      expect(html).toContain("1.2.3");
    }
  });

  it("publishes both sources of each installer for the download routes", () => {
    const targets = renderSite(release).find((file) => file.path === "downloads.json");
    expect(JSON.parse(targets.contents)).toEqual({
      version: "1.2.3",
      github: { x64: release.x64, arm64: release.arm64 },
      mirror: release.mirror,
    });
  });

  it("labels the Store as an alternative to the Sub 1 installers", () => {
    for (const [locale, prefix, suffixMarkup] of [
      ["en", "Or get it from", ""],
      ["zh-CN", "或从", ' <span class="hint">下载</span>'],
    ]) {
      const html = renderPage("sub1", locale, release);
      expect(html).toContain(
        `<span><span class="hint">${prefix}</span> Microsoft Store${suffixMarkup}</span>`,
      );
      expect(renderPage("sub2", locale, release)).not.toContain(
        `<span class="hint">${prefix}</span>`,
      );
    }
  });

  it("explains the Windows warning at the installers and in an open answer", () => {
    for (const locale of LOCALES) {
      const html = renderPage("sub1", locale, release);
      const { warning } = CONTENT[locale].sub1.actions;
      expect(warning).toMatch(/\*\*.+\*\*.+\*\*.+\*\*/);
      const line = html.indexOf('<p class="warning">');
      expect(line).toBeGreaterThan(html.indexOf(downloadUrl("arm64")));
      expect(line).toBeLessThan(html.indexOf('class="noted"'));
      expect(html).toMatch(/<p class="warning">.*<a href="#windows-warning">/);
      expect(html).toMatch(/<details open><summary>.*<\/summary><div id="windows-warning">/);
      expect(html).toContain("Meowcal.Sub_1.2.3_x64-setup.exe");
      expect(renderPage("sub2", locale, release)).not.toContain("windows-warning");
    }
  });

  it("reads as one plain headline while the drawn words change", () => {
    const styles = readFileSync(new URL("../../site/styles.css", import.meta.url), "utf8");
    const counted = Number(/--first-turn\) \+ (\d+) \* var\(--turn-time\)/.exec(styles)[1]);
    for (const locale of LOCALES) {
      const { name, tagline } = CONTENT[locale].sub1;
      const heading = /<h1>.*<\/h1>/.exec(renderPage("sub1", locale, release))[0];
      expect(heading.split(/<[^>]*>/).join("")).toBe(name + tagline.rest + tagline.fixed);
      expect(heading).toContain('<span class="words" aria-hidden="true">');
      expect(attributes(heading, /data-word="([^"]+)"/g)).toEqual(tagline.words);
      expect(tagline.words).toHaveLength(counted);
    }
  });

  it("ends the line under the headline with all its drawn words", () => {
    for (const locale of LOCALES) {
      const { text, words, end } = CONTENT[locale].sub1.promise;
      const line = /<p class="promise">.*<\/p>/.exec(renderPage("sub1", locale, release))[0];
      expect(line.split(/<[^>]*>/).join("")).toBe(text + end);
      expect(attributes(line, /data-word="([^"]+)"/g)).toEqual([...words, ...words]);
    }
  });

  it("does not put the Sub 1 release on the Sub 2 page", () => {
    expect(renderPage("sub2", "en", release)).not.toContain("1.2.3");
  });
});

describe("the two languages", () => {
  // Shape only: the same sections, lists, and links. Meaning is a review task.
  function shape(value) {
    if (Array.isArray(value)) return value.map(shape);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]));
    }
    return typeof value;
  }

  it("carry the same structure", () => {
    expect(shape(CONTENT["zh-CN"])).toEqual(shape(CONTENT.en));
  });

  it("use the same section order and anchors", () => {
    for (const product of PAGE_IDS) {
      const outline = (locale) =>
        CONTENT[locale][product].sections.map(({ type, id }) => `${type}#${id}`);
      expect(outline("zh-CN")).toEqual(outline("en"));
    }
  });
});

describe("the sitemap", () => {
  it("lists every page once, each with all language versions", () => {
    const sitemap = renderSitemap();
    const expected = PAGE_IDS.flatMap((product) =>
      LOCALES.map((locale) => SITE_URL + pagePath(product, locale)),
    );

    expect(attributes(sitemap, /<loc>([^<]+)<\/loc>/g)).toEqual(expected);
    expect(attributes(sitemap, /<xhtml:link[^>]+href="([^"]+)"\/>/g)).toHaveLength(
      expected.length * LOCALES.length,
    );
    expect(sitemap).not.toContain("<lastmod>");
  });
});

it("makes every guide reachable from a product page in the same language", () => {
  for (const locale of LOCALES) {
    const html = renderPage("sub1", locale, release);
    for (const guide of ["hardcoded", "compare"]) {
      const root = locale === "en" ? "" : "../";
      expect(html).toContain(`href="${root + pagePath(guide, locale)}"`);
    }
  }
});

describe("the download route Worker", () => {
  const targets = {
    github: { x64: release.x64, arm64: release.arm64 },
    mirror: release.mirror,
  };
  const assets = {
    requests: [],
    async fetch(request) {
      const url = new URL(request.url ?? request);
      this.requests.push(url.pathname);
      return url.pathname === "/downloads.json"
        ? Response.json(targets)
        : new Response("asset", { status: url.pathname.startsWith("/download/") ? 404 : 200 });
    },
  };
  const visit = (path, country) => {
    assets.requests = [];
    const request = new Request(SITE_URL.slice(0, -1) + path);
    if (country !== undefined) Object.defineProperty(request, "cf", { value: { country } });
    return worker.fetch(request, { ASSETS: assets });
  };

  it("sends visitors in mainland China, and visitors it cannot place, to the mirror", () => {
    for (const country of ["CN", "XX", "T1", undefined]) {
      expect(downloadTarget(targets, "x64", country)).toBe(release.mirror.x64);
      expect(downloadTarget(targets, "arm64", country)).toBe(release.mirror.arm64);
    }
  });

  it("sends visitors elsewhere to the GitHub release", () => {
    for (const country of ["SG", "US", "HK", "TW", "DE"]) {
      expect(downloadTarget(targets, "x64", country)).toBe(release.x64);
      expect(downloadTarget(targets, "arm64", country)).toBe(release.arm64);
    }
  });

  it("redirects a download route without letting the answer be cached", async () => {
    const response = await visit("/download/arm64", "CN");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(release.mirror.arm64);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(assets.requests).toEqual(["/downloads.json"]);
    expect((await visit("/download/x64", "SG")).headers.get("Location")).toBe(release.x64);
  });

  it("leaves every other path to the static files", async () => {
    for (const path of ["/", "/zh-CN/", "/download/", "/download/x86", "/download/x64/extra"]) {
      const response = await visit(path, "CN");
      expect(response.headers.get("Location")).toBeNull();
      expect(assets.requests).toEqual([path]);
    }
  });
});
