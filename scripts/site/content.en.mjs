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
  howLabel: "See how it works",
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
    promise: "Local translation. No account. No API key.",
    lead: "Draw a box around the subtitles on your screen and read the translation in a floating overlay. It works with visible or burned-in text, translates on your PC, and needs no separate subtitle file, account, or API key.",
    actions: {
      x64: { label: "Download for x64", hint: "Intel or AMD PC" },
      arm64: { label: "Download for ARM64", hint: "Snapdragon or other Windows on ARM PC" },
      warning:
        "If Windows shows a warning, choose **More info**, then **Run anyway**. [Why it appears](#windows-warning)",
      store: {
        label: "Get it from Microsoft Store",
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
    figure: {
      image: "sub1-overlay",
      alt: "A film scene with the Chinese subtitle “海面很平静，我们还有时间。” inside the selected area. The floating overlay below it shows the English translation “The sea is quiet. We still have time.”",
      caption: "Screenshots show the app interface with an authored sample subtitle.",
    },
    facts: [
      { value: "22", label: "subtitle languages it can read" },
      { value: "36", label: "languages to translate into" },
      { value: "On your PC", label: "reading and translation run locally" },
      { value: "Free", label: "open source, no subscription or per-use fee" },
    ],
    sections: [
      {
        type: "steps",
        id: "how-it-works",
        heading: "How it works",
        items: [
          {
            title: "Set up translation",
            body: "Open the app and complete the guided setup. Setup downloads and tests the local translation engine. Then choose the original subtitle language and the language you want to read.",
            image: "sub1-home",
            alt: "The Meowcal Sub Home window with the Original subtitles and Translate into lists, and the Select subtitle area and Start with saved area buttons.",
          },
          {
            title: "Select the subtitle area",
            body: "Move the app window onto the screen that plays the video and choose **Select subtitle area**. Draw a box around the original subtitles, not the whole video. Then choose **Confirm and start**.",
            image: "sub1-selection",
            alt: "The subtitle-area selector with a box drawn around a subtitle, and the Confirm and start, Redraw, Save and exit, and Exit buttons.",
          },
          {
            title: "Watch",
            body: "Read the translation in the floating overlay. **Subtitle style** sets the text size, a Dark or Light background and its opacity. Choose **Exit translation** or **Stop translation** when you are done.",
            image: "sub1-style",
            alt: "The Subtitle style page with a live preview over a film scene, a Text size slider, a Dark or Light background choice, and a Background opacity slider.",
          },
        ],
      },
      {
        type: "pairs",
        id: "features",
        heading: "Made for watching",
        items: [
          {
            term: "Translate visible subtitles without finding a separate subtitle file",
            detail:
              "Reads the selected screen region with the built-in PP-OCRv6 recognizer, or Windows OCR if you choose it.",
          },
          {
            term: "Translate on your PC by default",
            detail: "Runs OCR and Tencent HY-MT translation on your PC.",
          },
          {
            term: "Read the translation without leaving the video",
            detail:
              "Shows an always-on-top overlay with adjustable text size, a Dark or Light background and background opacity.",
          },
          {
            term: "Translate between the languages you watch in",
            detail:
              "Reads subtitles in 22 languages and translates into 36. Fifteen work out of the box. Tick the other seven in Setup and their reader packs download. Quality varies by language pair.",
          },
          {
            term: "Translate readable text beyond subtitles",
            detail:
              "**Translate any text** in Settings relaxes the subtitle-only filter. It is off by default.",
          },
          {
            term: "Keep the local engine working",
            detail:
              "Guided setup, integrity checks, engine repair, and signature-verified in-app updates.",
          },
        ],
      },
      {
        type: "columns",
        id: "privacy",
        heading: "Privacy",
        highlights: [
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
        foldLabel: "Full details",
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
        body: "After setup, OCR and translation run on your PC. Optional cloud AI name recognition sends recent recognized text, not video or screenshots. For offline viewing, download the video too. Default logs contain operational details such as timings and support codes; the optional Verbose setting also saves captures and subtitle text locally.",
      },
      {
        type: "columns",
        id: "requirements",
        heading: "Requirements and limits",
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
      {
        type: "faq",
        id: "faq",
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
        type: "products",
        id: "guides",
        heading: "Find the right subtitle workflow",
        intro: "Start with the subtitles your video already has.",
        items: [
          {
            name: "Translate hardcoded subtitles",
            body: "Read burned-in or on-screen subtitles in your language, without an SRT file.",
            href: "@hardcoded",
          },
          {
            name: "Meowcal Sub or Sub 2?",
            body: "Translate whatever you watch, or sync existing subtitles to your video.",
            href: "@compare",
          },
        ],
      },
      {
        type: "products",
        id: "more",
        heading: "More Meow tools",
        intro: "Small tools for watching, each with a focused task.",
        items: [
          {
            name: "Meowcal Sub 2",
            body: "Use existing translations made for your film or series, automatically aligned to playback.",
            href: "@sub2",
          },
          {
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
    promise: "Find subtitles. Let them follow the film.",
    lead: "Found a translation you like for your film? Meowcal Sub 2 reads the subtitles in the picture to find your place, then shows the translation in time with the film. If you can only find the original subtitles, it can translate them on your PC while you watch.",
    actions: {
      store: {
        label: "Get it from Microsoft Store",
        hint: "Windows 10 22H2 and 11 · Store-managed updates",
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
      caption:
        "The studio in version {version}, with invented sample titles. Choose English or Simplified Chinese in Settings.",
    },
    sections: [
      {
        type: "callout",
        title: "Subtitle search needs a provider credential.",
        body: "To search for files, add an OpenSubtitles or SubDL API key, or an ASSRT token. To translate the subtitles in the picture, you can use the local translation engine without a provider account.",
      },
      {
        type: "pairs",
        id: "features",
        heading: "What it does",
        items: [
          {
            term: "Find a translation made for your film",
            detail:
              "Search OpenSubtitles, SubDL, and ASSRT for existing subtitles in your language.",
          },
          {
            term: "Automatically align subtitles to playback",
            detail:
              "With both files, the app matches the words in the picture to the original file and shows the translation at its scheduled time.",
          },
          {
            term: "Watch with just a translated file",
            detail:
              "Translates several on-screen lines to find your place in the file. Once the lines agree, the floating strip follows the file from there.",
          },
          {
            term: "Watch with just the original file",
            detail:
              "Translates the current dialogue first and prepares the remaining lines while you watch. Once the translation is complete, the strip follows it from your current position.",
          },
          {
            term: "Go straight to the next episode",
            detail:
              "The start screen lists what you watched last. **Next episode** opens the next one, also across seasons. Choose the title itself to prepare the same episode with the same subtitle files. The list stays on your PC.",
          },
          {
            term: "Translate into 36 languages",
            detail:
              "Your PC translates when there is no suitable translated file. Search either language menu by name or code.",
          },
          {
            term: "Fix a subtitle file",
            detail:
              "Edits SRT and WebVTT text and timing before sync, previews drift corrections, and uses the corrected copies in the prepared session.",
          },
          {
            term: "Adjust while watching",
            detail:
              "Move the pointer over the subtitles to change the timing, style, language or region, or to stop. Drag the subtitles to where you want to read them.",
          },
          {
            term: "Fix problems in one place",
            detail:
              "**Settings → Check & Repair** checks translation, recognition and subtitle matching. It uses files already on your PC before it offers a download.",
          },
        ],
      },
      {
        type: "steps",
        id: "how-it-works",
        heading: "How it works",
        items: [
          {
            title: "Configure",
            body: "Choose the language visible in the picture and the one you want to read. To search for files, enable a subtitle source in **Settings**.",
          },
          {
            title: "Search and choose",
            body: "Search for the film and choose the available subtitles. If you have no provider account or the title is missing, select **Translate on-screen subtitles**.",
          },
          {
            title: "Sync and watch",
            body: "Drag a box around the player's subtitles and start the session. The studio becomes the subtitle strip. When you are done, move the pointer over the subtitles and choose **Stop sync**.",
          },
        ],
      },
      {
        type: "columns",
        id: "requirements",
        heading: "Requirements and limits",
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
        body: "Meowcal Sub does not need to be installed to use Meowcal Sub 2.",
      },
      {
        type: "columns",
        id: "privacy",
        heading: "Data and network use",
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
        body: `Titles, errors, and other sensitive details can appear in logs. Redact logs before you share them. See the [security policy](${SUB2_REPO}/blob/main/SECURITY.md).`,
      },
      {
        type: "products",
        id: "more",
        heading: "Which Meowcal app?",
        intro: "[Compare Sub and Sub 2](@compare) to choose a subtitle workflow.",
        items: [
          {
            name: "Meowcal Sub",
            body: "A subtitle translator for everyday watching. Select the words on screen and read the translation, without finding a subtitle file.",
            href: "@sub1",
          },
          {
            name: "Meowcal Sub 2",
            body: "Use a translation made for your film or series and automatically align it to playback.",
            current: "This page",
          },
          {
            name: "MeowWatch",
            body: "Watch together with synchronized playback and floating chat.",
            href: "https://github.com/PeterShanxin/MeowWatch",
          },
        ],
      },
    ],
  },
};
