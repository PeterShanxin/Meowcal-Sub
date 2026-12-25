# Settings kept across upgrades, 0.6.0 to 0.18.2

- **Commit:** `main` at `2bb091f`, debug build.
- **Environment:** the Windows x64 test binary of each release under Wine 9.0 on
  Linux. No display, no installer and no WebView data took part.
- **Method:** the 37 releases from 0.6.0 to 0.18.2 hold 20 different versions of
  the code that defines, reads and writes settings. One release of each was built
  from its tag with its own lock file. It wrote two files through its own types
  and save code: the defaults, and one with every setting changed. Before 0.6.8
  the save function needs a running app, so the test repeated its three lines.
  The current loader read all 40 files. Each earlier release then read the files
  of every later one, to cover people who go back.
- **Results:** every file loaded normally, and no setting was lost.

## Upgrade

| Settings                                                                            | Written by                | After an upgrade                                                                                                            |
| ----------------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Languages, text size, window size and position, tray, limits for prompts and timing | 0.6.0 and later           | Kept                                                                                                                        |
| Recognition options, repeated reads, strictness                                     | 0.6.0 and later           | Kept                                                                                                                        |
| Subtitle area and its display scale                                                 | 0.6.0 and later           | Kept. The display itself is known from 0.9.1 ([#312](https://github.com/PeterShanxin/Meowcal-Sub/pull/312)); see below      |
| `foundryLocal`, `enableFoundryLocal`                                                | 0.6.0 to 0.6.9            | Kept as `localEngine`, `enableLocalEngine`                                                                                  |
| Capture interval of exactly 500 ms                                                  | 0.6.0 to 0.6.2 by default | Becomes 250 ms on purpose, commit `3a80d8c8`. No page ever offered it                                                       |
| Background color and opacity                                                        | 0.6.0 and later           | Kept in the file. The overlay never read the opacity, and the slider was removed in commit `944229e7`                       |
| `autoStart`, `startWithWindows`                                                     | 0.6.0 to 0.6.6            | Kept in the file. Nothing ever acted on them, commit `1454fc8e`                                                             |
| Continuity between lines (`contextLevel` and five related values)                   | 0.6.0 to 0.16.1           | Removed on purpose with [#597](https://github.com/PeterShanxin/Meowcal-Sub/pull/597). **Keep names consistent** replaces it |
| Light background, engine folder                                                     | 0.6.8 and later           | Kept                                                                                                                        |
| Automatic update checks                                                             | 0.6.10 and later          | Kept                                                                                                                        |
| Translate any text                                                                  | 0.7.0 and later           | Kept                                                                                                                        |
| CPU only                                                                            | 0.8.4 and later           | Kept                                                                                                                        |
| Recognition engine                                                                  | 0.9.0 and later           | Kept. Older files get PP-OCRv6, the default since 0.9.0                                                                     |
| Interface language, log level                                                       | 0.10.0 and later          | Kept                                                                                                                        |
| Shortcuts, pinned subtitle position                                                 | 0.13.0 and later          | Kept                                                                                                                        |
| Show in recordings                                                                  | 0.14.0 and later          | Kept                                                                                                                        |
| Theme, reduced motion, subtitle opacity                                             | 0.15.0 and later          | Kept                                                                                                                        |
| Recognition profile                                                                 | 0.16.0 and later          | Kept                                                                                                                        |
| Names, cloud AI                                                                     | 0.17.0 and later          | Kept                                                                                                                        |
| Finding subtitles, area limit, last areas, first position                           | 0.18.0 and later          | Kept                                                                                                                        |

An area saved before 0.9.1 was read and shown in the selector, but **Use last
areas** and its shortcut did not offer it, because the file does not name the
display. They offer it now when the PC has one display, the area fits on it and
the scale is the same. If that is not the display the area came from, it can sit
in the wrong place. With several displays it is not offered.

Displays that changed since the last run cannot move a window out of sight. The
main window is fitted into a display that is present. An area from 0.9.1 or
later, the last areas and a pinned subtitle position come back only on the same
display with the same size and scale.

## Going back to an earlier release

| Release           | Reading settings of 0.18.2                                                           |
| ----------------- | ------------------------------------------------------------------------------------ |
| 0.17.0            | Everything it has a setting for                                                      |
| 0.16.0 and 0.16.1 | Drops names and cloud AI when it saves                                               |
| 0.9.0 to 0.15.0   | Also drops the recognition profile                                                   |
| 0.8.4 to 0.8.8    | Also drops the recognition engine                                                    |
| 0.7.0 to 0.8.3    | Also drops **CPU only**                                                              |
| 0.6.10            | Also drops **Translate any text**                                                    |
| 0.6.8 and 0.6.9   | Also drops the record of the installed engine, which has another name in newer files |
| 0.6.7             | Drops every setting it does not know                                                 |
| 0.6.0 to 0.6.6    | Starts with default settings, because `autoStart` is missing from the file           |

No setting has gained a new choice since it first shipped. When one does, the
version before it would have reset the whole file. From this change on, a choice
that a version does not know costs only that setting.

## Limitations

ARM64, an installer upgrade on a real profile and settings kept in WebView
storage, such as developer mode, were not part of this run. The storage address
and the app identifier have not changed since 0.6.0.
