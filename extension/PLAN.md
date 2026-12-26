# Plan: the extension as a second entrance to Meowcal Sub

**Verdict: worth building.** The extension takes the picture, and the Core that
is already on the computer reads and translates it. A prototype does this in
Chromium on Windows and Linux with the real Core reader. The first version should come with the
desktop installer, not with an installer of its own.

## 1. Starting Core from the browser

Use [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).
The browser starts a registered program and exchanges JSON with it.

- An extension cannot install that program. The program's own installer writes a
  small manifest and one registry key per browser. Chrome and
  [Edge](https://learn.microsoft.com/microsoft-edge/extensions/developer-guide/native-messaging)
  give the extension different IDs, so the manifest has to list both.
- One message to the program may have 64 MiB. One picture of the subtitle area
  is about 1.4 MB. Answers may have 1 MB and need a few hundred bytes.
- Core keeps its protocol. A small program (`host/`) translates between the two
  and starts one Core to read and one to translate, as the desktop app does.

## 2. First installation

| Step                      | Clicks                                         |
| ------------------------- | ---------------------------------------------- |
| Add the extension         | 2                                              |
| Open it, choose the link  | 2, then the download                           |
| Run the desktop installer | About 5, plus 2 while Windows warns about it   |
| First setup               | About 5, including the model terms and 1.13 GB |

An installer with only Core would not be smaller: Core is 129 MB of the 131 MB
in the x64 installer. Users of the desktop app only add the extension.

## 3. Taking the picture

| Way                                                                                                             | Permission warning                              | Measured in the cloud           | Limits                                                            |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------- | ----------------------------------------------------------------- |
| Draw the `<video>` on a canvas                                                                                  | None                                            | 27 ms from picture to program   | Not for a video that another address serves without permission    |
| [`tabCapture`](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)                           | "Read and change all your data on all websites" | 30 pictures a second, 59 ms old | Also sees our own translation, and only as sharp as on the screen |
| [`captureVisibleTab`](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab) | None with `activeTab`                           | 14 to 18 ms                     | Two pictures a second                                             |
| `getDisplayMedia`                                                                                               | A window chooser each time                      | Not tried                       | The user has to choose the tab again for every session            |

Use the canvas first. It has no warning, the full resolution, and no picture of
our own text. Offer `tabCapture` later, as an optional permission, for embedded
players. Encrypted video is refused, as on the desktop.

**Choosing the area:** the user draws a box on the video. The box is stored as
shares of the picture, so it survives full screen and another window size. Before
that, the lower third is read.

## 4. One copy of the model

Core already shares it. Each app has its own folder, and equal model files are
[hard links](../docs/adr/0005-client-partitioned-core-storage.md): one copy on
the disk, which goes away with its last link.

|                                  | One shared copy                            | A copy each              |
| -------------------------------- | ------------------------------------------ | ------------------------ |
| Disk                             | 1.13 GB                                    | 2.26 GB                  |
| Remove one app                   | The other keeps its link                   | The other keeps its file |
| A damaged file                   | Affects both. The first repair serves both | Affects one              |
| Who counts the users             | The file system                            | Nobody has to            |
| Microsoft Store or another drive | Falls back to a copy                       | The same                 |

**Recommendation: share.** In the first version the extension uses the desktop
app's own folder, because both come from one installer. Core allows that today:
two running Cores hold a shared lock. That needs no Core change. Installing and
repairing need the folder alone, so the desktop app has to ask the user to stop
the extension first, instead of failing after ten seconds.

**Removing the extension** cannot reach a local program. The browser only offers
[a web page to open afterwards](https://developer.chrome.com/docs/extensions/reference/api/runtime#method-setUninstallURL).
In this version nothing is left behind, because every local file belongs to the
desktop app. **Removing the desktop app** also removes the connection. The
extension then says what is missing and links to the download.

A separate installer for extension users would need its own Core client name and
its own entry in the Windows list of apps. Without that entry, 1.13 GB would stay
with nobody to delete it.

## 5. What the desktop app has to change

None of this is in the prototype. Line counts are estimates.

| Change                                                             | Size                              |
| ------------------------------------------------------------------ | --------------------------------- |
| Put the program into the installer and build it                    | 25 to 45 lines                    |
| Register it for Chrome and Edge, remove it on uninstall            | 15 to 25 lines                    |
| Stop it before an update, because a running program locks its file | 10 to 20 lines                    |
| Installer tests                                                    | 30 to 50 lines                    |
| Tell the program where the user moved the model                    | 20 to 40 lines                    |
| Say that the extension is in use before a repair or a new download | 15 to 30 lines                    |
| Share prompts, checks, and text cleaning in one crate              | About 1,100 moved, 80 to 150 new  |
| The `.msi`, or leave it without the extension                      | 25 to 40 lines                    |
| Later, for a separate installer: a third client name in Core       | 60 to 90 lines and a Core release |

- **Microsoft Store version:** Windows hides
  [the registry of a packaged app](https://learn.microsoft.com/windows/msix/desktop/flexible-virtualization)
  from the browser, and Microsoft grants the way around it only in special
  cases. Leave it out of the first version.
- **Memory:** the desktop app and the extension each load the model when both
  translate. On the measured computers that is 0.1 to 1.5 GB of memory each, and
  1.3 GB of graphics memory with a GPU. Sharing one running engine is a later
  step.
- **Open work nearby:** first setup (#646, #647, #650 to #655, #657, #658), the
  reader (#638, #663), and packaging (#661, #662). Installer changes should wait
  for them.

## 6. Recommending the desktop app

Loom's [download page](https://www.atlassian.com/software/loom/download) gives
each recorder one line on what it is for, and its
[help](https://support.atlassian.com/loom/kb/why-cant-i-record-certain-websites-or-dropdowns-chrome-extension/)
names the desktop app where the extension cannot go on. The popup does the same:
one line at the bottom, and a mention where a video cannot be read. Nothing
appears over the video. The desktop app should link back from its Home page.

## 7. Speed

1178 × 230 pixels, 35 subtitles over a moving scene, on two rented computers with
four cores each. Windows runs the released Core 0.3.7, Linux the same version
built from source. The reader has two threads, as in the desktop app when the CPU
translates.

| Median / 95 % in ms                             |   Windows |     Linux |
| ----------------------------------------------- | --------: | --------: |
| Subtitle appears until its translation is shown | 350 / 500 | 467 / 733 |
| of that, browser to program                     |   27 / 30 |   34 / 42 |
| of that, Core reads the picture                 | 190 / 234 | 321 / 385 |
| Core reads the same pictures without a browser  | 190 / 248 | 332 / 373 |

**The translation here is a stand-in that answers at once.** Core's translation
needs Windows and a model. On two real computers it needs a median of
[55 to 61 ms on a GPU, 194 to 240 ms on a CPU](../docs/evidence/2026-12-18-nuc-core.md),
and [about 220 ms on an NPU](../docs/evidence/2026-12-17-core-readiness-and-memory.md).
Those times come on top. The rest of the first row is waiting for the next
picture and for the one before it.

## 8. The first version

1. The program ships with the desktop installer, for Chrome and Edge.
2. It reads subtitles in the picture and page subtitles where they exist, with a
   box to choose the area.
3. It uses the desktop app's prompts and checks.
4. Names, embedded players, and the Store version come later.
