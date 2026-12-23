# Browser extension prototype

A second entrance to Meowcal Sub for Chrome and Edge. It takes the picture of a
web video, lets Meowcal Core on the same computer read and translate the
subtitles, and draws the translation over the video. Where a page provides its
own subtitles, it can use those instead.

It is a prototype for
[#579](https://github.com/PeterShanxin/Meowcal-Sub/issues/579): no store has it,
and no release includes it. [PLAN.md](PLAN.md) says what a first version needs.

Pictures and subtitles go only to the program on the computer. Encrypted videos
are refused.

![Starting the translation of a video with subtitles in its picture](docs/demo.gif)

The Chinese lines in this recording are prepared text. The reading is Core's.

## How it works

| Part                  | Job                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `content/picture.js`  | Takes a picture of the subtitle area when it changed, and turns the answer into lines      |
| `content/captions.js` | Finds the video and the subtitles that the page provides                                   |
| `content/area.js`     | Lets the user draw a box around the subtitles                                              |
| `content/session.js`  | Tracks the current line, drops late answers, and starts again when the video changes       |
| `content/overlay.js`  | Draws the plate in the browser's top layer, clear of the original text                     |
| `background.js`       | Connects the page to the program, for one tab at a time                                    |
| `popup/`              | Subtitle, area, language, look, and what is missing on the computer                        |
| `host/`               | The program the browser starts. It runs one Core to read pictures and another to translate |

## Where subtitles come from

| Source               | Method                                                                     | Documented interface |
| -------------------- | -------------------------------------------------------------------------- | -------------------- |
| Text in the picture  | A canvas picture of the area, read by Core                                 | Yes                  |
| Standard HTML5 video | `video.textTracks`, with the next four lines translated early              | Yes                  |
| YouTube              | Text that the player draws, by class name                                  | No                   |
| Bilibili             | Text that the player draws, by class name. The class names are unconfirmed | No                   |

## Looks

![The bar, bilingual, and outline looks](docs/looks.jpg)

![The popup, and the popup on a computer without Meowcal Sub](docs/popup.jpg)

## Permissions

| Permission        | Why                                                            |
| ----------------- | -------------------------------------------------------------- |
| `activeTab`       | Read the current page, only after you open the extension on it |
| `nativeMessaging` | Talk to Meowcal Sub on this computer                           |
| `scripting`       | Put the reader and the plate into that page                    |
| `storage`         | Remember the language, the look, and the area for each site    |

## Try it

The tests register the program for their own browser only. To use the extension
in another browser, build `host/`, write its manifest, and register it as in
[native-host.mjs](tests/browser/native-host.mjs).

## Limits

- The program starts Core in a development profile of its own, so it does not
  use the model of an installed desktop app.
- The prompt is the desktop app's. Its second attempt, its checks, and its names
  are missing.
- A player that is embedded from another address, a video that another address
  serves without permission, and a video inside a shadow root cannot be read.
- Over a moving scene, Core reads without a pause and keeps a few processor
  cores busy.
- A player that reads an HTML5 track and draws the text itself keeps showing the
  original under the translation.
- A video in a picture-in-picture window has no translation.

## Tests

```bash
npm test --prefix extension
cargo test --manifest-path extension/host/Cargo.toml
cargo build --release --manifest-path extension/host/Cargo.toml
npx playwright test --config extension/playwright.config.mjs
```

The browser tests load the extension and the real program in Chromium.

- Set `MEOWCAL_CORE` to a Core program for the tests that read pictures. A Core
  built from `core/` also reads on Linux.
- [A stand-in](tests/stand-in-core.mjs) answers in place of Core's translation,
  because the AI model needs Windows and a 1.13 GB download.
- YouTube is a local page of the same structure.
- Host access replaces `activeTab`, and the popup opens in a tab, because a test
  cannot click the toolbar.
- `MEOWCAL_CHROMIUM` selects another Chromium build.
- `MEOWCAL_MEASURE=1` adds the measurement in [PLAN.md](PLAN.md#7-speed).
