// 产品官网的简体中文文案，结构与 content.en.mjs 一一对应。

const SUB1_REPO = "https://github.com/PeterShanxin/Meowcal-Sub";
const SUB2_REPO = "https://github.com/PeterShanxin/Meowcal-Sub-2";

export default {
  lang: "zh-CN",
  ogLocale: "zh_CN",
  languageName: "简体中文",
  skipLink: "跳到正文",
  navLabel: "产品",
  languageShort: "中文",
  languageLabel: "语言",
  source: "GitHub",
  downloadLabel: "下载 Windows 版",
  contentsLabel: "本页内容",
  howLabel: "看看怎么用",
  footer: {
    links: [
      { label: "Meowcal Sub 源码", href: SUB1_REPO },
      { label: "Meowcal Sub 2 源码", href: SUB2_REPO },
      { label: "名称与图标的使用", href: `${SUB1_REPO}/blob/main/TRADEMARKS.md` },
      { label: "反馈问题", href: "@issues" },
    ],
  },

  sub1: {
    title: "Meowcal Sub · 妙影 – Windows 本地屏幕字幕翻译",
    description:
      "Meowcal Sub · 妙影识别屏幕上已有的字幕，在你的电脑上完成 AI 翻译，并悬浮显示译文。免费开源，支持 Windows 10 22H2 和 Windows 11 的 x64 与 ARM64，无需账号或 API 密钥。",
    name: "Meowcal Sub · 妙影",
    navName: "Meowcal Sub · 妙影",
    // Reads “多语言翻译神器”; the words pass once in place of its first line.
    tagline: {
      rest: "多语言",
      words: ["看日剧的", "看韩剧的", "看美剧的", "看番剧的", "看网课的", "看直播的"],
      fixed: "翻译神器",
    },
    // Reads “……还免费无广。”; the words take turns in place of its end.
    promise: {
      text: "圈一下字幕，译文就出来了。本地翻译，隐私有保障，还",
      words: ["免费。", "无广。"],
      end: "免费无广。",
    },
    actions: {
      x64: { label: "下载 x64 版", hint: "Intel / AMD 电脑" },
      arm64: { label: "下载 ARM64 版", hint: "骁龙等 ARM 电脑" },
      warning:
        "Windows 弹警告时，点 **更多信息**，再点 **仍要运行**。[为什么会弹？](#windows-warning)",
      store: {
        prefix: "或从",
        label: "Microsoft Store",
        suffix: "下载",
        hint: "不弹警告，自动更新",
        note: { text: "每次更新都要等微软审核，可能比 GitHub 版晚一些", label: "商店版本说明" },
      },
      meta: "版本 {version} · Windows 10 22H2 和 11 公开测试版 · 以 AGPL-3.0-only 协议免费开源",
      links: [
        {
          label: "翻译模型使用条款",
          href: `${SUB1_REPO}/blob/main/LICENSE-NOTICE.md#separately-downloaded-translation-model`,
        },
        { label: "更新说明与全部安装文件", href: "{notes}" },
        { label: "使用指南", href: `${SUB1_REPO}/blob/main/docs/USAGE.zh-CN.md` },
        { label: "源代码", href: `${SUB1_REPO}/blob/main/README.zh-CN.md` },
      ],
    },
    scene: {
      alt: "影片画面里，外语字幕被圈了出来，下方的悬浮字幕显示中文译文“海面很平静，我们还有时间。”",
      from: ["日语", "韩语", "英语", "日语", "法语", "西班牙语"],
      to: "简体中文",
      lines: [
        "海は静かだ。まだ時間はある。",
        "바다가 고요해. 아직 시간이 있어.",
        "The sea is quiet. We still have time.",
        "静かな海だね。まだ間に合うよ。",
        "La mer est calme. On a encore le temps.",
        "El mar está en calma. Aún hay tiempo.",
      ],
      line: "海面很平静，我们还有时间。",
    },
    sections: [
      {
        type: "film",
        id: "how-it-works",
        heading: "三步就能看",
        items: [
          { title: "装好", body: "第一次打开时，跟着向导把翻译引擎下好。", art: "box" },
          {
            title: "圈出字幕",
            body: "只圈字幕那一块，不用圈整个画面。",
            image: "sub1-selection",
            alt: "字幕区域选择界面：一个方框圈住字幕，下方是“确认并开始”等按钮。",
          },
          { title: "开看", body: "译文浮在视频上，不用来回切窗口。", art: "sofa" },
        ],
        fold: {
          label: "详细步骤",
          points: [
            {
              title: "装好",
              body: "打开应用，跟着设置向导走。向导会下载本地翻译引擎，再测试能不能用。装好后，选好原字幕的语言和你想看的语言。",
            },
            {
              title: "圈出字幕",
              body: "把应用窗口移到正在播视频的那块屏幕，点击 **选择字幕区域**。只圈住原字幕，不要圈整个视频，再点击 **确认并开始**。",
            },
            {
              title: "开看",
              body: "译文会显示在悬浮字幕里。文字大小、深色或浅色背景、背景不透明度，都在 **字幕样式** 里调。看完后点击 **退出翻译** 或 **停止翻译**。",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "languages",
        heading: "22 种语言的字幕，圈住就能翻",
        body: "不用另找字幕文件。想看哪种译文，有 36 种语言可以选。",
        birds: {
          heard: ["もう行く？", "벌써 가?", "Leaving?", "Tu pars ?", "¿Ya te vas?", "Già vai?"],
          told: "这就走？",
          alt: "两只小鸟，一只说外语，另一只用中文说出同一句话。",
        },
        fold: {
          label: "支持哪些语言",
          paragraphs: [
            "**开箱即用：**简体中文、繁体中文、日语、英语、西班牙语、法语、德语、捷克语、荷兰语、菲律宾语、印度尼西亚语、意大利语、马来语、波兰语、葡萄牙语。",
            "**首次设置时勾选，下好识别包就能用：**韩语、哈萨克语、蒙古语、俄语、乌克兰语、泰米尔语、泰语。",
            `字幕由内置的 PP-OCRv6 识别，也可以改用 Windows OCR，再由腾讯 HY-MT 模型在本机翻译。不同语言之间，翻译质量会有差别。全部 36 种译文语言见[使用指南](${SUB1_REPO}/blob/main/docs/USAGE.zh-CN.md)。`,
          ],
        },
      },
      {
        type: "feature",
        id: "privacy",
        heading: "本地翻译，画面不上传",
        body: "识别和翻译默认都在你自己的电脑上完成。不用注册账号，也不用填 API key。",
        art: "sleep",
        fold: {
          label: "隐私说明",
          points: [
            {
              title: "默认在本机运行",
              body: "画面捕获、文字识别和翻译都在本机完成。可选的云 AI 名称识别（测试版）默认关闭。用自己的密钥开启后，近期识别的文字会发给你选的服务商。开启「翻译任意文字」时，也可能包含非字幕文字。",
            },
            {
              title: "只在需要时联网",
              body: "设置时下载组件、更新、主动发送反馈、在支持的版本自愿分享使用统计，或主动开启云 AI 名称识别时。",
            },
            {
              title: "可选使用统计",
              body: "使用统计由你自愿开启，未经明确同意不会发送。v0.20.0 不发送使用统计。从 v0.20.1 起，首次设置或首页会在适当时机询问一次；既有关闭选择保持关闭，除非你主动开启。不发送字幕原文、译文或截图。",
            },
          ],
          note: "完成设置后，文字识别和翻译在本机运行。开启可选的云 AI 名称识别后，会发送近期识别的文字，不发送视频或截图。想断网观看，视频也需要提前下载。默认日志记录耗时、支持代码等运行信息；主动开启「详细」日志后，还会在本机保存截图和字幕文字。",
          columns: [
            {
              title: "留在你的电脑上",
              items: [
                "圈选区域的画面捕获",
                "文字识别（OCR）",
                "翻译推理",
                "悬浮字幕显示",
                {
                  summary: "会话记录",
                  details: [
                    "应用启动时会删除超过七天的记录。只有最近一次开启分享后新开始并已完成的翻译会话才会计入使用统计。在 v0.18.2 及更早版本中，关闭日志后的会话不计入。从 v0.19.0 起只在内存中计数：应用不保存会话记录，关闭应用时丢弃未发送的计数。",
                  ],
                },
              ],
            },
            {
              title: "需要联网的情况",
              items: [
                "设置或修复时下载引擎与模型，以及你选择安装的字幕识别包",
                "必要时安装 Windows 识别语言",
                "应用更新检查与下载",
                {
                  summary: "你主动发送的反馈",
                  details: [
                    "发送反馈前，应用会告诉你哪些内容会在 GitHub 上公开。加密诊断资料只有维护者能看。Issue 关闭 30 天后，服务端会删除加密副本。",
                  ],
                },
                {
                  summary: "云 AI 名称识别（测试版），在支持的版本中默认关闭",
                  details: [
                    "只有开启「用云 AI 优化名称识别」（测试版）并保存你自己的 API 密钥后才会联网。开启期间，最近几行字幕会发送给你选择的服务商，适用该服务商的条款和计费。若同时开启「翻译任意文字」，发送的是所选区域里识别到的任何文字。密钥保存在 Windows 凭据管理器中。",
                  ],
                },
                {
                  summary: "使用统计",
                  details: [
                    "不开启就不会发送。从 v0.20.1 起，安装的最后一页会询问；更新前没有分享的用户，首页会再问一次。已经在分享的用户仍只发送当初同意的内容。v0.20.0 不发送使用统计。点「设置 → 隐私 → 统计详情」查看发送的数据。关闭分享可取消待发送的摘要，服务端已收到的计数无法撤回。",
                    `为帮助我们决定先改进哪些语言、先修复哪些问题，应用每 24 小时最多发送一次[会话统计](${SUB1_REPO}/blob/main/docs/USAGE.zh-CN.md#使用统计)，按语言组合、识别器、硬件、耗时等分组，也统计受六类问题影响的会话次数。在 v0.20.1 或更新版本中开启分享后，上报日期和是否当天、本月首次上报会用来估计活跃设备数。摘要不含字幕原文、译文、截图、日志、个人信息、设备或安装标识。`,
                    "服务端用 IP 地址限制请求频率，统计数据库不保存 IP 地址，统计后会丢弃摘要正文。为避免重试时重复计数，每份摘要的随机编号保留八天。汇总数字长期保留，旧格式的每日汇总保留 13 个月。",
                    "拟议更新按 UTC 日期和月份的首次上报、首次错误标记估计活跃安装数及受错误影响的安装数，不发送安装编号。漏报、重装或重新开启可能影响估计值。新版本汇总数字长期保留；旧版的按月去重记录（如有）按原规则到期删除。",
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
        heading: "字幕的样子，你说了算",
        body: "文字大小、背景深浅、透明度，都能边看边调。",
        image: "sub1-style",
        alt: "字幕样式页面：影片画面上的实时预览，以及文字大小、文字颜色、背景、不透明度和位置的设置。",
      },
      {
        type: "feature",
        id: "care",
        heading: "出了问题，自己就能修好",
        body: "打开设置里的**检查与修复**，它会找出哪里坏了，再把翻译引擎修好。",
        art: "tangled",
        fold: {
          label: "安装与更新",
          paragraphs: [
            "设置向导会下载翻译引擎，每个文件都检查过才启用。",
            "有新版本时，在应用里就能更新，安装前会先验证签名。",
          ],
        },
      },
      { type: "download", id: "download" },
      {
        type: "needs",
        id: "requirements",
        heading: "电脑配置要求",
        art: "popcorn",
        specs: [
          { term: "系统", detail: "Windows 11 或 Windows 10 22H2，x64 或 ARM64" },
          { term: "内存", detail: "至少 8 GiB" },
          { term: "硬盘", detail: "至少留 3 GiB 空闲" },
          { term: "首次下载", detail: "约 1.1 GB，需要联网" },
        ],
        fold: {
          label: "完整要求和注意事项",
          columns: [
            {
              title: "你需要准备",
              items: [
                "Windows 11，或 v0.16.1 起的 Windows 10 22H2，x64 或 ARM64。在 Windows 10 上识别时，屏幕四周会显示一圈黄框，这是系统限制，不影响识别。",
                "Windows 报告的系统内存至少 8 GiB，引擎安装所在磁盘至少有 3 GiB 空闲空间。翻译速度取决于电脑性能和文本。",
                "首次设置需要联网，下载本地翻译模型，约 1.1 GB。连不上 Hugging Face 时会改用经过校验的镜像。",
                "使用 Windows OCR 时，需要为原字幕语言安装对应的 Windows 识别语言。识别韩语时，「自动」模式优先使用已安装的韩语识别包，包不可用时改用 Windows OCR。俄语、乌克兰语、哈萨克语、蒙古语、泰米尔语和泰语只能用各自的识别包识别。「兼容」模式始终使用 Windows OCR。",
              ],
            },
            {
              title: "观看时注意",
              items: [
                "每次只翻译一个屏幕，以圈选字幕区域时应用所在的屏幕为准。",
                "字幕区域是固定的屏幕区域。移动视频或改变画面大小后，需要重新圈选。",
                "识别效果取决于原文语言、文字清晰度，以及屏幕捕获实际能看到什么。艺术字体、快速变化的文字或受保护的视频，可能造成漏识别或错误。",
              ],
            },
          ],
        },
      },
      {
        type: "faq",
        id: "faq",
        art: "cup",
        heading: "常见问题",
        items: [
          {
            id: "windows-warning",
            q: "打开安装包时，Windows 为什么弹警告？",
            a: "安装包还没有发布者证书签名，Windows 认不出是谁发布的，就会先拦一下。点 **更多信息**，再点 **仍要运行**，就能继续安装。",
            sketch: {
              alt: "Windows 警告的两张示意图。第一张圈出“更多信息”。第二张列出应用和未知发布者，并圈出“仍要运行”。",
              caption: "示意图",
              title: "Windows 已保护你的电脑",
              body: "Microsoft Defender SmartScreen 阻止了无法识别的应用启动。运行此应用可能会导致你的电脑存在风险。",
              more: "更多信息",
              app: "应用：Meowcal.Sub_{version}_x64-setup.exe",
              publisher: "发布者：未知发布者",
              run: "仍要运行",
              refuse: "不运行",
            },
            more: `请只从本页或 [GitHub 发布页]({notes})下载安装包。想确认它就是发布的那个文件，可以[核对 SHA-256](${SUB1_REPO}/blob/main/docs/USAGE.zh-CN.md#校验下载)。从[微软商店]({store})安装，不会弹这个警告。`,
          },
          {
            q: "视频没有字幕，能帮我生成吗？",
            a: "不能。妙影只翻译画面上已有的文字。视频没有字幕时，要先用语音转文字工具生成一份。拿不准用哪款，可以看看[怎么选](@compare)。",
          },
          {
            q: "断网能用吗？",
            a: "能。先联网完成首次设置，装好要用的识别包或 Windows OCR 语言组件，之后识别和翻译都不用联网。看在线视频、更新应用还是要联网。",
          },
          {
            q: "真的免费吗？",
            a: "免费。妙影以 AGPL-3.0-only 协议开源。本地翻译不用账号、API 密钥，也不用订阅，不会按次收费。只有可选的云 AI 名称识别，要用你自己的服务商密钥。",
          },
          {
            q: "网页和幻灯片能翻吗？",
            a: "能。在设置里打开 **翻译任意文字**（默认关闭），圈住的文字不是字幕也会翻译。效果要看文字清不清楚、语言支不支持，以及画面能不能捕获到。",
          },
          {
            q: "还要装别的 Meow 应用吗？",
            a: "不用。妙影自带 Meowcal Core 运行环境，装它一个就够。Meowcal Sub 2 和 MeowWatch 是另外两款应用，想用再装。",
          },
        ],
      },
      {
        type: "links",
        id: "more",
        heading: "还可以看看",
        items: [
          {
            art: "headphones",
            name: "只有外语字幕，怎么看中文？",
            body: "直接翻译画面上的字幕，不用再找 SRT 文件。",
            href: "@hardcoded",
          },
          {
            art: "noodles",
            name: "Sub1、Sub2 怎么选？",
            body: "一个直接翻译屏幕上的字幕，一个让现成的字幕自动对上视频。",
            href: "@compare",
          },
          {
            art: "wheel",
            name: "Meowcal Sub 2",
            body: "字幕组做好的字幕，它帮你自动对上视频。",
            href: "@sub2",
          },
          {
            art: "watching",
            name: "MeowWatch",
            body: "和朋友同步看片，边看边聊。",
            href: "https://github.com/PeterShanxin/MeowWatch",
          },
        ],
      },
    ],
  },

  sub2: {
    title: "Meowcal Sub 2 – 搜索现成字幕，自动对齐视频",
    description:
      "电影、剧集已经有字幕组做好的翻译？Meowcal Sub 2 帮你搜索现成字幕，自动对齐视频播放进度，在 Windows 上看上精心制作的字幕。",
    name: "Meowcal Sub 2 · 妙影2",
    navName: "Meowcal Sub 2",
    tagline: "好字幕，自动对上你的视频。",
    promise: "挑一份喜欢的字幕，对时间轴的事交给它。",
    actions: {
      store: { label: "Microsoft Store", hint: "自动更新" },
      latest: { label: "从 GitHub 下载", hint: "安装版或便携版，x64 与 ARM64" },
      meta: "本页介绍版本 {version} · Windows x64 与 ARM64 · 以 AGPL-3.0-only 协议免费开源",
      links: [
        { label: "使用指南", href: `${SUB2_REPO}/blob/main/docs/user-guide.zh-CN.md` },
        { label: "源代码", href: SUB2_REPO },
      ],
    },
    figure: {
      image: "sub2-studio",
      alt: "Meowcal Sub 2 工作台：示例影片 Paper Lanterns 的会话已准备好，源字幕和目标字幕已选定，每一行都有译文，“开始识别并同步”按钮可用。",
    },
    sections: [
      {
        type: "film",
        id: "how-it-works",
        heading: "三步就能看",
        items: [
          { title: "选好语言", body: "先选画面上的语言，再选你想看的语言。", art: "box" },
          { title: "挑一份字幕", body: "搜片名，挑一份你喜欢的。", art: "headphones" },
          { title: "开看", body: "圈住播放器里的字幕，译文就跟着走。", art: "sofa" },
        ],
        fold: {
          label: "详细步骤",
          points: [
            {
              title: "选好语言",
              body: "先选择画面上的字幕语言和你想看的语言。要搜索字幕文件，可在**设置**中启用字幕源。",
            },
            {
              title: "挑一份字幕",
              body: "搜索片名，选择找到的字幕。如果没设置字幕源账号或搜不到片名，点**翻译屏幕上的字幕**。",
            },
            {
              title: "开看",
              body: "圈住播放器中的字幕，然后开始会话。工作台会变成字幕条。看完后把鼠标移到字幕上，点 **停止同步**。",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "sync",
        heading: "片子播到哪，字幕跟到哪",
        body: "它看着画面上的字幕，认出播到了哪一句，再显示对应的译文。",
        art: "wheel",
        fold: {
          label: "只有一份字幕文件时",
          points: [
            {
              title: "只有译文文件",
              body: "应用先翻译画面上的几句对白。确认它们在文件里的位置后，悬浮字幕条就从那里开始，按文件的时间显示译文。",
            },
            {
              title: "只有原文文件",
              body: "应用先翻译眼前这句，同时把剩下的翻完。整份翻好后，字幕条会从你正在看的地方接着走。",
            },
            {
              title: "一份都没有",
              body: "直接在本地翻译画面上的字幕，有 36 种语言可以选。",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "next-episode",
        heading: "点一下，接着看下一集",
        body: "最近看过的片子都在首页。点**下一集**就能接着看，换季也没问题。",
        art: "noodles",
        fold: {
          label: "回到看过的那一集",
          paragraphs: [
            "点片名就能回到上次那一集。之前的字幕找不到了，可以另选一份。播放记录只存在这台电脑上。",
          ],
        },
      },
      {
        type: "feature",
        id: "adjust",
        heading: "边看边调，不用暂停",
        body: "鼠标移到字幕上，就能调时间、换样式、换语言。字幕放哪里，拖过去就行。",
        art: "tangled",
        fold: {
          label: "更多调整方法",
          points: [
            {
              title: "修正字幕文件",
              body: "同步前可以改 SRT 和 WebVTT 字幕的文字和时间，还能预览时间校正的效果。开始后用的就是改好的那份。",
            },
            {
              title: "出了问题，一个地方就能修",
              body: "**设置 → 检查与修复** 会检查翻译、识别和字幕匹配，先用电脑上已有的文件修复，不够才询问是否下载。",
            },
          ],
        },
      },
      { type: "download", id: "download" },
      {
        type: "needs",
        id: "requirements",
        heading: "用之前要准备什么",
        art: "popcorn",
        specs: [
          { term: "系统", detail: "Windows 11 或 Windows 10 22H2，x64 或 ARM64" },
          { term: "搜索字幕", detail: "OpenSubtitles 或 SubDL 的 API 密钥，或 ASSRT 令牌" },
          { term: "本地翻译", detail: "在设置中下载约 1.1 GB 的模型" },
        ],
        fold: {
          label: "完整要求和注意事项",
          note: "Meowcal Sub 2 可以单独用，不用先装 Meowcal Sub。",
          columns: [
            {
              title: "你需要准备",
              items: [
                "Windows 11 或 Windows 10 22H2，x64 或 ARM64，并安装 Microsoft WebView2。",
                "使用 Windows OCR 时，需要与画面文字对应的语言包。PP-OCRv6 无需语言包，即可识别英语、中文、日语、西班牙语、法语、德语、意大利语、葡萄牙语和波兰语等。俄语、乌克兰语和泰语等需要一个小的识别包，可在 **设置 → 检查与修复** 里安装。",
                "要搜索字幕，至少填一个字幕源的密钥或令牌。",
                "要使用本地翻译，请在设置中下载模型（约 1.1 GB）。原文和译文文件配齐时，可以直接跟播。只有译文文件时，需要模型帮助找到当前场景。",
              ],
            },
            {
              title: "观看时注意",
              items: [
                "OCR 与匹配效果取决于视频、字幕版本、语言和圈选区域。",
                "受保护的视频画面可能无法捕获。",
              ],
            },
          ],
        },
      },
      {
        type: "feature",
        id: "privacy",
        heading: "字幕和记录都留在本地",
        body: "识别和翻译都在你自己的电脑上完成，字幕文件和播放记录也存在这台电脑里。",
        art: "sleep",
        fold: {
          label: "数据与联网",
          note: `日志中可能出现片名、错误信息和其他敏感内容，分享前请先脱敏。详见[安全策略](${SUB2_REPO}/blob/main/SECURITY.md)。`,
          columns: [
            {
              title: "留在你的电脑上",
              items: [
                "文字识别（OCR）",
                "翻译推理",
                "配置、字幕文件、最近看过的片子和日志保存在本机",
              ],
            },
            {
              title: "需要联网的情况",
              items: [
                "向你启用的字幕源搜索并下载字幕",
                "可选的 TMDb 元数据和 Google Fonts",
                "安装引擎与模型",
                "Microsoft Store 或 GitHub 安装版的应用更新",
              ],
            },
          ],
        },
      },
      {
        type: "links",
        id: "more",
        heading: "还可以看看",
        items: [
          {
            art: "cup",
            name: "Sub1、Sub2 怎么选？",
            body: "一个直接翻译屏幕上的字幕，一个让现成的字幕自动对上视频。",
            href: "@compare",
          },
          {
            art: "birds",
            name: "Meowcal Sub · 妙影",
            body: "圈一下画面上的字幕就能看译文，不用另找字幕文件。",
            href: "@sub1",
          },
          {
            art: "watching",
            name: "MeowWatch",
            body: "和朋友同步看片，边看边聊。",
            href: "https://github.com/PeterShanxin/MeowWatch",
          },
        ],
      },
    ],
  },
};
