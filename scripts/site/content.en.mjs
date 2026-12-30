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
    promise:
      "Box the subtitles and read them in your language right below. Free, and translated on your own PC.",
    actions: {
      x64: { label: "Download x64", hint: "Intel or AMD PC" },
      arm64: { label: "Download ARM64", hint: "Snapdragon or other ARM PC" },
      warning:
        "If Windows shows a warning, choose **More info**, then **Run anyway**. [Why it appears](#windows-warning)",
      store: {
        label: "Microsoft Store",
        hint: "No warning, updates automatically",
        note: {
          text: "Updates after Microsoft certification and can trail GitHub",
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
        heading: "Three steps to showtime",
        items: [
          {
            title: "Set up",
            body: "Open the app and let the guide download the translation engine.",
            art: "box",
          },
          {
            title: "Box the subtitles",
            body: "Just the subtitles, not the whole picture.",
            image: "sub1-selection",
            alt: "The subtitle-area selector with a box drawn around a subtitle, and the Confirm and start, Redraw, Save and exit, and Exit buttons.",
          },
          {
            title: "Watch",
            body: "The translation floats over your video, so you never switch windows.",
            art: "sofa",
          },
        ],
        fold: {
          label: "Every step in detail",
          points: [
            {
              title: "Set up",
              body: "Open the app and complete the guided setup. Setup downloads and tests the local translation engine. Then choose the original subtitle language and the language you want to read.",
            },
            {
              title: "Box the subtitles",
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
        heading: "It reads 22 languages",
        body: "And turns the subtitles on your screen into any of 36. No subtitle file needed.",
        birds: {
          heard: ["もう行く？", "벌써 가?", "这就走？", "Tu pars ?", "¿Ya te vas?", "Già vai?"],
          told: "Leaving?",
          alt: "Two birds. One speaks another language and the other says the same in English.",
        },
        fold: {
          label: "Which languages",
          paragraphs: [
            "**Work out of the box:** Simplified and Traditional Chinese, Japanese, English, Spanish, French, German, Czech, Dutch, Filipino, Indonesian, Italian, Malay, Polish and Portuguese.",
            "**Tick them in Setup to download their reader pack:** Korean, Kazakh, Mongolian, Russian, Ukrainian, Tamil and Thai.",
            `The built-in PP-OCRv6 recognizer reads the subtitles, or Windows OCR if you choose it, and Tencent HY-MT translates them on your PC. Quality varies by language pair. The [user guide](${SUB1_REPO}/blob/main/docs/USAGE.md) lists all 36 translation languages.`,
          ],
        },
      },
      {
        type: "feature",
        id: "privacy",
        heading: "It translates on your own PC",
        body: "What is on your screen stays with you by default. No account, no API key.",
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
              body: "For setup downloads, updates, feedback you send, usage statistics you opt in to on eligible versions, or cloud AI name recognition you enable.",
            },
            {
              title: "Optional usage statistics",
              body: "Current eligible versions require opt-in. A planned update uses a short default-on notice, subject to release privacy review; existing off choices remain off. No subtitle text, translations or screenshots are sent.",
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
                    "The app deletes records older than seven days at startup. Only completed sessions started after your latest opt-in count toward usage statistics. In v0.18.2 and earlier, sessions with logging off do not count. From v0.19.0 they count from memory only: the app saves no session record and discards unsent counts when you close it.",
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
                    "Only approved stable releases can share statistics, and only if you opt in. Choose **Usage details** in **Settings → Privacy** to preview a pending summary. Turn off sharing there to cancel pending sends. Counts already received cannot be withdrawn.",
                    `To help prioritize language support and fixes, the app sends [session counts](${SUB1_REPO}/blob/main/docs/USAGE.md#usage-statistics) at most once every 24 hours. These cover language pairs, readers, hardware, delays and six types of problems. Summaries exclude subtitles, translations, screenshots, logs, personal details and device or installation IDs.`,
                    "The service uses your IP address to limit requests, discards the summary body and saves no IP address. It keeps a random ID per summary for eight days to avoid counting retries twice and legacy daily totals for 13 months.",
                    "The proposed update adds a random monthly installation code to count active reporting installations and installations affected by errors. No account or hardware identifiers are sent; counting keys expire after each day or month. New aggregate totals are kept long term. The app will show a short default-on notice only in releases approved for this scope, and keep prior off choices unchanged.",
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
        heading: "Subtitles that look right to you",
        body: "Change size, background and opacity while you watch.",
        image: "sub1-style",
        alt: "The Subtitle style page with a live preview over a film scene, a Text size slider, a Dark or Light background choice, and a Background opacity slider.",
      },
      {
        type: "feature",
        id: "care",
        heading: "A quick fix when something breaks",
        body: "**Check & Repair** in Settings finds what is broken and puts the translation engine right.",
        art: "tangled",
        fold: {
          label: "Setup and updates",
          paragraphs: [
            "The guided setup downloads the translation engine and verifies every file before use.",
            "New versions arrive in the app, and each update's signature is checked before it installs.",
          ],
        },
      },
      { type: "download", id: "download" },
      {
        type: "needs",
        id: "requirements",
        heading: "Before you start",
        art: "popcorn",
        specs: [
          { term: "Windows", detail: "11, or 10 22H2, on x64 or ARM64" },
          { term: "Memory", detail: "8 GiB or more" },
          { term: "Free space", detail: "3 GiB" },
          { term: "First setup", detail: "Downloads about 1.1 GB" },
        ],
        fold: {
          label: "Requirements and limits in full",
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
            a: "The installer is not signed with a publisher certificate, so Windows does not know who made it and stops it first. Choose **More info**, then **Run anyway**, and the installer starts.",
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
            q: "Can Meowcal Sub create subtitles for a video that has none?",
            a: "Meowcal Sub translates visible text. For a video without captions, use a speech-to-text tool first. [Choose a subtitle workflow](@compare).",
          },
          {
            q: "Does it work offline?",
            a: "Yes. Complete engine setup and install any reader pack or Windows OCR language component you need first. OCR and translation then run locally; online video playback and application updates still use the network.",
          },
          {
            q: "Is it free?",
            a: "Yes. Meowcal Sub is open source under AGPL-3.0-only. Local translation needs no account, API key, subscription, or per-translation fee. Optional cloud AI name recognition requires your own provider key.",
          },
          {
            q: "Can it translate web pages or slides?",
            a: "**Translate any text** in Settings relaxes the subtitle-specific filter for readable text in the selected region. It is off by default. Recognition still depends on text clarity, language support, and screen-capture availability.",
          },
          {
            q: "Do I need another Meow app?",
            a: "No. Meowcal Sub uses its packaged Meowcal Core runtime. Meowcal Sub 2 has a separate subtitle workflow, and MeowWatch is for watching together. Neither is required.",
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
            body: "Read burned-in or on-screen subtitles in your language, without an SRT file.",
            href: "@hardcoded",
          },
          {
            art: "noodles",
            name: "Meowcal Sub or Sub 2?",
            body: "Translate whatever you watch, or sync existing subtitles to your video.",
            href: "@compare",
          },
          {
            art: "wheel",
            name: "Meowcal Sub 2",
            body: "Use existing translations made for your film or series, automatically aligned to playback.",
            href: "@sub2",
          },
          {
            art: "watching",
            name: "MeowWatch",
            body: "Watch together with synchronized playback and floating chat.",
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
    tagline: "Great subtitles. In sync with your video.",
    promise: "Pick a translation you like. It lines itself up with the film.",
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
      alt: "The Meowcal Sub 2 studio with a prepared session for the sample title Paper Lanterns. The source and target subtitle files are chosen, every line is answered, and the Start OCR and sync button is ready.",
    },
    sections: [
      {
        type: "film",
        id: "how-it-works",
        heading: "Three steps to showtime",
        items: [
          {
            title: "Pick your languages",
            body: "The one on screen, and the one you want to read.",
            art: "box",
          },
          {
            title: "Choose the subtitles",
            body: "Search for the film and take the translation you like.",
            art: "headphones",
          },
          {
            title: "Sync and watch",
            body: "Box the subtitles in your player. The translation follows.",
            art: "sofa",
          },
        ],
        fold: {
          label: "Every step in detail",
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
              title: "Sync and watch",
              body: "Drag a box around the player's subtitles and start the session. The studio becomes the subtitle strip. When you are done, move the pointer over the subtitles and choose **Stop sync**.",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "sync",
        heading: "It keeps pace with the film",
        body: "The app reads the subtitles in the picture, finds your place, and shows your translation right on time.",
        art: "wheel",
        fold: {
          label: "With only one subtitle file",
          points: [
            {
              title: "Just the translated file",
              body: "Translates several on-screen lines to find your place in the file. Once the lines agree, the floating strip follows the file from there.",
            },
            {
              title: "Just the original file",
              body: "Translates the current dialogue first and prepares the remaining lines while you watch. Once the translation is complete, the strip follows it from your current position.",
            },
            {
              title: "No file at all",
              body: "Your PC translates the subtitles on screen into any of 36 languages.",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "next-episode",
        heading: "One click to the next episode",
        body: "What you watched last waits on the start screen. **Next episode** carries on, even into a new season.",
        art: "noodles",
        fold: {
          label: "Return to an episode",
          paragraphs: [
            "Select a title to return to the same episode. If the previous subtitle file is no longer available, choose another. Your watch list stays on this PC.",
          ],
        },
      },
      {
        type: "feature",
        id: "adjust",
        heading: "Small fixes while you watch",
        body: "Move the pointer over the subtitles to change timing, style or language. Drag them wherever you like.",
        art: "tangled",
        fold: {
          label: "More to fix and adjust",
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
        heading: "Before you start",
        art: "popcorn",
        specs: [
          { term: "Windows", detail: "11, or 10 22H2, on x64 or ARM64" },
          { term: "To search", detail: "An OpenSubtitles or SubDL API key, or an ASSRT token" },
          { term: "To translate", detail: "A 1.1 GB model, downloaded in Settings" },
        ],
        fold: {
          label: "Requirements and limits in full",
          note: "Meowcal Sub does not need to be installed to use Meowcal Sub 2.",
          columns: [
            {
              title: "What you need",
              items: [
                "Windows 11 or Windows 10 22H2 on x64 or ARM64, with Microsoft WebView2.",
                "For Windows OCR: the language pack for the language on screen. PP-OCRv6 needs no language pack and reads English, Chinese, Japanese, Spanish, French, German, Italian, Portuguese, Polish and more. Russian, Ukrainian, Thai and some others need a small recognizer pack from **Settings → Check & Repair**.",
                "At least one subtitle provider credential for search.",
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
        heading: "It works on your own PC",
        body: "Recognition and translation run on your PC. Your files and watch list stay there too.",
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
            body: "Translate whatever you watch, or sync existing subtitles to your video.",
            href: "@compare",
          },
          {
            art: "birds",
            name: "Meowcal Sub",
            body: "Select the subtitles on screen and read the translation, without a subtitle file.",
            href: "@sub1",
          },
          {
            art: "watching",
            name: "MeowWatch",
            body: "Watch together with synchronized playback and floating chat.",
            href: "https://github.com/PeterShanxin/MeowWatch",
          },
        ],
      },
    ],
  },
};
