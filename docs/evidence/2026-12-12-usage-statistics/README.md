# Usage statistics preview (unreleased)

These screenshots show the optional question, privacy switch and local preview
in Meowcal Sub. The test supplied the consent state and an authored summary.
It never sent a request to a usage service.

| Surface | English | Simplified Chinese |
| --- | --- | --- |
| First setup, final step | ![Setup, sharing off](en-setup.png) | ![首次设置，默认关闭](zh-CN-setup.png) |
| Home after upgrading | ![Dismissible question](en-home.png) | ![升级后可关闭的首页提示](zh-CN-home.png) |
| Settings → Privacy | ![Privacy switch off](en-privacy.png) | ![隐私开关默认关闭](zh-CN-privacy.png) |
| Local summary | ![Fields and exact pending request](en-summary.png) | ![字段说明和本机预览](zh-CN-summary.png) |

## Method

- **Commit** `32e7c03c75fe03d75bf71bf3c288d5a86694a9b0`, checkout build,
  Vite development frontend and a debug browser backend with a disposable
  profile. The six Playwright cases used Chrome for Testing 159.0.8154.6 on Windows 11 x64
  build 26300. Device scale factor 1, 680 × 500 for the cards and switch,
  800 × 900 for the summary.
- **Host** Intel Core Ultra 7 255HX, 31 GiB available to Windows, NVIDIA
  GeForce RTX 5060 Laptop GPU driver 32.0.16.2140 and Intel Graphics driver
  32.0.101.8132. The app used its default settings. The
  [synthetic summary](../../../services/feedback/usage-example.v2.json)
  represents seven Automatic sessions with the eslav reader on ARM64.
  One session had an OCR failure, and all seven timed out. The test did not start a reader or translation engine.
- **Reproduce** Set `MEOWCAL_USAGE_DISABLED=1`, `MEOWCAL_BROWSER_CHANNEL=chromium` and
  `MEOWCAL_USAGE_SCREENSHOTS` to an empty output directory, then run
  `npm run test:browser -- frontend-tests/browser/usage-statistics.spec.mjs`.
  This is a UI check with simulated native responses. No timing or warmup
  applies.
- **Results** Both languages opened Setup with sharing off. Home showed one
  question, dismissal kept sharing off and opening the preview changed no
  choice. While off, the dialog showed the field list and an empty queue. After
  opt-in, both dialogs displayed the exact synthetic request. The gated build skipped
  the prompt and disabled the switch. A failed save restored the old setting.
- **Limits** These are browser screenshots. The Rust tests construct requests
  without opening a network connection. Separate receiver tests use the same
  fixture in disposable storage. There is no live-service result here.
  Upload remains disabled until the official release and receiver controls in
  [the operations guide](../../../services/feedback/README.md#usage-statistics-unreleased)
  are in place. Store disclosure confirmation is still outstanding.
