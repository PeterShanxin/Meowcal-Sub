# Using Meowcal Sub

[Back to the project](../README.md) · [简体中文](USAGE.zh-CN.md)

Meowcal Sub translates **visible text in subtitle areas on your screen**, not audio.
Turn on subtitles in the video and select the language you see on screen.

Features marked **Unreleased** are planned for a future version. See the notes under
[`releases/`](releases/).

## Installation

Use the installers on the [latest application release](https://github.com/PeterShanxin/Meowcal-Sub/releases/latest).
Choose **x64** for Intel/AMD Windows PCs or **ARM64** for Windows on ARM.
The `.exe` is the regular setup installer; `.msi` packages are also available.
GitHub's **Source code** archives are for developers, not app installation.
You do not need a separate Rust, Node.js, or Core installation.

The app is a public beta for Windows 10 22H2 and Windows 11. The engine checks for at least **8 GiB of
total system RAM reported by Windows** and, when installation needs disk space,
**3 GiB free on the engine installation drive**. These thresholds come from the
[engine manifest](../core/config/engine-manifest.v1.json), not a performance
benchmark. Extra memory headroom is needed for your video player and other apps.

From v0.16.1, Meowcal Sub runs on Windows 10 22H2 (build 19045); v0.16.0
stops setup there with `ENGINE_INCOMPATIBLE`. On Windows 10, Windows draws a yellow
border around the screen while capture runs, and Meowcal Sub cannot hide it.
This is a Windows limitation and does not affect recognition. Home explains it
once, the first time you start translating.

First-time setup downloads approximately **1.1 GB** of local translation assets.

Packaged Core uses its built-in base translation runtime before
accessing any download source. The model remains a separate download. If the
official model source cannot be reached, setup shows **Trying a backup download source…**
and downloads the same file from Tencent's ModelScope mirror; it installs the
model only after its SHA-256 matches.
That is a download estimate, **not a total installed-disk requirement**: allow
additional space for extraction, caches, and retained runtime versions.

**Unreleased.** Setup compares the official and backup model sources with small downloads. It chooses the backup when the official source is unavailable or the backup is clearly faster, and makes the same comparison again if the download becomes very slow. Setup shows the amount received and continues while data arrives. Retry can resume an incomplete download from the same source.

**Unreleased.** If Setup stops, it marks the item that failed, says what
happened and what to do next, and shows the reason code. When a source cannot
deliver the file, it names each source it tried.
Optional Snapdragon acceleration files come from GitHub. If that download
fails, you can still use the base translation engine.

### Check a download

Download the installer and `SHA256SUMS.txt` from the **same application release**.
In PowerShell, compute the hash of the file you downloaded, for example:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath ".\Meowcal.Sub_0.12.1_x64-setup.exe"
```

Use your actual filename for another version or architecture. Compare the full
hash with the entry for that exact filename in `SHA256SUMS.txt`, ignoring letter
case. Stop if they differ. Matching hashes check file integrity against the
published checksum; they are not an independent guarantee that software is safe.

Installers are not Authenticode-signed, so Windows SmartScreen may show an
unknown-publisher warning. Do not disable SmartScreen or other security
protection globally. Review the source and release origin before deciding to
run the installer. In-app updater signatures are a different mechanism and do
not constitute Windows publisher signing.

## First translation

**Unreleased.** Setup, reader downloads in Settings, and Home error notices
show a known support code next to the failure. You can include that code in a
screenshot without opening the technical details.

**Unreleased.** Press **Start** on the first page. First-time setup then has four
steps:

1. **Choose your languages** picks the subtitle language and the language to
   translate into. On a first install the second one starts as the Windows
   display language when the app can translate into it. The first one is empty:
   choose the language of the subtitles to continue. You can change both later
   on Home.
2. **Review the downloads** lists each item and its size before anything
   downloads, and asks for agreement to the model terms. **Model license
   and usage terms** opens with a short summary, and the full terms follow:
   - the **translation engine**, included with the app, so nothing downloads;
   - the **AI translation model**, about 1.13 GB. Expand it to see which
     model it is;
   - **Snapdragon NPU acceleration** on a compatible Snapdragon PC, installed
     with the engine. If it fails, the row says so and translation still works;
   - Expand **Built-in subtitle languages** to see which languages the app
     reads without an extra download.
   - **Extra subtitle packs (optional)** lists missing packs. Setup preselects only
     the pack needed for the subtitle language you chose. Expand the list to
     change individual packs or choose **Select all**. Languages that share a
     pack count as one download. If a pack fails, choose **Retry** or **Skip**
     to continue with the other packs.

   A Core that does not report sizes shows the model as "about 1.13 GB".

3. **Installing** shows one bar for the whole setup, and how far each download is.
   After the downloads, **Speed test on this PC** finds the fastest way to
   translate, which keeps the translation in step with the video. If setup stops,
   finished items stay installed and **Try again** continues from there.
4. **Setup is done** shows a sample translation that ran on this PC. Next, open
   your video and draw a box around its subtitles, as described below.

When a step still needs an answer, the text next to **Continue** or **Install**
says which one. Pressing the button moves the focus there.

A previously configured installation shows only the completion screen; Core
still verifies assets when starting the engine. After the model terms are
accepted, Core can reuse eligible local assets. Cancelling initial setup exits
the app. Setup changes only your language pair; other settings are kept.

**Unreleased.** When you reopen Setup from Home, it loads your saved languages
before you can continue. If loading fails, select **Try again**.

1. Complete the setup wizard, or choose **Set up translation** on Home. Let
   setup download and test the local engine.
2. On Home, check **Original subtitles** and **Translate into**.
3. Move the Home window onto the screen that plays the video.
4. Choose **Select subtitle area**. The subtitle-area selector opens.
5. Drag across the original subtitles, or press <kbd>Enter</kbd> to place a
   suggested box in the lower part of the screen. Drag the box or its handles to
   move or resize it. When the video shows two-line subtitles, include both
   lines. Avoid player controls, unrelated text, and
   the place where the translation will appear.
6. Choose **Confirm and start**, or press <kbd>Enter</kbd>. **Redraw** starts the
   box again. **Exit** or <kbd>Esc</kbd> returns to Home without starting; before
   a box is drawn, use **Cancel**.

**Unreleased — finding subtitles automatically (Beta).** Meowcal Sub can look
over the whole screen, find the places where subtitles appear, and translate
each one, so you do not draw anything first. It is off by default. To turn it
on, open **Settings** → **Translation** → **Finding subtitles** and switch on
**Find subtitles automatically**. The main button on Home then reads **Start
translation**; with it off, the button reads **Select subtitle area**. Under the
button, a small menu says how the session will start and changes it: **Find
subtitles automatically** or **Draw the subtitle area**. In the Classic theme a
light line does this, with **Change** or **Try automatic finding (Beta)** at its
end. The first time you choose automatic finding, it opens a short introduction,
a few steps with a small moving picture each: how areas are found, how wrong
guesses leave or are removed with **×**, and that areas you add or change are
yours. It ends with **Turn it on** or **Maybe later**; **Skip** turns it on
without the steps, or goes to the setting in Classic. After that, the menu
changes it at once and the Classic link opens the setting. **Stop finding at
this many areas** stops Meowcal Sub adding areas once the session has that many,
counting the ones you drew: 1 to 6 or **No limit**, 2 by default.

After the first session that translated a line, Home opens an introduction about several
subtitle areas: adding one, showing translations together, and moving, resizing or
removing an area. In the planned 0.20.1 release, Home shows only one unsolicited prompt per
start: the statistics question first, then the areas introduction, the finding
introduction, and the theme notice on separate starts. The line about a change to the
statistics you share comes after all of them. If you close the app
before returning to Home, the introductions remain available for later starts.
Each opens automatically only once. Choose **More features** on the last step
to open **Settings** → **Help**, where you can watch either introduction again.
After doing this, introductions and theme notices do not open automatically;
the optional statistics question is unaffected. In the next update, choose
themes in **Settings** → **General** instead of Help.

When areas from your previous session exist for this display, a quieter button,
**Use last areas**, appears beside the main button. It brings back those areas,
where each translated subtitle was placed, and which subtitles were joined
together. Every other start looks for subtitles afresh, or opens the selector when
automatic finding is off.

**Searchable subtitle languages.** Open **Original subtitles** or
**Translate into** to search by name or language tag. Each list shows your recent
choices first. Use the arrow keys to browse and Enter to choose. Esc or a click
outside closes the list. **Swap languages** is available when the target is also
a supported source. In the upcoming release, hover over **Swap languages** or focus it with Tab to see why it is unavailable.
During translation, select the language pair on the translation island to change languages. If the selected source needs a Windows OCR language, Home
offers **Install recognition language** before you start.

**Unreleased · Chinese names in search.** Search also matches each language's Simplified and Traditional Chinese name, such as 日语 or 日語, in any app language.

**Unreleased · 36 translation targets.** You can translate into Simplified Chinese, Traditional Chinese, Japanese, Korean, English, Spanish, French, German, Arabic, Bengali, Burmese, Cantonese, Czech, Dutch, Filipino, Gujarati, Hebrew, Hindi, Indonesian, Italian, Khmer, Malay, Marathi, Persian, Polish, Portuguese, Russian, Tamil, Telugu, Thai, Tibetan, Turkish, Ukrainian, Urdu, Uyghur or Vietnamese. Translation quality varies by language pair. Kazakh and Mongolian are available as subtitle sources only. HY-MT does not yet write them reliably in Cyrillic. If either is already saved, Start uses that target. A line in the wrong script can still be rejected after a retry. [x64 test results](evidence/2026-12-11-hy-mt-targets-x64.md)

You can translate into Arabic, Persian, Urdu and Uyghur. They remain unavailable as original subtitle languages because the [x64 recognition tests](evidence/2026-12-12-arabic-script-readers-x64.md) found too many errors in complete lines.

**Reader choice.** In **Automatic**, each source language starts with its preferred reader. If the built-in reader cannot start, subtitles use Windows OCR for the same language when that language is installed, and Home names the reader in use and the reason, including when this happens during a session. **Compatibility** uses Windows OCR and CPU translation. Choosing **Text recognition** under **Advanced** keeps that engine for the session.

**Unreleased · coloured subtitles with Windows OCR.** Windows OCR reads coloured subtitles even when the subtitle area also holds a white watermark or sign. It ignores such text once it has stayed unchanged for about six seconds, so the first lines of a session can be missed. If other white text in the same script keeps changing inside the area, draw the area tightly around the subtitles or use **PP-OCRv6**.

**Unreleased — failed starts.** The island and Home explain why translation couldn’t start and offer the same action. For example, **Check & Repair** opens the check on Home. The message stays on Home until translation starts, the repair succeeds or you dismiss it.

If Start cannot open a reader, Home says why. Install the Windows recognition language it names, or open **Check & Repair** when the reader cannot start. If the selected engine cannot read the source language, choose **Automatic** or another source language.

**Unreleased · 22 subtitle sources.** The built-in reader handles Simplified and Traditional Chinese, Japanese, English, Spanish, French, German, Czech, Dutch, Filipino, Indonesian, Italian, Malay, Polish and Portuguese. In Automatic, Korean uses the downloaded Korean reader when available. If the pack is missing, damaged or cannot start, the app tries Windows OCR. Compatibility uses Windows OCR. Kazakh and Mongolian share a Cyrillic reader download. Russian and Ukrainian share another. Tamil and Thai each have their own download. [x64 reader results](evidence/2026-12-12-ocr-reader-intervals-x64.md) · [Korean comparison](evidence/2026-12-12-korean-reader-comparison.md)

**Unreleased · reader downloads.** If Hugging Face is unavailable, the five optional readers can download from PaddlePaddle on ModelScope. The app verifies the same file on either source. In **Automatic**, selecting a source language with a missing reader opens an offer showing its download size. Choose **Not now** to keep the language without downloading. You can also dismiss the hint during translation. When a pack is the only reader, install it before starting. When the reader files fail verification, choose **Download reader again**.

**Unreleased — selector keyboard focus.** Press <kbd>Tab</kbd> to move through
the selector’s buttons. An outline marks the button with keyboard focus.

**Unreleased — selector buttons.** The buttons move with the selection when you
drag or resize it. At a screen edge they stay fully visible. If there is no room
below the selection, they move above it when you release the mouse.

The first start takes longer while the model warms up. Translations appear in a
floating overlay near each subtitle area. The overlay has two controls; when
they have faded, point at the overlay or switch to it with
<kbd>Alt</kbd>+<kbd>Tab</kbd>. **Subtitle style** sets text size and a Dark or
Light plate, and **Exit translation** stops and returns to Home. **Stop translation** on Home
also ends the session.

**Unreleased — subtitle style in the island.** **Subtitle style** opens inside
the island and also sets the plate's opacity. The **Subtitle style** page in the
main window has the same **Background opacity** slider. You can change the text
size in one window and the opacity in the other. Both changes are saved.
Changing another setting also keeps the screen-capture choice from the area selector.

**Subtitle languages.** The live subtitles and the **Subtitle style**
preview use your target language's writing direction. The preview shows sample dialogue.
Windows uses your saved font first and fills in missing characters with a font for
the target script. Simplified Chinese, Traditional Chinese, Japanese and Korean
each use their own fallback for shared characters. Tibetan letters appear larger
and sit higher on the plate so they are easier to read at your chosen text size.

**Unreleased — idle model release.** After you stop or exit translation, finish Check & Repair, recalibrate, or download the accelerator, the app keeps the model ready for five quiet minutes. It then releases the model's inference resources. Your downloaded model and Automatic calibration stay on disk. The next session loads the model again.

**Unreleased — overlay in the window switcher.** The overlay no longer appears
in the taskbar, Task View, or <kbd>Alt</kbd>+<kbd>Tab</kbd>. Point at it to show
its controls. Click the toolbar to give the overlay keyboard focus, then press
<kbd>Tab</kbd> to move through its controls. An outline marks the focused control.

**Unreleased — exit in place.** **Exit translation** stops translation without
opening the main window. The toolbar shows "Translation stopped. Meowcal Sub is
still running.", then closes (at once with reduced motion); Meowcal Sub stays in
the system tray. An open main window stays on the screen you are using. **Exit to
Home** on a failure message still returns to Home.

**Unreleased — one window and the tray.** **×** hides the main window, and
Meowcal Sub keeps running in the system tray. The first time, a message says so
and offers **Quit Meowcal Sub**. To bring the window back, click the tray icon or
start Meowcal Sub again: a second start shows the window that is already there.
Right-click the tray icon for **Show Window**, **Select Area**, **Settings** and
**Quit**. **Select Area** opens the area selector on the screen under the pointer,
and replaces the areas of a running session. If translation cannot start yet, it
opens Home, which shows what is missing. The installed app, the portable app and
the Microsoft Store app are separate, and each one can run at the same time.

While Meowcal Sub is running, each shortcut does what a Home button does, on
the screen under the pointer. <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>R</kbd> is the
ordinary start: with **Find subtitles automatically** on, it starts finding
subtitles there; with it off, it opens the area selector.
<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>T</kbd> starts with the last areas on that
screen, like **Use last areas**; if that screen has none, it does the ordinary
start. Open **Settings** → **Shortcuts** to turn
them off or focus either field and press a new combination.

**Unreleased.** Use Ctrl or Alt with a letter, a top-row digit or F1–F11.
If another app has taken a shortcut, Settings identifies it and Home shows
only the working shortcut. **Restore defaults** appears after a change.
You can change the working shortcut even if the other is taken. If restoring
defaults would assign a new combination already in use, neither shortcut changes.

**Unreleased:** while translation is running, the start shortcut stops it.
Home shows the active shortcut on **Stop translation**.
The select shortcut (Ctrl+Alt+R by default) moves focus to the translation island.
During preparation, it focuses **Cancel**. Press Tab to reach each control and translation. Use the arrow keys
to move the focused translation. Esc closes an open panel. With no panel open,
Esc returns to the previous window.

**Unreleased — subtitle areas.** A session can hold up to 6 subtitle areas. With
automatic finding on, Meowcal Sub adds areas by itself until the session has as many
as the limit you set (2 by default), counting the ones you drew. Each area has its own frame: dashed when Meowcal Sub found it, solid when
you drew it. Point near an area you drew to show its frame, with resize handles and
a remove button (**×**). Frames of areas Meowcal Sub found stay hidden until you
press the areas button on the island (**Show every subtitle area to
move, resize or remove it**, shown when the session has two or more areas) or point
at the translation that belongs to an area. Press the button again, or wait for the
controls to fade, to hide them. A hidden frame takes no clicks. Drag the outside
edge or a corner to resize; drag just inside the outline to move the area. To add
an area, choose **Add a subtitle area** on the island and drag across the
subtitles; <kbd>Esc</kbd> cancels.

**Shown at once.** A place Meowcal Sub finds is shown (dashed frame and
translation) and translated from its first line. There is no waiting, and the line
it was found by is translated even if it has left the screen by then. Text beside
the subtitle inside a found area, such as a column of credits, is left out of the
translation while a subtitle is showing. Meowcal Sub
tells subtitles from titles, menus and watermarks by when an area goes (below). A
found area also fits itself to the text: it grows as soon as text is read partly
outside it, such as a longer line or a second line, and gets smaller only once the
place has settled (at least 3 line changes over 30 seconds) and it would lose 30%
or more of a side. An area you drew, moved or resized is never resized. A found area
stops above a visible taskbar, and text on the Windows taskbar is never taken for a
subtitle.

**Unreleased.** From the first reading in a found area, Meowcal Sub checks
for changes to numbers, names and short words. It can translate a new subtitle
even if it appears for only two readings.

Areas you draw, move or resize are yours and are never removed automatically.
Found areas go quietly, without a prompt. A found area that reads no line for 20
seconds is removed as a wrong guess; it is found again only once text is seen
changing there. If its first line is still standing on screen 15 seconds later,
with no new line and no blank moment, it was a title, menu or watermark and is
removed; Meowcal Sub remembers the lines it read there (up to 8 places) and finds
the place again when it reads something new. A first line followed by a pause is
kept. An area with no new line for 60 seconds is removed, unless you moved it or
joined its subtitles; it is found again when subtitles return. When the limit is
reached and a subtitle is seen changing somewhere else, a found area gives up its
place after 6 seconds without a new line if it has shown at most one line, or after
15 seconds otherwise. A label that flickers between two readings does not count as
a new line. A place you
remove is left alone for a minute, and for longer each time you remove it again. If
you remove a found area at the same place twice within five minutes, the island
asks **Stop finding subtitles here?**; **Stop here** ignores that place for the
rest of the session. If a drawn area reads no text at all for about 90 seconds, the
island asks **No subtitles here for a while. Remove this area?** once. Choose
**Remove**, or **Not now** to keep it. The island never opens a dialog for either.
Your only area is not asked about while automatic finding is off.

**Unreleased · subtitles that moved.** With automatic finding off and one area of
your own, Meowcal Sub notices when the subtitles are somewhere else, for example
after a full-screen switch or in the next film. After a minute without a new
subtitle, and only while the picture moves, it looks over the screen. Once it has
seen several different lines at another place, it marks the corners of that place
and asks **Did the subtitles move?** (**Subtitles found elsewhere** if your area
never read one). Your area keeps its full frame. Choose **Use this place** at the
new place to take your area there. On the island, **Redraw** lets you draw it
yourself and **×** leaves your area as it is; that place is not offered again in this
session. Nothing changes until you choose. If your area reads a subtitle first, the
question goes away and can come back after another minute without one. A paused video
and a scene without dialogue bring no question. To turn this off, use **Settings →
Translation → Finding subtitles → Moved subtitle alerts**.

**Unreleased · pausing a video.** Once a found area has shown two different
subtitles, pausing on a readable line keeps its translation. The area now goes
after 60 seconds without readable text or 10 minutes without a new line,
whichever comes first. It can still give way to another subtitle. While the
picture stands still, this time stops, so a video paused on its very first line
keeps its area too. Text that has not changed for 60 seconds while the picture
moves is a title or a watermark, and its area goes.

**What finding looks at.** Meowcal Sub looks for text in the source language's
writing system that changes the way subtitles do, or a short centred line low on the
screen. It never reads its own windows. Changing text from other apps in the same
language can be picked up; remove it with **×** and it stays away. While nothing
is found, the island shows **Finding subtitles…** and still offers **Add a subtitle
area**. If automatic finding is off and you have no area, it shows **No subtitle area yet**
with the same button. After 30 seconds without an area, the search slows down and
the island stops moving. Removing every area starts a new fast search. In the
next release, turning finding back on without an area does too.

**Unreleased — moving subtitles.** Each area has its own translated subtitles. Drag them
anywhere on the capture screen, including over the capture area. A moved subtitle
stays where you put it. A box shows only while it has a line, and is only as wide
as its text, up to its area's width: clicks beside it reach what is underneath. With
the keyboard, tab to the subtitles and use the arrow
keys; hold Shift for larger steps. Moving subtitles does not change the capture
area. The plate remembers its position across restarts on
the same screen, with the same bounds and scaling. To put it back, double-click the
subtitles or point at the plate and click the reset button just above its top-right
corner. Buttons that appear there never move the text.

To show two areas' subtitles in one box, drag one onto the other. The target is
outlined while you hover, and the dragged one snaps on top as a preview. While you
drag, a line above the subtitles says what letting go does: **Release to show these
together** over another translation, otherwise **Release to place it here, or drop
it on another translation to show them together**. The joined
box has one line per area. Buttons that appear when you point at a box do the same
without dragging: join with the nearest, split apart, and put back where it belongs.

**Unreleased — subtitle position.** **Subtitle style** →
**Where subtitles first appear** sets where each translated subtitle first appears:
**Below the subtitle area** (default), **Above the subtitle area**, or **Over the
subtitle area**, which hides the original subtitles. Subtitles you dragged keep
their place. **Over the subtitle area** works only while Windows hides the overlay from
screenshots, recordings and streams, which is the default. The unreleased **Settings →
Translation → Show overlay in recordings and streams** option changes this the next
time you start translation. When the overlay is visible there, **Over the subtitle
area** falls back to below the area, so the original text can still be read and the app
does not read its own output; subtitles also stay outside the subtitle areas.
When a translation is too tall for that side, it moves to the other side and stays
there, so short and long lines do not make it jump back and forth.

**Unreleased — large selections.** If the selection leaves no room for subtitles
and **Show overlay in recordings and streams** is on, the selector shows that
switch next to **Confirm and start**. Leave room above or below, or turn off the
switch without redrawing. When Windows excludes the overlay from capture and no
outside position fits, the default subtitle position is inside the bottom of
the selection.

Home shows readiness through the primary button: preparation disables it and
shows a spinner. The button reads **Start translation** with automatic finding on and
**Select subtitle area** with it off; the selector offers **Confirm and start**,
**Redraw**, **Save and exit**, and **Exit**. The mouse can move or resize a
selection (unreleased: so can the arrow keys, with Shift to resize). Home shows
**Let’s watch** when ready (unreleased: a short greeting that changes each time
the window opens). Repair instructions
and other actionable messages remain visible when needed.

To choose or adjust an area without starting, turn automatic finding off, choose
**Select subtitle area**, then **Save and exit**. To reuse it directly, choose
**Use last areas**.

Short, zoomed windows place each language
label beside its selector so the first area selection stays within reach.
Session notices appear above the navigation and leave room for the running
status and **Stop translation**.

An area is a fixed screen region, not an object tracker. When the video moves,
changes size, or switches between window and full screen, Meowcal Sub finds the
subtitles again, or you draw the area again.

### Multiple displays

With multiple displays, Home shows a short notice. The selector, recognition,
and overlay use the screen that contains the largest part of the Home window
when the selector opens. A running session stays on that screen even if you
move Home. To switch screens, stop translation, move Home, and start again.

**Unreleased — screen hint in the selector.** Home no longer shows the notice.
With multiple displays, the area selector shows a hint, including when it opens
on a remembered area: if the video is on another screen, press <kbd>Esc</kbd>,
move Meowcal Sub there, and select again.

If the capture screen disconnects, or its position, resolution, or scaling
changes, translation stops and the overlay hides. Reconnecting does not resume
capture; start again. After a restart, **Use last areas** appears only when the
same screen, bounds, and scaling are still present and Home is on that screen.
**Unreleased:** an area saved before 0.9.1 also appears there if you have one
screen and its scaling is the same.

**Unreleased.** A message over the video explains why translation stopped.
Choose **Select area**, or press your select shortcut, to draw a new area on that
screen. Close the message with **×** or wait 10 seconds. Home also shows the reason.

## App language

In **Settings → General → App language**, choose **System default**,
**English**, or **简体中文**. System default uses Simplified Chinese for a Chinese
system language, and English for other system languages. Changes apply immediately
and the preference is saved for the next launch. The Chinese interface shows
**Meowcal Sub · 妙影**; the English interface shows **Meowcal Sub**.

App language is independent of **Original subtitles** and **Translate into**.
For example, you can use a Chinese interface while translating Japanese subtitles
into English. Changing the interface language leaves the subtitle language pair
and captured or translated text unchanged.

## Settings

**Unreleased — Settings sections.** Settings lists its sections on the left:
General, Translation, Shortcuts, Engine, Privacy, Logs, and About. A narrow
window shows them as tabs above the selected section. Switching sections takes
you to the top of the selected section.

**Unreleased — themes.** **Settings → General → Theme** has three themes.
**Sketch** puts a small drawing beside the greeting, and some of the drawings
move now and then. **Minimal** shows an example line in both of your languages.
Each has its own **Subtitle style** page. Both come in light and dark, and follow
Windows unless you choose one. The translation island is light or dark to match,
and Minimal gives it a shape of its own. **Classic**
keeps Midnight, Porcelain, Aurora, and Cinema. New users start with Sketch. If you
used the app before, it keeps the look you had, and Home tells you once about the
new themes: **Take a look** takes you to them, **×** closes the message. In the
planned 0.20.1 release, new users who have not chosen a theme see this notice
after both introductions; it does not share a start with the statistics question.

**Settings → About** shows the app version and project link.
**Help and terms → Translation model terms** there holds the provider and the
model license and usage terms.
**Unreleased:** app updates move to **About → Updates**, and the section
formerly called **Engine and updates** is now **Engine**. The first-time setup
still presents the provider disclosure and requires agreement to the model terms.
Settings changes save automatically, with a four-second success notice.

**Unreleased — settings saves.** Successful saves are silent. If a save fails,
the app names the settings that are not saved and shows a **Retry save** button.
The app uses those settings until you close it, and you can still start a
translation. After you close it, they may change back.
For a direct installation, enter `%APPDATA%\com.meowcal.sub` in File Explorer
to find `config.json` and its backup, `config.bak.json`. If you redirected
the folder or either file to another drive, check that the drive is available
and the destination is writable before retrying.

**Unreleased — recovered settings.** If the app could not read `config.json` at
startup, Home says so once, with the date of the copy it uses:

- A damaged file: the app restores the copy and keeps the damaged file as
  `config.corrupt.json`. **Show the damaged file** opens its folder.
- A file that cannot be opened, for example because another program is using it:
  the file stays unchanged and this run saves no settings. Choose **Reopen
  Meowcal** to try again. The Microsoft Store and portable versions show **Quit
  Meowcal** instead; open the app again yourself. If you change a setting in such
  a run, the message has the same button instead of **Retry save**.
- A damaged file and no usable copy: the app starts with its default settings.
  **Set up again** opens Setup.

Settings can be edited once the saved
profile loads. If reading fails, choose **Try again** to recover the saved
languages, subtitle style, and other preferences before editing.

| Setting                                                                        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | When to change it                                                                                                                                       |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **General → Theme**                                                            | Upcoming release. **Sketch** (default for new users), **Minimal**, or **Classic**, with **Light or dark** for the first two and **Palette** for Classic. Colours the main window, dialogs, and the translation island; subtitle plates keep their own style.                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Pick the card you like. **Follow system** switches with Windows.                                                                                        |
| **General → Reduce motion**                                                    | Replaces springs, slides, and fades with instant changes, and in the upcoming release stills the drawings in Sketch. In the upcoming release, the area selector skips the exit animation when you confirm or cancel. The Windows reduce-motion setting has the same effect.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Turn it on if movement distracts you.                                                                                                                   |
| **Translation → Finding subtitles → Find subtitles automatically**             | Beta, off by default. Turn it on and **Start translation** finds subtitles on the whole screen. Off: you draw the area with **Select subtitle area**. **Stop finding at this many areas** (1 to 6 or **No limit**, 2 by default) stops it adding areas once the session has that many, counting the ones you drew. **See how it works** reopens the introduction. Upcoming release.                                                                                                                                                                                                                                                                                                                                         | Turn it on to let Meowcal Sub find subtitles; leave it off to translate one area you choose.                                                            |
| **Subtitle style → Where subtitles first appear**                              | Below the area (default), above it, or over it. Upcoming release.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Choose **Over the subtitle area** to hide the original subtitles.                                                                                       |
| **Translate any text**                                                         | Translates readable text such as pages, menus, and games, not only subtitle-shaped lines. Off by default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Turn it on for slides or apps. For video, keep it off.                                                                                                  |
| **Keep names consistent**                                                      | For Chinese and English subtitles. In the upcoming release, Meowcal Sub notes names of people, places and things as they appear, translates each name once, and passes that translation along with later lines, so a name stays spelled the same way for the session. The list stays on your PC and is cleared when translation stops. On by default, including for settings that turned it off while it was greyed out. In the current release the switch is greyed out.                                                                                                                                                                                                                                                   | Turn it off if a name keeps coming out wrong.                                                                                                           |
| **Keep names consistent → Improve name recognition with cloud AI**             | Upcoming release, beta. Shown while **Keep names consistent** is on; off by default. Uses your own API key from OpenAI, Anthropic, DeepSeek, Google Gemini or another OpenAI-compatible service (**Other**, which needs an https address, or http for a server on this PC) to find names the built-in rules miss. Without a saved key, the key field says cloud AI is inactive. When enabled with a saved key, recent subtitle lines go to that provider, under its terms and billing. With **Translate any text** on, that is any text read in the selected region. The key is kept in Windows Credential Manager, not in settings; **Remove** deletes it. **Check** sends one made-up sentence to test the key and model. | Turn it on if names in Chinese anime or dramas keep changing and you already have a key.                                                                |
| **Profile → Automatic**                                                        | Starts the first available reader tested for the source language. A calibration-capable Core measures the available translation backends on your PC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | The default for most PCs.                                                                                                                               |
| **Profile → Compatibility**                                                    | Reads with Windows OCR and translates on the CPU.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Use it when translations are garbled, the graphics driver misbehaves, or the PC stalls.                                                                 |
| **Profile → Custom**                                                           | Shown after you choose a recognition engine under **Advanced**, and for settings saved by earlier versions that mix the two profiles.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Select Automatic or Compatibility to return to that preset.                                                                                             |
| **Advanced → Text recognition**                                                | **PP-OCRv6** (built in, no Windows language needed) or **Windows OCR**. For Korean, choose the Automatic profile with the Korean pack or use Windows OCR. If it cannot read the source language, Home says why.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Try **Windows OCR** for a subtitle style PP-OCRv6 misreads.                                                                                             |
| **Advanced → GPU text detection** (unreleased)                                 | Off by default. Allows GPU text detection in supported layouts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Hover over the row or tap the info button for details.                                                                                                  |
| **Engine → CPU compatibility mode** (unreleased)                               | Restarts translation on the CPU and suspends GPU text detection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Use it for garbled output or stalls. Your saved OCR preference stays the same.                                                                          |
| **Advanced → Recognition quality**                                             | Shown for Windows OCR only: **Fast**, **Balanced**, or **Accurate**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Use **Accurate** for hard-to-read text if your PC has spare capacity.                                                                                   |
| **Engine → Translation engine**                                                | Shows the engine state. **Test** runs a private sample translation; **Check & Repair** checks translation, text recognition and installed acceleration (upcoming release).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Upcoming release. Stop translation before checking or repairing. The app tries local recovery first and offers **Download needed files** when required. |
| **About → Automatically check for updates**                                    | Checks at most once a day, after startup.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Turn it off to check only by hand.                                                                                                                      |
| **Privacy → Help improve Meowcal Sub’s features and performance**              | Off by default. Review the fields before choosing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | [What is shared](#usage-statistics).                                                                                                                    |
| **Developer options → Developer mode**                                         | Shows **Show subtitle diagnostics**, the engine phase, and the support code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | For troubleshooting only.                                                                                                                               |
| **Unreleased.** Under **Settings → Engine → Recognition languages**,           |
| choose **Install** for a downloadable reader. You can cancel a download, retry |
| it or remove an installed pack. Dismissing a recommendation on Home keeps the  |
| pack available here. **Check & Repair** lists damaged packs separately from    |
| the active reader. Choose **Download needed files** to replace missing files.  |

**Unreleased.** If the Microsoft Store edition reports missing or damaged app files, choose **Open Windows Settings**. If the app list opens, find **Meowcal Sub** and open **Advanced options**. Choose **Repair**.

**Unreleased.** If you installed the app directly and Setup asks you to reinstall it, choose **Download Meowcal Sub** and run the `.exe` installer.

**Unreleased.** In a direct installation, if the app’s own engine program is missing or damaged, for example after an interrupted update or because security software removed it, **Check & Repair** downloads that program again (about 130 MB on x64, 70 MB on ARM64) and continues with the check. Settings and models stay, and the app does not need a restart. If the app cannot change its installation folder, as with the `.msi` package, the window opens the download page instead. Run the `.exe` installer from there. It removes the `.msi` installation first, so choose **Yes** when Windows asks whether to uninstall. Your settings and models stay. Running the same `.msi` again only offers to remove the app.

The check shows the current operation and elapsed time. Model verification and downloads show measured progress. If Automatic needs calibration, the panel shows which option it is testing. On compatible PCs, **Install acceleration** is available here even if you skipped the earlier offer. The button shows the download size. [View the desktop workflow](evidence/2026-12-check-repair/README.md).

Windows OCR needs the Windows recognition language for the original subtitles.
When it is missing, Home shows **Install recognition language**.

**Unreleased — install result.** When an install does not leave the language
usable, Home keeps the reason under the button until you try again: the Windows
error code, a request to restart Windows when the language becomes usable only
after a restart, or a note that the installer was closed. If Windows is already
waiting to restart after an update, Home asks you to restart before it starts an
install.

While translation runs on the CPU, PP-OCRv6 uses two CPU threads to leave room
for translation; with GPU translation it uses up to four.

**Unreleased · GPU text detection.** In **Settings → Translation →
Advanced**, turn on **GPU text detection** to try faster text detection
with PP-OCRv6. It is off by default, including after an upgrade. It applies
when you next start translation and leaves the translation device unchanged.

This option uses more RAM and video memory. It requires a compatible DirectX GPU,
ready GPU or automatic CPU translation and one of the [tested two-area or
four-area layouts](../core/README.md#experimental-directx-subtitle-detection).
Keep your usual selection. The CPU handles single areas, other layouts,
preparation, low memory and failures. **Engine → CPU compatibility mode**
takes priority. Turning it off restores your saved GPU preference.
No extra download is required.

## What the app is doing

### Home

| Status                                                                    | Meaning                                                                  | What to do                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Getting things ready**                                                  | The app checks the engine, recognition, and last areas.                  | Wait.                                                                                                                                                                                                                                                                                                                             |
| **Set up private translation**                                            | The engine is not installed.                                             | Choose **Set up translation**.                                                                                                                                                                                                                                                                                                    |
| **Warming up translation**                                                | The engine is loading or checking its model.                             | Wait; you can start when it is ready.                                                                                                                                                                                                                                                                                             |
| **Waiting for the engine**                                                | The engine is finishing another operation, such as an install or repair. | Wait, then try again.                                                                                                                                                                                                                                                                                                             |
| **Checking files…** (unreleased)                                          | The app is looking for a working engine.                                 | Wait for the check to finish or select **Choose folder**. Repair appears once the download size is known.                                                                                                                                                                                                                         |
| **Couldn’t check the files** or **Couldn’t save the folder** (unreleased) | The app couldn’t finish checking the files or save their location.       | Check that you can access the folder and save settings, then select **Try again**.                                                                                                                                                                                                                                                |
| **Connect drive D:** (unreleased)                                         | The drive with the engine is disconnected.                               | Connect the drive. The app checks again automatically. On a fixed drive, it also checks the same path under a new drive letter. If the drive is gone, select **Repair** on Home.                                                                                                                                                  |
| **Engine folder not found** (unreleased)                                  | The app couldn’t find a verified copy nearby or on another local drive.  | Select **Repair** on Home. The button shows the download size after reusing verified files. Repair uses the saved folder if it can write there, otherwise the default folder. If the location or download changes, review the size and select **Repair** again. If you know where you moved the folder, select **Choose folder**. |
| **Translation needs a repair**                                            | The engine check failed. Your settings are kept.                         | Choose **Check & Repair**. Keep the support code if repair fails.                                                                                                                                                                                                                                                                 |
| **Install the recognition language**                                      | Windows OCR needs the recognition language.                              | Choose **Install recognition language**.                                                                                                                                                                                                                                                                                          |
| **Confirm in the selector…**                                              | The selector is open.                                                    | Confirm or cancel in the selector.                                                                                                                                                                                                                                                                                                |
| **Starting translation**                                                  | The engine warms up for the session.                                     | Wait.                                                                                                                                                                                                                                                                                                                             |
| **Subtitles are live**                                                    | Subtitles are live.                                                      | Choose **Stop translation** to end.                                                                                                                                                                                                                                                                                               |

If a session ends on its own, Home shows **Translation stopped unexpectedly.
Select the subtitle area to start again.** If recognition fails three times in a row, Home shows
**Text recognition is not responding. Return to Home and restart translation.**

### Overlay

**Unreleased — translation island.** Starting from Home or a global shortcut brings the
capture frame and island onto the selected screen while the model loads. After three
seconds, **Loading the translation model…** shows elapsed time. Choose **Cancel** to
dismiss the pending start while the engine finishes warming. **Unreleased.** Cancel
also works while the subtitle reader opens. Reloading Home during
preparation also dismisses the pending start. If startup fails, the
island offers **Exit and repair** for recognition or translation failures. Other interruptions offer **Exit to Home**.
If the island cannot fit outside the subtitle areas, it moves inside, starting
at the upper right and avoiding the translation. If the overlay is visible in
screen captures, text on the island may be read as subtitles.

When translation starts, the island briefly shows the session’s language pair, then
**Waiting for subtitles…** until the first translation. The compact controls show the language pair, the hardware translating (**NPU accelerated**, **GPU accelerated**, or **Running on CPU**), and the median time for the last five translated lines.
The pair is also available while waiting for the first subtitle. Click it to open **Translation languages**.
In the upcoming release, select either language directly on the island to open its searchable list as soon as the session starts, including while finding subtitles or when no area exists. Automatic finding restarts with the new source language. The swap button stays between the two languages.
In the picker, open **From** or **To**, type a name or language tag,
and press Enter to apply the highlighted choice. When both languages are supported
sources, choose **Swap** or select the language on the other side to reverse the pair.
Home remembers the new pair. Sources stay listed even when their recognition language
is not installed. To use one of those sources in the current session, select the
missing language at the bottom of the picker and choose **Install**. In the upcoming
release the picker no longer offers this: install recognition languages under
**Settings → Engine → Recognition languages**. Close the picker with **Close**, Esc, or a click that
moves focus outside the island. Moving the pointer away lets the picker fade. Move the pointer near
the area to bring faded controls back. Waiting and interruption messages stay visible.
When two of the last five lines each took five seconds or more to translate, the island
shows **Translation is slow. Closing other apps helps.** The notice stays while the
controls fade and clears once lines speed up again. On CPU, a slow line is still
translated and shown; the app no longer drops it after five seconds.

The current release shows these messages.

| Overlay shows                   | Meaning                                                                                                                     | What to do                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| A translated line               | The latest subtitle that finished translating.                                                                              | Nothing.                                                                         |
| **Preparing translation…**      | The engine is still warming up or recovering.                                                                               | Wait.                                                                            |
| **Waiting for subtitles…**      | Recognition works, but the areas have shown no text for 15 seconds.                                                         | Check that subtitles are visible on screen. The notice clears when text returns. |
| **Translation engine stopped.** | Engine recovery failed. The app tries again after 30, 60, 120, and then every 300 seconds while subtitles need translation. | Wait, or choose **Exit translation** and use **Check & Repair**.                 |
| **Translation is interrupted.** | Capture or recognition stopped working, or the session ended.                                                               | Choose **Exit translation**, then start again.                                   |

When one translation takes too long or the engine briefly fails, the current
line stays on screen and the app retries that subtitle while it is still
visible. Short gaps and successful retries do not show a notice.

**Unreleased · Engine recovery.** If recovery takes more than a second during translation, the
island shows **Translation engine is recovering…** until the engine recovers or stops.

## How subtitles are handled

- **Order.** Each subtitle is translated once and shown in the order it
  appeared. A new subtitle needs two matching readings before it is accepted,
  so one misread frame does not create a line.
  **Unreleased.** If recognition drops the space between a leading English
  pronoun and `can't`, the two readings still match. `I can` and `I can't`
  remain distinct.
- **Fast dialogue.** New subtitles start translating while the previous one is
  still displayed. Each translation stays visible long enough to read, but no
  longer than its original subtitle was on screen (at most four seconds), so
  the overlay does not fall further and further behind. If translation still
  falls 15 seconds or 32 lines behind, the app skips the waiting lines and
  continues from the current subtitle.
- **Pause and resume.** While the video is paused, the same subtitle is not
  translated again and its translation stays on screen. After you resume, the
  next subtitle is translated normally.
- **Repeated subtitles.** If the same text disappears and then returns, it is
  translated and shown again. Two identical lines with no blank between them
  count as one subtitle. Changes in case, spacing, or final punctuation do not
  create a new subtitle; a changed word, number, or character does.
  **Unreleased.** Spaces and most punctuation inside a line do not either, and a
  garbled reading no longer replaces a good line unless it stays for a second.
- **Screen changes.** Moving or resizing the video does not move a drawn area;
  drag it to the new place or remove it. With one area, Meowcal Sub can offer the
  new place (unreleased, see above). Found areas are dropped and found again.
  Each area is read on its own, so a quiet area does not clear another
  area's line.
- **Credits and signs.** Text inside a subtitle area, including watermarks and
  names in the credits, can be translated. Remove an area that picks up other text
  with **×**, or narrow it.
- **Unreleased · watermark beside the subtitles.** A watermark, sign or speaker
  name can appear in translations until it stays put for about 20 seconds
  while at least four different lines come and go beside it. After that,
  Meowcal Sub leaves it out even if it fades out and returns on the other
  side within 15 seconds. A channel name in the dialogue is translated as usual.

## When something does not look right

| Symptom                                                                                               | Check first                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home says the recognition language is missing                                                         | Windows OCR is active, for example when the Korean pack is unavailable or you select **Compatibility** or **Windows OCR**. Install the Windows OCR language for the original subtitles, not the target language.                                                           |
| Home offers **Check & Repair**                                                                        | Use that action to check and restore the managed engine. Keep the displayed support code if repair fails. **Unreleased:** when a repair fails, the window says what to do next, and **Report this problem** opens the feedback form.                                       |
| Setup reports `ENGINE_INCOMPATIBLE` or `ENGINE_DISK_SPACE`                                            | Check the Windows 10 22H2 or Windows 11, 8 GiB system-RAM, and 3 GiB free-installation-space requirements above. A missing architecture/runtime or unsupported installation path can also produce an incompatibility error; include the exact support message in a report. |
| **Unreleased.** Setup says which requirement is missing                                               | Follow the message. After you update Windows or free up space on the installation drive, choose **Try again**. If the PC does not have enough memory, use another PC.                                                                                                      |
| **Unreleased.** Setup could not download the model                                                    | Check your connection and choose **Try again**. If Setup says that the network may need you to sign in, open any website in your browser and sign in first. If a source could not provide the file, wait or switch to another network.                                     |
| **Unreleased.** Setup reports `ENGINE_FILE_IN_USE`                                                    | Another program, usually security software, is using a file that Setup needs. Wait a minute, then choose **Try again**.                                                                                                                                                    |
| **Unreleased.** Setup reports `ENGINE_START_FAILED`, `ENGINE_START_TIMEOUT` or `CORE_STDOUT_EOF`      | Choose **Try again**. If it fails again, restart the PC. If it still fails, choose **Copy details** and include them in a report.                                                                                                                                          |
| Text is missing or misread                                                                            | Check that the area is aligned, visible, contains every subtitle line, and excludes player controls and the overlay. Try clearer, larger source subtitles, or the other **Text recognition** engine.                                                                       |
| Readable non-subtitle text is ignored                                                                 | Normal mode filters for subtitle-like text. Turn on **Translate any text** only when that is your intended use. It does not improve recognition itself.                                                                                                                    |
| Meowcal Sub does not find the subtitles, or finds other text                                          | Choose **Add a subtitle area** on the island and drag across the subtitles. Remove unwanted areas with **×**; a removed place is left alone. Check that **Original subtitles** matches the language on screen.                                                             |
| The same line is translated twice                                                                     | The subtitle disappeared briefly, or recognition returned an empty frame, between two readings. Keep the area tight around the subtitles.                                                                                                                                  |
| Translations come out garbled, or the PC stalls while the engine runs                                 | Choose **Profile → Compatibility**, or turn on **Engine → CPU compatibility mode** (unreleased). The engine restarts on CPU. Include the support code and your GPU and driver version in a report.                                                                         |
| Translation feels slow or lags behind                                                                 | Allow for the initial warm-up. Close CPU- or memory-heavy apps; on a busy PC CPU translation can slow down sharply. Keep the area small.                                                                                                                                   |
| Video capture is blank or incomplete                                                                  | Protected content or a player's display mode may not be capturable. Home can show **Compatibility capture · Protected video may not be read**. Test with a non-protected local clip in a normal window; this app is not a capture-protection bypass.                       |
| The app says it is up to date                                                                         | Check the installed version against the application release, not a `core-v...` runtime tag. A merged code change is not necessarily a released update.                                                                                                                     |
| For update checks, open **Settings → About → Check for updates**                                      |
| (**Settings → Engine and updates** in released versions).                                             |
| If you installed Meowcal Sub from the MSI package, the first in-app update                            |
| asks Windows twice, right after you start it: to remove the old                                       |
| version, then for permission to install. Later updates don't ask.                                     |
| The unreleased version says so beside the update.                                                     |
| In the unreleased version, available updates show a **New** badge and a prominent action in Settings. |
| Automatic checks occur at startup at most once per day. Checking does not                             |
| itself download an application update; **Download and install** does in the                           |
| GitHub installer edition. When the installer finishes, the new version opens                          |
| the window the way you left it: in front if it was in front, otherwise behind                         |
| other windows, minimized or in the tray.                                                              |

**Unreleased.** With automatic checks on, Meowcal Sub checks again after
24 hours, even in the tray. If the PC was asleep, it checks after waking. If the
network is not ready yet, it tries again shortly.
About remembers an available update across restarts. **Download and install**
checks again before downloading a remembered update. Turning automatic checks
off keeps the update visible. If the engine is being repaired or updated,
wait for it to finish, then select **Retry installation**.

In the unreleased version, a download that the network cuts off keeps the part
it already has. Choose **Continue download** to go on from there. The part is
kept until you close Meowcal Sub.

**Unreleased.** If an update fails, Settings names the step and offers a retry.
If signature verification fails, the app discards the package. Check for updates
again. If the installer cannot start, **Retry installation** downloads and verifies
the package again. If restart fails, the update may already be installed. Quit
Meowcal Sub and reopen it.

The Microsoft Store edition uses the same automatic and manual
checks. When the Store has an update for your installation, select **Open
Microsoft Store** to install it there.

The portable ZIP checks only for an official ZIP for the same architecture. Choose
**Download portable ZIP**, extract it into a new folder, quit Meowcal Sub from its
tray icon, and open the new copy. While the old copy runs, opening the new one
only shows the old window. The ZIP does not run an installer or replace the
running copy.

Available GitHub updates show up to three formatted highlights
under **New in** and the new version number (for example **New in 0.18.0**),
right below the update in About, without a separate scroll box. **Full release notes ↗**
opens that version's complete GitHub release in your browser. The link remains
available when the update has no summary.

**More about this update** opens additional highlights or fixes
when the update includes them. Inline emphasis and code are formatted in the
app. The Download and install action is unchanged.

## Usage statistics

Nothing is shared until you turn it on. From v0.20.1, the last page of Setup asks
whether you want to help, with two buttons, **Sure** and **No thanks**. Either one
finishes Setup, and **Details** shows what would be sent before you choose.

If you close Setup without choosing, or an earlier version recorded that you do
not share, Home asks once more with a small card. Choose **Turn on**, or close the
card to keep sharing off. The card appears in one run of the app only, and no
later version asks again.

**Unreleased · if you already share.** Home shows one line when the statistics gain
something. **Details** says what it is and why, and can turn sharing off. Choose
**Agree** to include it. Until you do, the line stays and the app keeps sending only
what you agreed to before. The line waits while Home has an introduction or the theme
notice to show.

**Unreleased · later changes.** Once you turn sharing on in the next release, or choose
**Agree**, Home announces a later change to these anonymous statistics before it takes
effect, and you can turn sharing off right there. This covers only counts, times and
settings. Subtitle text, screenshots, video titles and anything that identifies you or
your device would need your separate consent.

Use **Settings → Privacy** to change your choice at any time. A disabled switch
means this build cannot send statistics, as in v0.20.0.

Choose **Usage details** in Settings → Privacy, or **Details** in Setup or on the
Home card, to see what is sent and how it is stored. Opening the details
does not change your choice. The technical format is in the
[schema](../services/feedback/USAGE_SCHEMA.md).
Sharing helps us decide which languages and readers to improve. At most once
every 24 hours, the app sends counts of completed translation sessions started
after you opted in. We exclude internal tests and sessions that started before
your choice, even if you turn sharing off and back on.

Sharing and the log level are separate choices, and neither changes the other.
In v0.18.2 and earlier, sessions completed with logging **Off** do not count. In
the next release they count too, with the same fields as other sessions. The app
keeps these counts in memory only and writes no session record. When you close the
app, counts it has not sent yet are lost, so with logging **Off** the statistics
miss some sessions.

Counts are grouped by app version, processor type, language pair, recognition
profile and how it was selected, reader used, translation processor and the
first reason for switching readers. Each session counts once, grouped by its
typical delay from capture to translation. There is a separate count for
sessions without timing.

Only six kinds of problems during translation are counted. These are failed
captures, display changes, recognition failures, translation failures,
translation timeouts and failed overlay updates. If a session has three
timeouts, it counts once for timeouts. It can also count once for each other
problem. We send no error messages, file paths or download history.

The summary has a format version and a random number
to prevent a retry from being counted twice. It has no installation identifier,
personal information, subtitles, translations, screenshots or log files.

If you turn sharing on in v0.20.1 or later, the summary also has the UTC report date
and whether the report, and each kind of problem, is the first that day or month.
The totals only estimate active devices. A missed report lowers them.
Reinstalling, clearing the app's data or turning sharing back on raises them.

**Unreleased · subtitle lines and theme.** If you turn sharing on in the next
release, or choose **Agree** on Home, the summary also counts subtitle lines and names
the theme in use. We use the lines to miss fewer of them and to make translation faster
and more accurate, and the theme to refine the current themes and make better ones.

- **Lines.** How many lines were translated, how many a retry recovered and how
  many were missed: the translation timed out, failed, fell too far behind or was
  not ready. A line counts once, by how it ended. The summary also says how many
  sessions missed a line. Sessions with **Translate any text** on count no lines.
- **Theme.** Which of the three themes is in use, and whether it is the default,
  your choice or the look you had before an update.

Turning sharing off cancels pending sends. It leaves local records available
for feedback until they expire after seven days. The service discards the
request body, stores no IP address in the statistics database, keeps the retry number for eight days and
keeps totals long term. Daily totals in the earlier format stay for 13 months. Turning sharing off cannot recall counts
the service already received.

## Logs and diagnostics

With logging enabled, the app writes one session log per launch and removes
`.log` files older than seven days at startup.

**In the next release, two limits cover everything saved here:** session logs,
runtime records and Verbose evidence.

- **Age:** files older than seven days are deleted.
- **Size:** if all of them together exceed **1 GiB**, the oldest are deleted
  first, even when they are newer than seven days.

The app checks both limits at startup and about every 10 minutes while it runs,
also with logging **Off**. It deletes only files it created. It keeps the log in
use, and tries a locked file again at the next check. If you add a file of your
own to an evidence record, the app keeps that whole record. To keep evidence
longer, copy it to another folder.

**Settings → Logs** offers three levels:

- **Off** stops new diagnostic events and capture evidence after settings load.
- **Basic** (default) records operational diagnostics, without capture images or
  subtitle text.
- **Verbose** also saves the original captured region, actual OCR input PNGs,
  raw OCR text and geometry, and source/translated text locally. Selecting it is
  explicit consent to retain screen content that can be private. No upload occurs.
  In the next release, the app saves this evidence in the background. If the
  writer is busy, it skips an evidence record rather than delaying subtitles.

Session files use `meowcal-sub_<dev|prod>_<date>_<time>_<pid>.log` and mark each
entry `[dev]` or `[prod]`. The installed direct app uses
`%APPDATA%\com.meowcal.sub\logs`; paste that path into File Explorer.
Verbose evidence lives in `logs\verbose`, capped at **1 GiB**, about half an
hour of normal playback. When a frame is identical to the previous one,
the app saves only the text record (marked `imageUnchanged`) instead of the same
PNG again, so a still screen lasts much longer. Before each new evidence
record, the app removes its oldest complete or partial records as needed. It does not delete unrelated files. A record larger than the
cap, a writer lock held for more than two seconds, an unexpected file, or a write failure skips evidence without
stopping translation. In v0.18.2 and earlier, Verbose evidence has no age
expiry. Turning Verbose off stops new evidence but does not erase existing
records at once. Remove the `verbose` folder if you want its private contents
gone sooner. Review files before sharing them.
Saving PNGs can slow capture and uses up to about 1 GB of disk space; turn
Verbose on while tracking down a problem or reporting a bug.

Default logs record timings, character counts, queue depth, engine state,
support codes, and error codes. They are designed to omit subtitle text and
translations. Still read a log before you share it.

**Unreleased · runtime record.** For each translation session, the app also
saves one small file beside the logs, named
`meowcal-sub_<dev|prod>_<date>_<time>_<pid>_s<session>.runtime.json`. The app
deletes these files together with old logs. The record holds
only codes and numbers:

- the app and engine versions, how the app was installed, the processor type and
  the Windows build;
- your recognition profile, who chose it, and which reader was requested, used
  and replaced;
- the subtitle and translation languages, the translation hardware and model,
  and why that hardware ran;
- how many times each support code failed a stage, the typical delay of the last
  five subtitles, and the session length.

It never holds subtitle text, translations, screenshots, window titles, file
paths, account names or machine identifiers. With logging **Off**, the app keeps
the current session's record in memory and writes no file. Choosing **Off** also
deletes the record files this run saved. The full record leaves your PC only if you send
it in feedback. Optional [usage statistics](#usage-statistics) are counted from
these records.

Two diagnostics can expose screen content, so use them only for local
investigation:

- **Settings → Logs → Developer options → Developer mode → Show subtitle
  diagnostics** adds recognition details beside the live subtitles. Screenshots
  taken while it is on show that detail.
- The environment variable `MEOWCAL_BAND_LOG` writes a local JSONL file of
  subtitle-area decisions without text. Adding `MEOWCAL_BAND_LOG_TEXT=1`
  records the **verbatim recognized text** as well. Never publish those files.

## Report a problem safely

In v0.14.0, open **Feedback** in the main title bar or **Report error** beside
an error. Check the public preview before you send. Anyone can see the title and
description on GitHub. The app and Windows versions are added to the public
issue unless you clear **Include app and Windows version**. Remove anything you
want to keep private.

The app encrypts the screenshots, subtitles, and other diagnostics you choose
to send. Only maintainers can open them. The service deletes its encrypted
copy 30 days after the issue closes.
You can send written feedback even with logging off. Opening the form does not
change your log level. If sending fails, the app keeps your draft.

In the older encrypted form, the public issue shows only the report type,
app version, and report number. The title and description of old reports are
not republished when you update.

**Unreleased.** Choose a feedback type, enter an issue title, and write the body in Markdown. Paste a screenshot into the body or drop it there. The public preview shows where it will appear on GitHub. Remove it from the preview or delete its Markdown reference to leave it out. Public screenshots and image attachments are shared as static PNGs with the original metadata removed. In a narrow window, switch between **Write** and **Preview**.

Choose **Add attachment** or drop a file. Attachments start with **Encrypt** on. Turn it off to make that file downloadable by anyone. Selected diagnostics are always encrypted for maintainers. You can share up to 8 public files, including inline screenshots, at most 10 MiB each and 20 MiB in total. The encrypted archive can hold up to 64 selected items and must fit in 16 MiB.

**Include app and Windows version** is on by default and adds both to the public issue; clear it to leave it out. Choose **Post to GitHub** or press Ctrl+Enter. Check the counts in the confirmation dialog, then choose **Post**. The app checks the 65,536-character limit after expanding public links and adding the attachment list and footer. If the issue is too long, shorten the body or remove public files. If the app reports that an earlier upload expired or does not match, choose **Try again**. After posting, choose **Open** to view the issue or **Copy link** to share it.

**Unreleased · background posting.** After you choose **Post**, the app keeps trying for about 18 minutes if the connection drops or the service is busy. Choose **Post in background** to close the form and go on using the app. A message tells you when the issue is posted, or that it could not be posted: choose **View** to see the issue link or to try again. Trying again never posts the same report twice; if you change the report first, the app posts it as a new issue. If you close the form before you choose **Post**, the text and files are cleared.

If you quit the app before a report is posted, the app goes on with it the next time it starts. Until then, it keeps that report on this computer, protected for your Windows account, for up to seven days. It deletes the copy once the report is posted. To stop, open **My feedback** and choose **Cancel posting**.

**Unreleased · runtime record.** Under **Suggested diagnostics**, **Runtime
diagnostics** lists the record of your latest translation session in plain words
before you send anything. It is selected by default. Clear the box to leave it
out; then it is not sent. When you send it, it goes into the encrypted archive
only. The public issue shows only the count of encrypted items, never the record.
The [schema](schemas/runtime-diagnostics.v1.schema.json) lists every field.

**Unreleased.** In the feedback header, choose **My feedback** to see up to 100 issues you posted from this app profile on this computer. The list stores only the issue number, title, type and posting date. Choose **Open** or **Copy link** to revisit or share an issue. **Remove from list** removes the record from this computer and leaves the issue on GitHub.

1. Note the app version (**Settings → About**), Windows build
   (`winver`), and whether the PC is x64 or ARM64.
2. Note the source and target languages, the **Profile**, and the
   **Text recognition** engine.
3. Copy the support code if Home or Settings shows one.
4. Write the steps that reproduce the problem with a video you can describe
   without sharing it.
5. If a log helps, copy only the relevant lines and remove any text you do not
   want to share.

Use the [issue chooser](https://github.com/PeterShanxin/Meowcal-Sub/issues/new/choose).
Do not post captured subtitle text, screenshots of what you were watching, API
keys, or raw logs containing them. A screenshot of the overlay's own controls is
fine. Report vulnerabilities privately using [SECURITY.md](../SECURITY.md).

To recover from a stuck state, try these in order: **Stop translation** or
**Exit translation**; **Check & Repair**; restart the app; choose
**Profile → Compatibility**.

## Frequently asked questions

### Can it create subtitles for a video that has none?

No. This app reads screen text with OCR; it does not transcribe audio.
For subtitle-file search and playback-aligned sessions, see
[Meowcal Sub 2](https://github.com/PeterShanxin/Meowcal-Sub-2), a separate project.

### Does it work offline?

OCR and translation can run offline after the local engine is installed, and
after the Windows recognition language is installed when Windows OCR is used.
Setup, repair downloads, subtitle reader packs you choose to download, missing Windows language components, and update
checks/downloads use the network. So do feedback reports you send and optional
[usage statistics](#usage-statistics). Your video service has its own connectivity
requirements.

### How does GPU support differ by architecture?

With a Core that supports calibration, Automatic checks short translations
during setup and saves the result. A compatible Snapdragon PC with an existing
installation may offer a small optional runtime at Start. Choose **Download and
translate** to install and calibrate it, or **Skip and translate** to use the
installed engine immediately. To revisit the choice, open **Settings → Engine
and updates → Automatic acceleration**. Compatibility runs translation on CPU.
The current release pin determines which controls appear.

**Unreleased — acceleration results.** After **Recalibrate** or **Download acceleration** in **Settings → Engine**, **Automatic acceleration** shows the active processor and, when measured, the time for one sample line. If a step fails, the alert offers **Check & Repair**. If you chose **Download and translate**, translation can still start. Select **Stop and repair** to check the component.

**Unreleased — offer after an upgrade.** If an update arrives without the
optional runtime on a compatible Snapdragon PC, Start offers it once more for
that version. The app log records whether the PC qualified, whether the offer
appeared, and which backend calibration chose.

**Unreleased — progress at Start.** When Automatic needs to compare translation
options, Home shows which option it is testing. With the upcoming Core update,
the log lists each trial's load time, latency and resource use, and the total
calibration time, or says when Automatic used a saved choice.

**Unreleased — Automatic calibration.** After the Core update, Automatic
repeats calibration once. Later Core updates keep the result unless they change
what was measured. If the NPU meets the limit below, Automatic picks it without
testing the other options. Otherwise it prefers options that translate both
test lines within 400 ms each. Among those it favors lower CPU use, then lower memory
use. If none qualify, it picks the fastest option. Live subtitles can take
longer than 400 ms and still appear.

Earlier Core packages use the following GPU rules.

**ARM64:** Adreno acceleration is gated to validated hardware/driver combinations.
Other configurations take the CPU policy. A GPU readiness timeout can trigger
one CPU retry within the existing startup deadline.

**x64:** the shipped runtime uses Vulkan on a discrete GPU. A PC with only an
integrated GPU, or none, runs the engine on CPU: the one integrated GPU that was
measured was slower than the CPU. A GPU readiness timeout or a failed sample
translation triggers one CPU retry within the existing startup deadline. A
discrete GPU without a working Vulkan driver can still run on CPU while the
app shows GPU.

**Unreleased.** On both architectures, **Settings → Engine → CPU compatibility mode**
turns off hardware acceleration for translation and text detection. Changing
it restarts the engine. Translation can be slower on the CPU.

Both paths require the system RAM listed above. See
[Core performance evidence](CORE_PERFORMANCE.md) for scoped measurements, not
a universal latency promise or a prediction for every machine.

### Can it translate web pages or slides?

**Translate any text** in Settings relaxes the subtitle-specific filter for
readable text in the selected region. It is off by default. Recognition still
depends on text clarity, language support, and screen-capture availability.

### Do I need another Meow app?

No. Meowcal Sub uses its packaged, pinned [Meowcal Core](../core/README.md)
runtime. MeowWatch is for watching together; Sub 2 has a separate subtitle
workflow. Neither is required to run Sub 1.
