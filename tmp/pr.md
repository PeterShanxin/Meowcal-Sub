Before: Meowcal Sub had one look with four palettes, and Home was a row of large boxes. The languages on the translation island opened a second panel before they could be changed.

After: there are three themes. Sketch, the default for new users, puts a small hand-drawn picture beside the greeting. Minimal shows an example line in both of your languages. Classic keeps Midnight, Porcelain, Aurora and Cinema, and anyone who used the app before keeps the look they had. Settings pick the theme on preview cards, apart from light or dark.

## Intent

Give the app a look of its own for new users without changing anything for the people who already use it.

## Changes

- **Themes.** `family` (`sketch`, `minimal`, `classic`) and `mode` (`system`, `light`, `dark`) join `theme`, which stays the Classic palette. Each palette is one block of the existing design tokens, so every window takes it.
- **Home.** Sketch and Minimal share compact language pills and a quiet menu for how subtitles are found. Buttons keep their place when the greeting or the state changes. Twelve drawings follow the state and the greeting; a few move now and then, and all stand still with Reduce motion.
- **Settings.** Three theme cards, then light or dark for Sketch and Minimal, or the palette for Classic. Subtitle style now separates the text from its background.
- **Upgrade.** Settings from before keep their palette. Home says once that there are new themes, without holding anything up; closed or not, it does not come back.
- **Translation island.** Each language opens its own list in place, the tools say what they do, and the island follows the theme.
- **Generator.** `scripts/illustrations` draws the pictures from lists of strokes and always writes the same files.

![Home before and after](https://raw.githubusercontent.com/PeterShanxin/Meowcal-Sub/evidence/sketch-themes/home.png)

![Movement in the drawings](https://raw.githubusercontent.com/PeterShanxin/Meowcal-Sub/evidence/sketch-themes/motion.gif)

![Settings before and after](https://raw.githubusercontent.com/PeterShanxin/Meowcal-Sub/evidence/sketch-themes/settings.png)

![An earlier user upgrades](https://raw.githubusercontent.com/PeterShanxin/Meowcal-Sub/evidence/sketch-themes/upgrade.png)

![The translation island before and after](https://raw.githubusercontent.com/PeterShanxin/Meowcal-Sub/evidence/sketch-themes/island.png)

More: [drawings](https://github.com/PeterShanxin/Meowcal-Sub/blob/evidence/sketch-themes/drawings.png), [compact window](https://github.com/PeterShanxin/Meowcal-Sub/blob/evidence/sketch-themes/compact.png), [states](https://github.com/PeterShanxin/Meowcal-Sub/blob/evidence/sketch-themes/states.png).

## Non-goals

- No change to the usage statistics. The receiver accepts a fixed set of fields, so counting themes needs a new schema there first. This version only keeps, on the PC, how the theme was chosen and what became of the notice.
- No accent colours to choose from, and no change to subtitle plates, recognition or translation.

## Validation

- Vitest: 93 files, 1720 tests passed. Node tests: 114 passed.
- Browser tests on hosted Windows with Chrome, without the Rust backend: every spec passed but four that need that backend and fail the same way on `main`, and `overlay-toolbar.spec.mjs` "reload restores the current engine status (recovering)", which is timing-sensitive under parallel workers.
- Saved settings of 0.19.0 in each palette, following Windows, and never chosen: Home, translating, needs repair and Translation settings match `main` pixel for pixel except for the swap arrow.
- `docs:check`, `flows:check`, `i18n:check`, `format:check`, `lint`, `typecheck`, `maintainability`, `build:web` and `commits:check` passed.

## Manual Windows validation

Outstanding on a real PC: tips and click-through with the real pointer on the island, the open language list in screen capture, a language change while translating, several screens with mixed scaling, the island's width animation in the real window, an installed-app upgrade with a real profile, and the CPU cost of the drawings' movement. The pictures above are from the real frontend with a stand-in for the native side.

## Documentation

`docs/USAGE.md`, `docs/USAGE.zh-CN.md`, `docs/ARCHITECTURE.md`, the user flows (first run, daily use, settings, trouble, updates) and `src-tauri/tests/fixtures/settings/README.md`. The README and the site describe the app without naming its themes, so they stay as they are.

## Risk and rollback

Mostly presentation. A wrong reading of old settings would change an earlier user's look; the settings files since 0.6 are tested for that. An older version ignores the new fields and reads `theme` as before, so reverting is safe.

## Issues

Owner request; no linked issue.

---

<sub>By submitting this pull request, you agree to the <a href="https://github.com/PeterShanxin/Meowcal-Sub/blob/main/CLA.md">Contributor License Agreement</a>.</sub>
