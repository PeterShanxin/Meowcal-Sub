const REPO = "https://github.com/PeterShanxin/Meowcal-Sub";

export default {
  hardcoded: {
    title: "Translate hardcoded subtitles while watching on Windows | Meowcal Sub",
    description:
      "Translate burned-in or on-screen subtitles without an SRT file. Select the subtitle area in Meowcal Sub and read a local AI translation in a floating overlay.",
    name: "How to translate hardcoded subtitles while watching",
    lead: "When a video has subtitles in a language you cannot read, Meowcal Sub can translate the text visible on screen. Select the subtitle area, choose your language, and read the translation in a floating overlay on Windows 10 22H2 or Windows 11. You do not need an SRT file, an account, or an API key.",
    art: "popcorn",
    sections: [
      {
        type: "pairs",
        id: "subtitle-source",
        heading: "Which kind of subtitles does your video have?",
        termLabel: "Your video",
        detailLabel: "How to watch",
        items: [
          {
            term: "Subtitles are part of the picture",
            detail:
              "These are hardcoded, or burned-in, subtitles: you can’t turn them off. Meowcal Sub reads them straight from the screen.",
          },
          {
            term: "The player displays a subtitle track",
            detail:
              "Keep the track on and select the subtitles. Meowcal Sub translates whatever is shown on screen.",
          },
          {
            term: "You have found a good subtitle translation",
            detail:
              "[Meowcal Sub 2](@compare) syncs those subtitles to your video, so you can watch with the translation you like.",
          },
          {
            term: "There are no subtitles at all",
            detail:
              "Check whether your player has a subtitle track to turn on. If not, create subtitles with a speech-to-text tool first.",
          },
        ],
      },
      {
        type: "film",
        id: "setup",
        heading: "Translate the subtitles on your screen",
        items: [
          {
            title: "Install and choose your languages",
            body: "Follow the setup. It downloads the translation engine for you.",
            art: "box",
          },
          {
            title: "Select the subtitle area",
            body: "Draw a box around the subtitles, not the whole video.",
            image: "sub1-selection",
            alt: "The subtitle-area selector with a box drawn around a subtitle, and the Confirm and start button.",
          },
          {
            title: "Read the floating translation",
            body: "The translation floats over your video.",
            art: "sofa",
          },
        ],
        fold: {
          open: true,
          label: "Detailed steps",
          points: [
            {
              title: "Install and choose your languages",
              body: "[Download Meowcal Sub](@sub1#download) for your Windows PC. Complete the setup wizard, which downloads and tests the local translation engine. In Home, set **Original subtitles** to the language in the video and **Translate into** to the language you want to read.",
            },
            {
              title: "Select the subtitle area",
              body: "Play a scene with a visible subtitle. Move the Meowcal Sub window to the video's screen and choose **Select subtitle area**. Draw a box around the subtitle band, leaving room for two-line captions, then choose **Confirm and start**.",
            },
            {
              title: "Read the floating translation",
              body: "Keep the original subtitles visible while watching. In **Subtitle style**, adjust text size and choose a Dark or Light background. When finished, choose **Stop translation**.",
            },
          ],
        },
      },
      {
        type: "pairs",
        id: "adjustments",
        heading: "If something looks wrong",
        termLabel: "What happened",
        detailLabel: "What to do",
        items: [
          {
            term: "You moved the video or switched to fullscreen",
            detail:
              "Select the subtitle area again. The box stays at a fixed place on the screen and doesn’t follow the video.",
          },
          {
            term: "Words are missing or misread",
            detail:
              "Check that the box includes the full subtitle and that the original language is correct. Try a larger video window for small text. In **Settings**, try a different reader for supported languages. For Korean, **Automatic** prefers the installed Korean pack and falls back to Windows OCR when it is unavailable. Russian, Ukrainian, Kazakh, Mongolian, Tamil, and Thai need their reader pack installed.",
          },
          {
            term: "The translation falls behind",
            detail:
              "Pause for a moment to catch up. If good subtitles already exist for what you’re watching, [Sub 2](@compare) can play them in sync with the video.",
          },
          {
            term: "Capture shows a blank video",
            detail:
              "Protected video can block screen capture. Use the video's own subtitle options or another source that permits capture.",
          },
        ],
      },
      {
        type: "faq",
        id: "questions",
        art: "cup",
        heading: "Common questions",
        items: [
          {
            q: "Does it change the video file?",
            a: "No. The translation appears in a floating window while you watch. Your video stays as it is, and nothing is exported.",
          },
          {
            q: "Can I use it offline?",
            a: "Yes. Once setup is done and any recognition language you need is installed, reading and translating work without a connection. To watch offline, save the video to your PC too. See [downloads, network use, and local logs](@sub1#privacy).",
          },
        ],
      },
      {
        type: "links",
        id: "next",
        heading: "Start watching",
        items: [
          {
            art: "headphones",
            name: "Download Meowcal Sub",
            body: "Windows 10 22H2 and Windows 11, with x64 and ARM64 installers.",
            href: "@sub1#download",
          },
          {
            art: "noodles",
            name: "Compare Sub and Sub 2",
            body: "One translates the subtitles on your screen. The other syncs subtitles you already have.",
            href: "@compare",
          },
          {
            art: "tangled",
            name: "Setup and troubleshooting",
            body: "Settings, recognition languages, and help with common problems.",
            href: `${REPO}/blob/main/docs/USAGE.md`,
          },
        ],
      },
    ],
  },
  compare: {
    title: "Meowcal Sub vs Sub 2: which subtitle tool should you use?",
    description:
      "Meowcal Sub translates the subtitles already on your screen. Sub 2 automatically syncs existing translations made for your film or series. Compare both Windows apps.",
    name: "Meowcal Sub or Sub 2: which should you use?",
    lead: "For everyday watching, use Meowcal Sub: select the subtitles on screen and read the translation. When good subtitles already exist for a film or series, use Sub 2: it syncs them to the video for you.",
    art: "headphones",
    sections: [
      {
        type: "pairs",
        id: "choose",
        heading: "What do you want to do?",
        termLabel: "Your goal",
        detailLabel: "Start here",
        items: [
          {
            term: "Understand foreign subtitles in any video",
            detail:
              "[Meowcal Sub](@sub1). It works with almost anything you watch: select the subtitles and read the translation. No subtitle file, account or API key needed.",
          },
          {
            term: "Watch a film or series with good subtitles already available",
            detail:
              "[Meowcal Sub 2](@sub2). Pick the subtitles you like and the app syncs them to the video. The more popular the title, the more subtitles you’ll find.",
          },
          {
            term: "Fix subtitles that are out of sync",
            detail:
              "[Meowcal Sub 2](@sub2). It reads the original subtitles on screen to work out where you are, then shows the matching line of your translation.",
          },
          {
            term: "Watch with a friend on another computer",
            detail:
              "[MeowWatch](https://github.com/PeterShanxin/MeowWatch) keeps both videos in sync and lets you chat as you watch.",
          },
        ],
      },
      {
        type: "faq",
        id: "questions",
        art: "cup",
        heading: "Common questions",
        items: [
          {
            q: "Is Sub 2 an upgrade I need to install?",
            a: "No, they are separate apps. Use Sub 1 for everyday watching, and Sub 2 when you want to watch with subtitles someone has already made.",
          },
          {
            q: "Which one should I try first?",
            a: "Start with [Meowcal Sub](@hardcoded): select the subtitles on screen and read the translation. Once you find subtitles you like for a film or series, use Sub 2 to sync them.",
          },
          {
            q: "Can Sub 2 follow a video with no visible subtitles?",
            a: "No. Sub 2 needs to see subtitles on screen to find your place, so turn them on in your player. A translated file on its own is enough: the app translates a few lines from the screen to find the scene in it.",
          },
          {
            q: "What needs the internet?",
            a: "For local translation, both apps download a translation engine during setup. Sub 1 then translates on your PC. Sub 2 also connects to the subtitle providers you enable for search and downloads. See [Sub 1 network use](@sub1#privacy) and [Sub 2 network use](@sub2#privacy).",
          },
        ],
      },
      {
        type: "links",
        id: "next",
        heading: "Get the app",
        items: [
          {
            art: "birds",
            name: "Meowcal Sub",
            body: "Translate the subtitles already on your screen.",
            href: "@sub1",
          },
          {
            art: "wheel",
            name: "Meowcal Sub 2",
            body: "Watch with subtitles you already have, synced automatically.",
            href: "@sub2",
          },
        ],
      },
    ],
  },
};
