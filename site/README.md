# Product site

The site at <https://meowcal.shanxin.dev/> introduces Meowcal Sub
and Meowcal Sub 2 in English and Simplified Chinese:

| Page                        | English                                  | 简体中文                                       |
| --------------------------- | ---------------------------------------- | ---------------------------------------------- |
| Meowcal Sub                 | `/`                                      | `/zh-CN/`                                      |
| Meowcal Sub 2               | `/sub-2/`                                | `/zh-CN/sub-2/`                                |
| Translate visible subtitles | `/guides/translate-hardcoded-subtitles/` | `/zh-CN/guides/translate-hardcoded-subtitles/` |
| Choose an app               | `/compare/meowcal-sub-vs-sub-2/`         | `/zh-CN/compare/meowcal-sub-vs-sub-2/`         |

It is static HTML that is complete without JavaScript. The only script adds the
[holiday themes](#holiday-themes). Each page carries its own title,
description, canonical URL, and language alternates. Product pages use
`SoftwareApplication` structured data; guides use `WebPage`. `sitemap.xml`
lists all eight pages.

## Where things live

- [`scripts/site/content.en.mjs`](../scripts/site/content.en.mjs) and
  [`content.zh-CN.mjs`](../scripts/site/content.zh-CN.mjs) own the copy. Keep the
  two files equivalent in meaning; a unit test compares their structure.
- [`scripts/site/guides.en.mjs`](../scripts/site/guides.en.mjs) and
  [`guides.zh-CN.mjs`](../scripts/site/guides.zh-CN.mjs) own the scenario and
  comparison guides. Write for each language: “hardcoded / burned-in subtitles”
  in English, “视频自带字幕 / 画面中的字幕” in Chinese. Link guides from product
  pages and keep setup instructions aligned with the published user guides.
- [`scripts/site/render.mjs`](../scripts/site/render.mjs) owns the markup, the
  URLs, and the structured data.
- [`styles.css`](styles.css) owns the presentation.
- CSS motion adds a single settling light effect to the hero, scroll-linked
  text and image entrances, and a brief highlight on buttons. Reduced-motion
  preferences disable these effects and smooth scrolling. Browsers without
  view-timeline support show the content normally; no script is required.
- The Sub 1 headline reads `rest` + `fixed` (“多语言翻译神器”). With motion on,
  its first line shows each of the six `words` once, for about 12 seconds in
  all, and rests on `rest` again. The words come from attributes, so search
  engines and screen readers get only the plain headline. Keep six words in each
  language: the stylesheet counts them. Every word must name something whose
  subtitles are already on the screen.
- The cinematic hero uses `assets/cinema-light.webp`, an original generated
  decorative background. Product screenshots remain separate, unaltered images.
  The shared layout puts the product preview before the installer choices and
  works without client-side scripts or motion. Wide screens put the hero copy
  beside the preview; phones keep the centred stack. A product page can list
  `facts`, short figures shown in a strip under the hero; each must be stated
  in full further down the page.
- On product pages, setup steps and features are cards: each step shows its
  screenshot, which becomes a thumbnail beside the text on phones. Guides keep
  the reading list and the comparison table. Requirements keep their heading
  and summary in a column that stays in view on wide screens, beside two
  bordered panels. A section of panels that has `highlights` shows those
  cards first and folds the panels under `foldLabel`, as Sub 1 privacy does. A
  panel item can fold its fine print into a `<details>` element: give it
  `{ summary, details: [...] }` instead of a string. Each FAQ answer folds
  under its question, with the first one open. On the Sub 1 page that is the
  answer about the Windows warning, which the line at the installer buttons
  links to. [`sketch.mjs`](../scripts/site/sketch.mjs) draws its picture of
  Windows' two steps in HTML and labels it as a sketch. Related products use
  open text columns. The mobile header keeps one row when the links fit.
  On narrower screens the product and language links move below the brand.
  The source link moves to the footer and the language switch shortens.
  The footer contains repository and support links. Sub 1 downloads link to
  the separately downloaded translation model terms.
- Sub 1 screenshots are the Store screenshots in
  [`docs/assets/store/`](../docs/assets/store/). The build converts them, so
  regenerating those screenshots updates the site.
- [`assets/`](assets/) holds what comes from the Sub 2 repository: its icon, its
  social preview, and `sub2-studio.png`.

## Holiday themes

[`assets/holiday/`](assets/holiday/) dresses the pages for Christmas (12 to 26
December), New Year (27 December to 3 January) and Lunar New Year (a week before
it to the Lantern Festival). [`holiday.js`](assets/holiday/holiday.js) decides
from the visitor's own date, so the themes come and go every year without a
deployment; its table of Lunar New Year dates runs to 2100. Outside the weeks
around those days a visitor downloads that one small file and nothing changes on
the page.

The build copies [`early.js`](assets/holiday/early.js) into the head of every
page. When a theme can be on, it fetches the theme together with the styles and
holds the first picture for it for at most 0.4 seconds, so the snow is there when
the page opens. On a slow connection the page comes first and the theme fades in.

- Add `?holiday=2026-12-24` to any page to see it as on that day, or a time such
  as `?holiday=2026-12-31T23:59:50` to watch the year change.
- [`site.js`](assets/holiday/site.js) says where the scene stands and what snow
  settles on here. The scene appears only where it covers no text or control, so
  a new layout needs a look at its `perches`.
- The other files are shared with the maintainer's other sites. Keep them the
  same in each: change them once and copy them.
- The theme takes no clicks, stands still for reduced motion, and removes itself
  if any part of it fails.
- After two minutes without anybody, the snow stops, the kitten falls asleep, and
  the theme draws nothing more. Any movement, touch, scroll or key wakes it, and
  so does the turn of the year. Add `&nap=10` to wait only 10 seconds.
  [`idle.js`](assets/holiday/idle.js) tells when nobody is there.

## Build and preview

```powershell
node scripts/site/build.mjs
python -m http.server 4173 --bind 127.0.0.1 --directory .local/site
```

The build fails when a page references a file or route that the site does not
contain. `npm run test:frontend` checks page metadata, language pairs, links,
and anchors. The Pages workflow also runs Chromium at 390px and 1440px with
JavaScript disabled, checks layout, images, and language switching, then the
holiday themes on simulated dates, and uploads `site-browser-screenshots`. Run that check locally with:

```powershell
node scripts/site/build.mjs --out _site
npm exec -- playwright install chromium
node scripts/site/check-browser.mjs
```

The build replaces only `.local/site` (the default) or `_site` (with
`--out _site`). Other output paths and symbolic links or junctions are refused.

## Keeping it current

Site copy follows the same rule as the user documents: it describes the latest
published release.

- **Sub 1 release.** The version and installer links come from the download
  table in [`README.md`](../README.md). The release pull request already updates
  that table, and merging it redeploys the site. Update the copy when the release
  changes what the page says.
- **Sub 2 release.** Update `SUB2_VERSION` in `render.mjs` and the Sub 2 copy.
  When the studio looks different, replace `assets/sub2-studio.png` and
  `assets/sub2-studio.zh-CN.png`: in a
  checkout of the released tag, run that repository's
  `docs/audit-20260926/ui/demo_server.py`, prepare the sample session, and
  capture the page at 1440 × 960 with a device scale factor of 2. The demo
  server uses invented titles and no provider account.

## Publishing

[`pages.yml`](../.github/workflows/pages.yml) builds the site for pull requests
that touch it and publishes on a push to `main`, to two places:

- GitHub Pages at `https://petershanxin.github.io/Meowcal-Sub/`. Pages must use
  **GitHub Actions** as its source in the repository settings.
- The Cloudflare Worker `meowcal-site` ([`wrangler.jsonc`](wrangler.jsonc)),
  served at `https://meowcal.shanxin.dev/`, the canonical address, which
  mainland China can reach. That job runs only once the repository variable
  `SITE_CLOUDFLARE_ACCOUNT_ID` and the secret `SITE_CLOUDFLARE_API_TOKEN` (a
  token with Workers Scripts: Edit and Workers Routes: Edit for the
  `shanxin.dev` zone) exist.

The x64 and ARM64 buttons on both copies link to
`https://meowcal.shanxin.dev/download/x64` and `/download/arm64`.
[`scripts/site/worker.js`](../scripts/site/worker.js) answers those two paths, and only those, with a
redirect: visitors that Cloudflare places in mainland China, or cannot place,
go to the mirror at `https://dl.shanxin.dev/`; everyone else goes to the GitHub
release. The build writes both installer addresses for the release to
`downloads.json`, which is where the Worker reads them.

[`google4bfbcf53cdd665f4.html`](google4bfbcf53cdd665f4.html) verifies the site
in Google Search Console for the property
`https://petershanxin.github.io/Meowcal-Sub/`. Keep it while that address is
served. The canonical address needs its own property, verified by a DNS record
for `shanxin.dev`. Keep it: removing the file ends
the verification. Search Console is also where the sitemap is submitted and
where query, impression, and click data for the site is read.

On GitHub Pages a project site cannot serve `robots.txt`: crawlers read that
file only at the host root, which belongs to a different repository. The site
therefore relies on the default of being crawlable. The Cloudflare host could
serve one; the site does not add it yet.

## Search measurement

Submit `https://meowcal.shanxin.dev/sitemap.xml` in Search Console
and Bing Webmaster Tools after publication. Inspect each new canonical URL;
record the selected canonical, last crawl, indexing status, and inspection date.
Review search impressions and clicks by page, language, and branded versus
non-branded query over the following 4–8 weeks. The site has no visit or download
click tracker; release download counts do not measure website conversion.

Public HTTP baseline, 2026-11-15: the four product pages and sitemap returned
200; each page's canonical matched its URL, with no `noindex` in HTML or
`X-Robots-Tag` header. The host-root `robots.txt` returned 404. Search Console
and Bing indexing, queries, and impressions were not available for this check.
A successful public request does not establish an index entry or crawler access
from every network.

For AI search, record a small fixed set of non-brand questions in English and
Chinese, the engine/date, whether search was enabled, official-page citations,
and any incorrect product claims. Use [Google's search guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
and [OpenAI's crawler controls](https://developers.openai.com/api/docs/bots)
when reviewing access; search and training crawler settings are independent.
