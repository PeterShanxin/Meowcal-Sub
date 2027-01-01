// English copy for the product site. content.zh-CN.mjs mirrors this structure.
//
// Text supports **bold** and [label](target). A target starting with "@" names
// another page of this site in the same language: @sub1 or @sub2.

const SUB1_REPO = "https://github.com/PeterShanxin/Meowcal-Sub";
const SUB2_REPO = "https://github.com/PeterShanxin/Meowcal-Sub-2";

export default {
  lang: "en",
  ogLocale: "en_US",
  languageName: "English",
  skipLink: "Skip to content",
  navLabel: "Products",
  languageShort: "EN",
  languageLabel: "Language",
  source: "GitHub",
  downloadLabel: "Download for Windows",
  contentsLabel: "On this page",
  howLabel: "How it works",
  footer: {
    links: [
      { label: "Meowcal Sub source", href: SUB1_REPO },
      { label: "Meowcal Sub 2 source", href: SUB2_REPO },
      { label: "Name and logo use", href: `${SUB1_REPO}/blob/main/TRADEMARKS.md` },
      { label: "Report a problem", href: "@issues" },
    ],
  },

  sub1: {
    title: "Meowcal Sub – Translate on-screen subtitles locally on Windows",
    description:
      "Meowcal Sub reads the subtitles already on your screen and translates them on your PC. Free, open-source OCR and AI translation for Windows 10 22H2 and Windows 11 on x64 and ARM64.",
    name: "Meowcal Sub",
    navName: "Meowcal Sub",
    // Reads “Your multilingual subtitle translator”; the words pass once in
    // place of its first line.
    tagline: {
      rest: "Your multilingual ",
      words: [
        "Your J-drama",
        "Your K-drama",
        "Your telenovela",
        "Your anime",
        "Your lecture",
        "Your livestream",
      ],
      fixed: "subtitle translator",
    },
    // Ends with “Free, no ads.”; the words take turns in its place.
    promise: {
      text: "Draw a box around the subtitles and read them in your language. Runs on your PC, so it stays private. ",
      words: ["Free.", "No ads."],
      end: "Free, no ads.",
    },
    actions: {
      x64: { label: "Download x64", hint: "Intel or AMD PC" },
      arm64: { label: "Download ARM64", hint: "Snapdragon or other ARM PC" },
      warning:
        "If Windows shows a warning, choose **More info**, then **Run anyway**. [Why it appears](#windows-warning)",
      store: {
        prefix: "Or get it from",
        label: "Microsoft Store",
        suffix: "",
        hint: "No warning, automatic updates",
        note: {
          text: "Microsoft reviews each update, so this version can be a little behind GitHub",
          label: "About the Store version",
        },
      },
      meta: "Version {version} · Windows 10 22H2 and 11 public beta · Free and open source under AGPL-3.0-only",
      links: [
        {
          label: "Translation model terms",
          href: `${SUB1_REPO}/blob/main/LICENSE-NOTICE.md#separately-downloaded-translation-model`,
        },
        { label: "Release notes and all files", href: "{notes}" },
        { label: "User guide", href: `${SUB1_REPO}/blob/main/docs/USAGE.md` },
        { label: "Source code", href: SUB1_REPO },
      ],
    },
    scene: {
      alt: "A film scene with a foreign subtitle inside the selected area. The floating overlay below it shows the English translation “The sea is quiet. We still have time.”",
      from: ["Japanese", "Korean", "Spanish", "Japanese", "French", "Chinese"],
      to: "English",
      lines: [
        "海は静かだ。まだ時間はある。",
        "바다가 고요해. 아직 시간이 있어.",
        "El mar está en calma. Aún hay tiempo.",
        "静かな海だね。まだ間に合うよ。",
        "La mer est calme. On a encore le temps.",
        "海面很平静，我们还有时间。",
      ],
      line: "The sea is quiet. We still have time.",
    },
    sections: [
      {
        type: "film",
        id: "how-it-works",
        heading: "Up and running in three steps",
        items: [
          {
            title: "Set up",
            body: "Open the app and follow the setup. It downloads the translation engine for you.",
            art: "box",
          },
          {
            title: "Select the subtitles",
            body: "Draw a box around the subtitles, not the whole video.",
            image: "sub1-selection",
            alt: "The subtitle-area selector with a box drawn around a subtitle, and the Confirm and start, Redraw, Save and exit, and Exit buttons.",
          },
          {
            title: "Watch",
            body: "The translation floats over your video. No switching windows.",
            art: "sofa",
          },
        ],
        fold: {
          label: "Detailed steps",
          points: [
            {
              title: "Set up",
              body: "Open the app and follow the setup, which downloads and tests the local translation engine. Then choose the language of the original subtitles and the one you want to read.",
            },
            {
              title: "Select the subtitles",
              body: "Move the app window onto the screen that plays the video and choose **Select subtitle area**. Draw a box around the original subtitles, not the whole video. Then choose **Confirm and start**.",
            },
            {
              title: "Watch",
              body: "Read the translation in the floating overlay. **Subtitle style** sets the text size, a Dark or Light background and its opacity. Choose **Exit translation** or **Stop translation** when you are done.",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "languages",
        heading: "Reads subtitles in 22 languages",
        body: "And translates them into any of 36. No subtitle file needed.",
        birds: {
          heard: ["もう行く？", "벌써 가?", "这就走？", "Tu pars ?", "¿Ya te vas?", "Già vai?"],
          told: "Leaving?",
          alt: "Two birds. One speaks another language and the other says the same in English.",
        },
        fold: {
          label: "Supported languages",
          paragraphs: [
            "**Ready to use:** Simplified and Traditional Chinese, Japanese, English, Spanish, French, German, Czech, Dutch, Filipino, Indonesian, Italian, Malay, Polish and Portuguese.",
            "**Ready once you download the reader pack during setup:** Korean, Kazakh, Mongolian, Russian, Ukrainian, Tamil and Thai.",
            `The built-in PP-OCRv6 recognizer reads the subtitles, or Windows OCR if you choose it, and Tencent HY-MT translates them on your PC. Quality varies by language pair. The [user guide](${SUB1_REPO}/blob/main/docs/USAGE.md) lists all 36 translation languages.`,
          ],
        },
      },
      {
        type: "feature",
        id: "privacy",
        heading: "Your screen stays on your PC",
        body: "By default, everything is read and translated right there. No account or API key needed.",
        art: "sleep",
        fold: {
          label: "Privacy details",
          points: [
            {
              title: "Local by default",
              body: "Screen capture, OCR, and translation run on your PC. Optional cloud AI name recognition (Beta) is off by default. If you enable it with your own key, recent recognized text goes to your chosen provider. With Translate any text on, this can include non-subtitle text.",
            },
            {
              title: "Online only when needed",
              body: "For setup downloads, updates, feedback you send, optional usage statistics on eligible versions, or cloud AI name recognition you enable.",
            },
            {
              title: "Optional usage statistics",
              body: "Sharing usage statistics is optional and requires your explicit choice. Version 0.20.0 does not send usage statistics. Starting with 0.20.1, Setup or Home asks once where appropriate; existing off choices remain off unless you turn sharing on. No subtitle text, translations or screenshots are sent.",
            },
          ],
          note: "After setup, OCR and translation run on your PC. Optional cloud AI name recognition sends recent recognized text, not video or screenshots. For offline viewing, download the video too. Default logs contain operational details such as timings and support codes; the optional Verbose setting also saves captures and subtitle text locally.",
          columns: [
            {
              title: "Stays on your PC",
              items: [
                "Capture of the selected region",
                "Text recognition (OCR)",
                "Translation inference",
                "The floating overlay",
                {
                  summary: "Session records",
                  details: [
                    "The app deletes records older than seven days at startup. Only completed sessions started during the current sharing period count toward usage statistics. In v0.18.2 and earlier, sessions with logging off do not count. From v0.19.0 they count from memory only: the app saves no session record and discards unsent counts when you close it.",
                  ],
                },
              ],
            },
            {
              title: "Uses the network",
              items: [
                "Engine and model downloads for setup or repair, and subtitle readers you choose to install",
                "Windows recognition-language installation when needed",
                "Application update checks and downloads",
                {
                  summary: "Feedback you choose to send",
                  details: [
                    "Before sending feedback, the app shows what anyone can see on GitHub. Only maintainers can open encrypted diagnostics. The service deletes its encrypted copy 30 days after the issue closes.",
                  ],
                },
                {
                  summary: "Cloud AI name recognition (Beta), off by default where available",
                  details: [
                    "Only if you turn on **Improve name recognition with cloud AI** (beta) and save your own API key. While it is on, recent subtitle lines go to the provider you chose, under that provider's terms and billing. With **Translate any text** on, that is any text read in the selected region. The key stays in Windows Credential Manager.",
                  ],
                },
                {
                  summary: "Usage statistics",
                  details: [
                    "Nothing is shared until you turn it on. From v0.20.1, Setup asks on its last page, and if you updated without sharing, Home asks once more. If you already share, the app keeps sending only what you agreed to. Version 0.20.0 does not send usage statistics. Choose **Usage details** in **Settings → Privacy** to review what is sent. Turning off sharing cancels pending sends. Counts already received cannot be withdrawn.",
                    `To help prioritize language support and fixes, the app sends [session counts](${SUB1_REPO}/blob/main/docs/USAGE.md#usage-statistics) at most once every 24 hours. These cover language pairs, readers, hardware, delays and six types of problems. If you turn sharing on in v0.20.1 or later, the report date and whether it is the first that day or month help estimate active devices. Summaries exclude subtitles, translations, screenshots, logs, personal details and device or installation IDs.`,
                    "The service uses your IP address to limit requests, discards the summary body and does not store IP addresses in the statistics database. It keeps a random ID per summary for eight days to avoid counting retries twice, totals long term, and daily totals in the earlier format for 13 months.",
                    "The proposed update estimates active reporting installations and those affected by errors from first-report and first-error markers by UTC day and month, without an installation identifier. Reinstalling, re-enabling or missed reports can change the estimates. New aggregate totals are kept long term. Prior monthly counting keys, if any, expire under their existing policy.",
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        type: "feature",
        id: "style",
        heading: "Make the subtitles your own",
        body: "Change the size, background and opacity as you watch.",
        image: "sub1-style",
        alt: "The Subtitle style page with a live preview over a film scene, and the text size, text color, background, opacity and position of the subtitles.",
      },
      {
        type: "feature",
        id: "care",
        heading: "Something broken? It’s a quick fix",
        body: "**Check & Repair** in Settings finds the problem and gets the translation engine working again.",
        art: "tangled",
        fold: {
          label: "Setup and updates",
          paragraphs: [
            "Setup downloads the translation engine and checks every file before using it.",
            "You can update from inside the app, which checks each update's signature before installing it.",
          ],
        },
      },
      { type: "download", id: "download" },
      {
        type: "needs",
        id: "requirements",
        heading: "What you need",
        art: "popcorn",
        specs: [
          { term: "Windows", detail: "11, or 10 22H2, on x64 or ARM64" },
          { term: "Memory", detail: "8 GiB or more" },
          { term: "Free space", detail: "3 GiB" },
          { term: "First setup", detail: "Downloads about 1.1 GB" },
        ],
        fold: {
          label: "Full requirements and limits",
          columns: [
            {
              title: "What you need",
              items: [
                "Windows 11, or Windows 10 22H2 from v0.16.1, on x64 or ARM64. On Windows 10, Windows shows a yellow border around the screen during recognition. This is a Windows limitation and does not affect recognition.",
                "At least 8 GiB of system RAM reported by Windows, and 3 GiB free on the engine installation drive. Translation speed depends on your PC and the text.",
                "An internet connection for first-time setup, which downloads the local translation model, about 1.1 GB. If Hugging Face is unreachable, setup uses a verified mirror.",
                "Windows OCR needs the Windows recognition language for the original subtitles. For Korean, Automatic prefers the installed Korean pack and falls back to Windows OCR when the pack is unavailable. Russian, Ukrainian, Kazakh, Mongolian, Tamil, and Thai read only with their reader pack. Compatibility always uses Windows OCR.",
              ],
            },
            {
              title: "During playback",
              items: [
                "Each session translates one screen: the screen that contains the app when you select the subtitle area.",
                "The subtitle area is a fixed screen region. Select it again when the video moves or changes size.",
                "Recognition depends on the source language, text clarity, and what screen capture can see. Stylized fonts, fast-changing text, and protected video can cause missing or incorrect results.",
              ],
            },
          ],
        },
      },
      {
        type: "faq",
        id: "faq",
        art: "cup",
        heading: "Frequently asked questions",
        items: [
          {
            id: "windows-warning",
            q: "Why does Windows warn me when I open the installer?",
            a: "The installer isn’t signed with a publisher certificate yet, so Windows can’t tell who made it and stops to check with you. Choose **More info**, then **Run anyway** to continue.",
            sketch: {
              alt: "Two sketches of the Windows warning. In the first, More info is marked. In the second, the app and an unknown publisher are listed, and Run anyway is marked.",
              caption: "Sketch",
              title: "Windows protected your PC",
              body: "Microsoft Defender SmartScreen prevented an unrecognized app from starting. Running this app might put your PC at risk.",
              more: "More info",
              app: "App: Meowcal.Sub_{version}_x64-setup.exe",
              publisher: "Publisher: Unknown publisher",
              run: "Run anyway",
              refuse: "Don’t run",
            },
            more: `Download the installer only from this page or the [GitHub release]({notes}). To confirm that it is the published file, [compare its SHA-256](${SUB1_REPO}/blob/main/docs/USAGE.md#check-a-download). The [Microsoft Store version]({store}) installs without this warning.`,
          },
          {
            q: "Can it create subtitles for a video that has none?",
            a: "No. It translates text that is already on screen. If your video has no subtitles, create some with a speech-to-text tool first. Not sure which app you need? [Compare them](@compare).",
          },
          {
            q: "Does it work offline?",
            a: "Yes. Finish the setup online first, along with any reader pack or Windows OCR language you need. After that, reading and translating subtitles needs no connection. Streaming video and app updates still do.",
          },
          {
            q: "Is it free?",
            a: "Yes. Meowcal Sub is open source under AGPL-3.0-only. There is no account, API key, subscription or per-translation fee for local translation. Only the optional cloud AI name recognition needs a key from your own provider.",
          },
          {
            q: "Can it translate web pages or slides?",
            a: "Yes. Turn on **Translate any text** in Settings (it’s off by default), and any text in the area you select gets translated, not only subtitles. Results depend on how clear the text is, whether the language is supported, and whether the screen can be captured.",
          },
          {
            q: "Do I need another Meow app?",
            a: "No. Meowcal Sub comes with the Meowcal Core runtime it needs. Meowcal Sub 2 and MeowWatch are separate apps you can add if you want them.",
          },
        ],
      },
      {
        type: "links",
        id: "more",
        heading: "Keep exploring",
        items: [
          {
            art: "headphones",
            name: "Translate hardcoded subtitles",
            body: "Read burned-in subtitles in your language, without an SRT file.",
            href: "@hardcoded",
          },
          {
            art: "noodles",
            name: "Meowcal Sub or Sub 2?",
            body: "One translates the subtitles on your screen. The other syncs subtitles you already have.",
            href: "@compare",
          },
          {
            art: "wheel",
            name: "Meowcal Sub 2",
            body: "Finds subtitles for your film or series and syncs them to the video.",
            href: "@sub2",
          },
          {
            art: "watching",
            name: "MeowWatch",
            body: "Watch in sync with a friend and chat as you go.",
            href: "https://github.com/PeterShanxin/MeowWatch",
          },
        ],
      },
    ],
  },

  sub2: {
    title: "Meowcal Sub 2 – Automatically sync existing subtitles on Windows",
    description:
      "Watch with existing subtitles on Windows. Meowcal Sub 2 finds subtitle files and automatically aligns them to playback, so you can enjoy a translation made for your film or series.",
    name: "Meowcal Sub 2",
    navName: "Meowcal Sub 2",
    tagline: "Great subtitles, in sync with your video.",
    promise: "Pick the subtitles you like. The app handles the timing.",
    actions: {
      store: {
        label: "Microsoft Store",
        hint: "Updates automatically",
      },
      latest: {
        label: "Download from GitHub",
        hint: "Installer or portable, x64 and ARM64",
      },
      meta: "This page describes version {version} · Windows x64 and ARM64 · Free and open source under AGPL-3.0-only",
      links: [
        { label: "User guide", href: `${SUB2_REPO}/blob/main/docs/user-guide.md` },
        { label: "Source code", href: SUB2_REPO },
      ],
    },
    figure: {
      image: "sub2-studio",
      alt: "The Meowcal Sub 2 studio with a prepared session for the sample title Paper Lanterns. The source and target subtitle files are chosen, every line has a translation, and the Start OCR and sync button is ready.",
    },
    sections: [
      {
        type: "film",
        id: "how-it-works",
        heading: "Up and running in three steps",
        items: [
          {
            title: "Pick your languages",
            body: "The one on screen and the one you want to read.",
            art: "box",
          },
          {
            title: "Choose the subtitles",
            body: "Search for the title and pick the ones you like.",
            art: "headphones",
          },
          {
            title: "Watch",
            body: "Select the subtitles in your player, and the translation follows along.",
            art: "sofa",
          },
        ],
        fold: {
          label: "Detailed steps",
          points: [
            {
              title: "Pick your languages",
              body: "Choose the language visible in the picture and the one you want to read. To search for files, enable a subtitle source in **Settings**.",
            },
            {
              title: "Choose the subtitles",
              body: "Search for the film and choose the available subtitles. If you have no provider account or the title is missing, select **Translate on-screen subtitles**.",
            },
            {
              title: "Watch",
              body: "Drag a box around the player's subtitles and start the session. The studio becomes the subtitle strip. When you are done, move the pointer over the subtitles and choose **Stop sync**.",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "sync",
        heading: "Always on the right line",
        body: "The app reads the subtitles on screen, works out where you are, and shows the matching line of your translation.",
        art: "wheel",
        fold: {
          label: "With only one subtitle file",
          points: [
            {
              title: "Just the translated file",
              body: "The app translates a few lines from the screen to find your place in the file. From there, the floating strip follows the file.",
            },
            {
              title: "Just the original file",
              body: "The app translates the current line first and works through the rest while you watch. Once it’s done, the strip carries on from where you are.",
            },
            {
              title: "No file at all",
              body: "The app translates the subtitles on screen, right on your PC, into any of 36 languages.",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "next-episode",
        heading: "The next episode is one click away",
        body: "Your recent shows are on the start screen. Choose **Next episode** to keep going, even into a new season.",
        art: "noodles",
        fold: {
          label: "Go back to an episode",
          paragraphs: [
            "Choose a title to go back to the same episode. If its subtitle file is gone, pick another. Your watch list stays on this PC.",
          ],
        },
      },
      {
        type: "feature",
        id: "adjust",
        heading: "Adjust it without pausing",
        body: "Move the pointer over the subtitles to change timing, style or language. Drag them wherever you like.",
        art: "tangled",
        fold: {
          label: "More ways to adjust",
          points: [
            {
              title: "Edit a subtitle file",
              body: "Edit SRT and WebVTT text and timing before you sync, and preview drift corrections. The session uses the corrected copies.",
            },
            {
              title: "Fix problems in one place",
              body: "**Settings → Check & Repair** checks translation, recognition and subtitle matching. It uses files already on your PC before it offers a download.",
            },
          ],
        },
      },
      { type: "download", id: "download" },
      {
        type: "needs",
        id: "requirements",
        heading: "What you need",
        art: "popcorn",
        specs: [
          { term: "Windows", detail: "11, or 10 22H2, on x64 or ARM64" },
          { term: "Search", detail: "An OpenSubtitles or SubDL API key, or an ASSRT token" },
          { term: "Translation", detail: "A 1.1 GB model, downloaded in Settings" },
        ],
        fold: {
          label: "Full requirements and limits",
          note: "You don’t need Meowcal Sub to use Meowcal Sub 2.",
          columns: [
            {
              title: "What you need",
              items: [
                "Windows 11 or Windows 10 22H2 on x64 or ARM64, with Microsoft WebView2.",
                "For Windows OCR: the language pack for the language on screen. PP-OCRv6 needs no language pack and reads English, Chinese, Japanese, Spanish, French, German, Italian, Portuguese, Polish and more. Russian, Ukrainian, Thai and some others need a small recognizer pack from **Settings → Check & Repair**.",
                "To search for subtitles, a key or token from at least one provider.",
                "For local translation, download the model (about 1.1 GB) in Settings. A matched original and translated file can play without the model. A translated file on its own needs the model to locate the scene.",
              ],
            },
            {
              title: "During playback",
              items: [
                "OCR and matching depend on the video, the subtitle release, the language, and the selected region.",
                "Protected video surfaces can prevent screen capture.",
              ],
            },
          ],
        },
      },
      {
        type: "feature",
        id: "privacy",
        heading: "Your subtitles stay on your PC",
        body: "Recognition and translation run there too, and your watch list never leaves it.",
        art: "sleep",
        fold: {
          label: "Data and network use",
          note: `Titles, errors, and other sensitive details can appear in logs. Redact logs before you share them. See the [security policy](${SUB2_REPO}/blob/main/SECURITY.md).`,
          columns: [
            {
              title: "Stays on your PC",
              items: [
                "Text recognition (OCR)",
                "Translation inference",
                "Configuration, subtitle files, recently watched titles, and logs stored locally",
              ],
            },
            {
              title: "Uses the network",
              items: [
                "Subtitle search and download from the providers you enable",
                "Optional TMDb metadata and Google Fonts",
                "Engine and model installation",
                "Application updates through Microsoft Store or the GitHub installer’s in-app updater",
              ],
            },
          ],
        },
      },
      {
        type: "links",
        id: "more",
        heading: "Keep exploring",
        items: [
          {
            art: "cup",
            name: "Sub or Sub 2?",
            body: "One translates the subtitles on your screen. The other syncs subtitles you already have.",
            href: "@compare",
          },
          {
            art: "birds",
            name: "Meowcal Sub",
            body: "Select the subtitles on screen and read the translation. No subtitle file needed.",
            href: "@sub1",
          },
          {
            art: "watching",
            name: "MeowWatch",
            body: "Watch in sync with a friend and chat as you go.",
            href: "https://github.com/PeterShanxin/MeowWatch",
          },
        ],
      },
    ],
  },
};
