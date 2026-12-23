# Browser extension prototype

A Chrome and Edge extension that translates the subtitles a web video already
has, on the device. It works without the desktop app. It is a prototype for
[#579](https://github.com/PeterShanxin/Meowcal-Sub/issues/579): no store has it,
and no release includes it.

It does not read text in the picture and does not listen to sound. Subtitle text
stays in the browser. Encrypted videos are refused.

![Translating a subtitled video, changing the look, and seeking](docs/demo.gif)

## Try it

```bash
npm ci --ignore-scripts --prefix extension
npm run build --prefix extension
```

1. Open `chrome://extensions` or `edge://extensions` and turn on
   **Developer mode**.
2. Choose **Load unpacked** and select the `extension` folder.
3. Open a page with a video, then choose the toolbar button or press
   **Alt+Shift+M**.

After you reload the extension, reload the video page too.

## How it works

| Part                                      | Job                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| `content/captions.js`                     | Finds the largest playing video and its readable subtitles                                 |
| `content/session.js`                      | Tracks the current line, drops late answers, and waits for captions when the video changes |
| `content/overlay.js`                      | Draws the plate in the browser's top layer, over full screen                               |
| `popup/`                                  | Languages, look, and translation method                                                    |
| `offscreen/`, `engine/translator-pool.js` | One translator per language pair, shared by all tabs and freed after a minute without use  |
| `engine/local-*.js`                       | The downloaded AI model: pinned files, SHA-256 check, cache, and WASM worker               |

Two translation methods have the same interface:

- **Built into the browser**: the
  [Translator API](https://developer.chrome.com/docs/ai/translator-api), in
  desktop Chrome from version 138 and
  [Edge from version 148](https://learn.microsoft.com/microsoft-edge/web-platform/release-notes/148).
  The browser downloads its language packs.
- **Downloaded AI model**: Mozilla's Firefox Translations models on the
  [Bergamot](https://github.com/browsermt/bergamot-translator) engine. Chinese,
  Japanese, and Korean translate to each other through English.

## Where subtitles come from

| Site                 | Method                                                                           | Documented interface |
| -------------------- | -------------------------------------------------------------------------------- | -------------------- |
| Standard HTML5 video | `video.textTracks`, with the next four lines translated early                    | Yes                  |
| YouTube              | Text that the player draws, by class name. Turn on subtitles in the player first | No                   |
| Bilibili             | Text that the player draws, by class name. The class names are unconfirmed       | No                   |

No site's private network interface is used. YouTube and Bilibili can change
their class names at any time, and the extension then finds no subtitles there.

## Looks

![The bar, bilingual, and outline looks](docs/looks.jpg)

![The popup before, during, and without subtitles](docs/popup.jpg)

## Permissions

| Permission                         | Why                                                                 |
| ---------------------------------- | ------------------------------------------------------------------- |
| `activeTab`                        | Read the current page, only after you open the extension on it      |
| `scripting`                        | Put the subtitle reader and the plate into that page                |
| `offscreen`                        | Run translation outside the page, so pages do not load a model each |
| `storage`                          | Remember the target language, look, and method                      |
| `storage.googleapis.com`, optional | Download the AI model. The browser asks when you choose that method |

The browser closes the popup when it asks for the optional permission. Open the
extension again after you allow it.

The optional permission exists because Mozilla's storage does not send CORS
headers. A mirror that does would remove it.

## Limits

- `activeTab` covers the page's own address. A player embedded from another
  address stays unreadable.
- Videos inside a shadow root are not found.
- A player that reads an HTML5 track and draws the text itself keeps showing the
  original under the translation.
- A video in a picture-in-picture window has no translation.
- `docs/AGENT_GUIDE.md` names Tencent HY-MT as the only supported translation
  engine. Shipping either method here needs an ADR first.

## Tests

```bash
npm test --prefix extension
npx playwright test --config extension/playwright.config.mjs
```

The browser tests load the extension in Chromium with these stand-ins:

- the Translator API is [a stub](tests/browser/translator-stub.js), because a
  test browser cannot download language packs;
- YouTube is a local page of the same structure;
- host access replaces `activeTab` and the permission prompt, and the popup opens
  in a tab, because a test cannot click the toolbar.

Set `MEOWCAL_CHROMIUM` to use another Chromium build.

`MEOWCAL_EXTENSION_LIVE=1` adds a test that downloads a real AI model (37 MB)
and translates with it.

## Measurements

[MEASUREMENTS.md](MEASUREMENTS.md) records the size, speed, memory, and quality
of the downloaded AI model.
