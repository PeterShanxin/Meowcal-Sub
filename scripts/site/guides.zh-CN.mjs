const REPO = "https://github.com/PeterShanxin/Meowcal-Sub";

export default {
  hardcoded: {
    title: "视频只有外语字幕，怎么看中文？Windows 屏幕字幕翻译教程 | 妙影",
    description:
      "找不到中文字幕文件？用 Meowcal Sub · 妙影圈出视频自带的外语字幕，在电脑上识别、翻译并悬浮显示中文。无需上传视频、注册账号或填写 API key。",
    name: "视频只有外语字幕，怎么看中文？",
    lead: "视频有英文、日文等外语字幕，却找不到中文字幕？在 Windows 10 22H2 或 Windows 11 上打开 Meowcal Sub · 妙影，圈出画面中的字幕，就能在悬浮窗口里看译文。识别和翻译都在本地完成，不用另找字幕文件，也不用注册账号、填 API key。",
    art: "popcorn",
    sections: [
      {
        type: "pairs",
        id: "subtitle-source",
        heading: "你的视频是哪种字幕",
        termLabel: "你的情况",
        detailLabel: "怎么观看",
        items: [
          {
            term: "字幕直接在视频画面里，关不掉",
            detail: "这种硬字幕可以直接翻。妙影看的是屏幕上的文字，不用提取字幕文件。",
          },
          {
            term: "播放器可以切换字幕轨道",
            detail: "打开已有的外语字幕，圈住字幕所在的位置，就可以翻译。",
          },
          {
            term: "已经找到一份喜欢的字幕译文",
            detail: "用 [Meowcal Sub 2](@compare)，它会让这份字幕自动对上视频。",
          },
          {
            term: "画面上完全没有字幕",
            detail:
              "先看看播放器里能不能打开字幕。如果真的没有，要先用语音转文字工具生成一份，再来翻译。",
          },
        ],
      },
      {
        type: "film",
        id: "setup",
        heading: "三步看到中文",
        items: [
          {
            title: "安装并选择语言",
            body: "跟着向导装好翻译引擎，选好语言。",
            art: "box",
          },
          {
            title: "圈出字幕区域",
            body: "只圈字幕那一块，不用圈整个画面。",
            image: "sub1-selection",
            alt: "字幕区域选择界面：一个方框圈住字幕，下方是“确认并开始”等按钮。",
          },
          {
            title: "开看",
            body: "译文浮在视频上，跟着字幕走。",
            art: "sofa",
          },
        ],
        fold: {
          open: true,
          label: "详细步骤",
          points: [
            {
              title: "安装并选择语言",
              body: "[下载妙影](@sub1#download)，按设置向导下载并测试本地翻译引擎。在首页将 **原字幕** 设为视频中的语言，**翻译为** 选为简体中文，也可以选择其他支持的语言。",
            },
            {
              title: "圈出字幕区域",
              body: "播放到有字幕的画面，把妙影主窗口移到播放视频的屏幕，点击 **选择字幕区域**。圈住字幕所在的一条区域，留出双行字幕的位置，再点击 **确认并开始**。",
            },
            {
              title: "开看",
              body: "看的时候别关掉原字幕。文字大小、深色或浅色背景，在 **字幕样式** 里调。看完后点击 **停止翻译**。",
            },
          ],
        },
      },
      {
        type: "pairs",
        id: "adjustments",
        heading: "看的时候遇到问题",
        termLabel: "遇到什么",
        detailLabel: "怎么办",
        items: [
          {
            term: "移动了视频窗口，或者切换了全屏",
            detail: "重新圈一次字幕。圈好的区域固定在屏幕上，不会跟着视频走。",
          },
          {
            term: "字幕漏字或识别不准",
            detail:
              "检查选区有没有圈全、原字幕语言是否选对。字太小时，可以放大视频窗口。如果有其他可用的识别器，也可以在**设置**里切换。识别韩语时，**自动**模式优先使用已安装的韩语识别包，包不可用时改用 Windows OCR。俄语、乌克兰语、哈萨克语、蒙古语、泰米尔语和泰语需要装好各自的识别包。",
          },
          {
            term: "译文跟不上播放",
            detail:
              "可以先暂停一下，看完再继续。如果已经有喜欢的字幕，也可以用 [Sub 2](@compare)，让它自动对上视频。",
          },
          {
            term: "截到的视频画面是空白的",
            detail:
              "有版权保护的视频可能不让截取画面。可以用平台自带的字幕，或者换一个能截取的片源。",
          },
        ],
      },
      {
        type: "faq",
        id: "questions",
        art: "cup",
        heading: "常见问题",
        items: [
          {
            q: "会把中文字幕加进视频文件吗？",
            a: "不会。译文只显示在悬浮窗口里，原视频不会变，也不会导出带字幕的视频。",
          },
          {
            q: "断网能用吗？",
            a: "能。完成首次设置、装好要用的识别语言后，识别和翻译都不用联网。想断网看，视频也要提前存到电脑上。详见[下载、联网和本地日志说明](@sub1#privacy)。",
          },
        ],
      },
      {
        type: "links",
        id: "next",
        heading: "开始使用",
        items: [
          {
            art: "headphones",
            name: "下载妙影",
            body: "适用于 Windows 10 22H2 和 Windows 11，提供 x64 和 ARM64 安装包。",
            href: "@sub1#download",
          },
          {
            art: "noodles",
            name: "Sub1、Sub2 怎么选",
            body: "一个直接翻译屏幕上的字幕，一个让现成的字幕自动对上视频。",
            href: "@compare",
          },
          {
            art: "tangled",
            name: "设置与故障排查",
            body: "查看设置项、识别语言，以及常见问题的处理方法。",
            href: `${REPO}/blob/main/docs/USAGE.zh-CN.md`,
          },
        ],
      },
    ],
  },
  compare: {
    title: "Meowcal Sub 和 Sub 2 有什么区别？字幕翻译工具怎么选",
    description:
      "Meowcal Sub · 妙影翻译屏幕上已有的字幕。电影、剧集已有喜欢的字幕译文时，用 Sub 2 自动对齐播放进度。看看哪款适合你。",
    name: "Meowcal Sub 和 Sub 2，怎么选？",
    lead: "平时看视频，用 Meowcal Sub · 妙影：圈一下画面上的字幕，直接看译文。要是电影、剧集已经有字幕组做好的字幕，就用 Sub 2，它会让字幕自动对上视频。",
    art: "headphones",
    sections: [
      {
        type: "pairs",
        id: "choose",
        heading: "按你想做的事来选",
        termLabel: "你想做什么",
        detailLabel: "推荐选择",
        items: [
          {
            term: "看懂视频里的外语字幕",
            detail:
              "选 [Meowcal Sub · 妙影](@sub1)。看什么都能用，圈住字幕就翻译，不用找字幕文件，也不用账号和 API key。",
          },
          {
            term: "用字幕组做好的字幕看电影、追剧",
            detail:
              "选 [Meowcal Sub 2](@sub2)。挑一份喜欢的字幕，它会自动对上视频。片子越热门，能找到的字幕越多，也就越合适。",
          },
          {
            term: "解决字幕和视频对不上时间",
            detail:
              "选 [Meowcal Sub 2](@sub2)。它看画面上的原字幕，认出播到了哪一句，再显示对应的译文。",
          },
          {
            term: "和朋友同步看片",
            detail:
              "选 [MeowWatch](https://github.com/PeterShanxin/MeowWatch)。两边同步播放，还能边看边聊。",
          },
        ],
      },
      {
        type: "faq",
        id: "questions",
        art: "cup",
        heading: "常见问题",
        items: [
          {
            q: "用了 Sub1，还要升级到 Sub2 吗？",
            a: "不用，这是两款独立的应用。平时看视频用 Sub1，想看字幕组做好的字幕再用 Sub2。",
          },
          {
            q: "第一次用，推荐哪个？",
            a: "拿不准就先用 [妙影](@hardcoded)，圈一下字幕就能看译文。等找到喜欢的字幕，再用 Sub2 让它对上视频。",
          },
          {
            q: "视频画面没有字幕，Sub2 还能自动同步吗？",
            a: "不能。妙影2 要看到画面上的字幕，才知道播到了哪里，请先在播放器里打开字幕。手上只有译文也没关系，它会先翻译画面上的几句，再去文件里找到对应的位置。",
          },
          {
            q: "哪些步骤需要联网？",
            a: "使用本地翻译时，两款应用都需要先下载翻译引擎。Sub1 随后在本机翻译；Sub2 搜索和下载字幕时，还会连接你启用的字幕源。详见 [Sub1 联网说明](@sub1#privacy)和 [Sub2 联网说明](@sub2#privacy)。",
          },
        ],
      },
      {
        type: "links",
        id: "next",
        heading: "下载应用",
        items: [
          {
            art: "birds",
            name: "Meowcal Sub · 妙影",
            body: "直接翻译屏幕上已有的字幕。",
            href: "@sub1",
          },
          {
            art: "wheel",
            name: "Meowcal Sub 2",
            body: "让现成的字幕自动对上视频。",
            href: "@sub2",
          },
        ],
      },
    ],
  },
};
