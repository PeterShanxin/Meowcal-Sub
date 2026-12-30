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
    promise: "圈出画面里的字幕，译文就在下面。免费，在你电脑上翻译。",
    actions: {
      x64: { label: "下载 x64 版", hint: "Intel / AMD 电脑" },
      arm64: { label: "下载 ARM64 版", hint: "骁龙等 ARM 电脑" },
      warning:
        "Windows 弹警告时，点 **更多信息**，再点 **仍要运行**。[为什么会弹？](#windows-warning)",
      store: {
        label: "Microsoft Store",
        hint: "不弹警告，自动更新",
        note: { text: "通过微软审核后更新，可能晚于 GitHub 版", label: "商店版本说明" },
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
      to: "中文（简体）",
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
        heading: "三步，开始看",
        items: [
          { title: "装好", body: "第一次打开，跟着向导下载翻译引擎。", art: "box" },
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
              body: "打开应用，按设置向导完成设置。向导会下载并测试本地翻译引擎。完成后，选择原字幕语言和想阅读的语言。",
            },
            {
              title: "圈出字幕",
              body: "将应用主窗口移到播放视频的屏幕，点击 **选择字幕区域**。圈住原字幕，而不是整个视频，再点击 **确认并开始**。",
            },
            {
              title: "开看",
              body: "通过悬浮字幕阅读译文。在 **字幕样式** 调整文字大小、深色／浅色背景和背景不透明度。结束后点击 **退出翻译** 或 **停止翻译**。",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "languages",
        heading: "22 种语言，它都认得",
        body: "圈住字幕就能翻，不用另找字幕文件。译文有 36 种语言可选。",
        birds: {
          heard: ["もう行く？", "벌써 가?", "Leaving?", "Tu pars ?", "¿Ya te vas?", "Già vai?"],
          told: "这就走？",
          alt: "两只小鸟，一只说外语，另一只用中文说出同一句话。",
        },
        fold: {
          label: "支持哪些语言",
          paragraphs: [
            "**开箱即用：**简体中文、繁体中文、日语、英语、西班牙语、法语、德语、捷克语、荷兰语、菲律宾语、印度尼西亚语、意大利语、马来语、波兰语、葡萄牙语。",
            "**设置时勾选，下载识别包后可用：**韩语、哈萨克语、蒙古语、俄语、乌克兰语、泰米尔语、泰语。",
            `字幕由内置的 PP-OCRv6 识别，也可以改用 Windows OCR，再由腾讯 HY-MT 模型在本机翻译。翻译质量因语言组合而异。全部 36 种译文语言见[使用指南](${SUB1_REPO}/blob/main/docs/USAGE.zh-CN.md)。`,
          ],
        },
      },
      {
        type: "feature",
        id: "privacy",
        heading: "翻译就在你的电脑上",
        body: "识别和翻译都在本机完成，画面默认不外传。不用账号，也不用 API key。",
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
              body: "设置时下载组件、更新、主动发送反馈、在支持的版本自愿分享统计，或主动开启云 AI 名称识别时。",
            },
            {
              title: "可选使用统计",
              body: "现有支持版本需要主动同意。拟议更新采用默认开启通知，正式启用前完成隐私审查；既有关闭选择不会改变。不发送字幕原文、译文或截图。",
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
                    "只有获准分享统计的稳定版会在你主动同意后发送摘要。点「设置 → 隐私 → 统计详情」可预览待发送的摘要。关闭分享可取消待发送的摘要，服务端已收到的计数无法撤回。",
                    `为帮助我们决定先改进哪些语言、先修复哪些问题，应用每 24 小时最多发送一次[会话统计](${SUB1_REPO}/blob/main/docs/USAGE.zh-CN.md#使用统计)，按语言组合、识别器、硬件、耗时等分组，也统计受六类问题影响的会话次数。摘要不含字幕原文、译文、截图、日志、个人信息、设备或安装标识。`,
                    "服务端用 IP 地址限制请求频率，不保存 IP 地址，统计后会丢弃摘要正文。为避免重试时重复计数，每份摘要的随机编号保留八天。旧版每日汇总数据仍保留 13 个月。",
                    "拟议更新通过每月更换的随机安装编号统计活跃上报设备和遇到错误的设备。不发送账号或硬件编号，每天及每月结束后删除对应的去重记录，新版本汇总数字长期保留。只有获准此范围的正式版才会显示简短的默认开启通知，已有关闭选择保持不变。",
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
        body: "大小、深浅、透明度，边看边调。",
        image: "sub1-style",
        alt: "字幕样式页面：叠在影片画面上的实时预览、文字大小滑块、深色／浅色背景选项，以及背景不透明度滑块。",
      },
      {
        type: "feature",
        id: "care",
        heading: "出了小毛病，点一下就修",
        body: "设置里的**检查与修复**会找出问题，把翻译引擎恢复好。",
        art: "tangled",
        fold: {
          label: "安装与更新",
          paragraphs: [
            "设置向导会下载翻译引擎，用之前逐个校验文件是否完整。",
            "新版本直接在应用内更新，安装前会验证签名。",
          ],
        },
      },
      { type: "download", id: "download" },
      {
        type: "needs",
        id: "requirements",
        heading: "开始之前",
        art: "popcorn",
        specs: [
          { term: "系统", detail: "Windows 11 或 Windows 10 22H2，x64 或 ARM64" },
          { term: "内存", detail: "8 GiB 以上" },
          { term: "空闲空间", detail: "3 GiB" },
          { term: "首次设置", detail: "联网下载约 1.1 GB" },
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
            a: "安装包没有发布者证书签名，Windows 不认识发布者，所以会先拦下来。点 **更多信息**，再点 **仍要运行**，安装就开始了。",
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
            q: "Meowcal Sub 能为没有字幕的视频生成字幕吗？",
            a: "妙影翻译画面中已有的文字。视频完全没有字幕时，需要先用语音转文字工具生成字幕。也可以查看[字幕工具选择指南](@compare)。",
          },
          {
            q: "可以离线使用吗？",
            a: "可以。先完成引擎设置，并装好所需的识别包或 Windows OCR 语言组件。之后识别和翻译在本机完成；在线视频播放和应用更新仍需要联网。",
          },
          {
            q: "是免费的吗？",
            a: "是。Meowcal Sub 以 AGPL-3.0-only 协议开源。本地翻译无需账号、API 密钥或订阅，也没有按次翻译费用。可选的云 AI 名称识别需要自备服务商密钥。",
          },
          {
            q: "可以翻译网页或幻灯片吗？",
            a: "设置中的 **翻译任意文字** 放宽字幕专用筛选，可翻译选区内的其他可读文字，默认关闭。效果仍取决于文字清晰度、语言支持和屏幕捕获是否可用。",
          },
          {
            q: "需要其他 Meow 应用吗？",
            a: "不需要。Meowcal Sub 使用随应用提供的 Meowcal Core 运行环境。Meowcal Sub 2 使用另一种字幕工作流，MeowWatch 用于一起观看，两者都不是运行前提。",
          },
        ],
      },
      {
        type: "links",
        id: "more",
        heading: "接着逛逛",
        items: [
          {
            art: "headphones",
            name: "只有外语字幕，怎么看中文？",
            body: "直接翻译画面中的字幕，不用再找 SRT 文件。",
            href: "@hardcoded",
          },
          {
            art: "noodles",
            name: "Sub1、Sub2 怎么选？",
            body: "看什么都能随看随译，或让现成好字幕自动跟上视频。",
            href: "@compare",
          },
          {
            art: "wheel",
            name: "Meowcal Sub 2",
            body: "用字幕组等创作者做好的字幕，自动对齐视频播放进度。",
            href: "@sub2",
          },
          {
            art: "watching",
            name: "MeowWatch",
            body: "同步看视频，同时使用悬浮聊天。",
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
    tagline: "让好字幕，跟上你的视频。",
    promise: "挑一份喜欢的译文，它自己对上画面。",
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
        heading: "三步，开始看",
        items: [
          { title: "选好语言", body: "画面上是什么语言，你想看什么语言。", art: "box" },
          { title: "挑一份字幕", body: "搜片名，挑一份喜欢的译文。", art: "headphones" },
          { title: "开看", body: "圈住播放器里的字幕，译文自己跟上。", art: "sofa" },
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
        body: "它读画面上的对白，认出现在播到哪一句，再准时放出你选的译文。",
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
              body: "应用优先翻译眼前这句，同时准备其余字幕。整份译好后，字幕条会从你正在看的位置接着播。",
            },
            {
              title: "一份都没有",
              body: "在本机直接翻译画面上的字幕，可以译成 36 种语言。",
            },
          ],
        },
      },
      {
        type: "feature",
        id: "next-episode",
        heading: "一点就看下一集",
        body: "最近看过的片子都在首页。点**下一集**接着看，跨季也行。",
        art: "noodles",
        fold: {
          label: "回到看过的那一集",
          paragraphs: [
            "点片名回到同一集。上次的字幕找不到时，可以另选一份。播放记录只保存在这台电脑上。",
          ],
        },
      },
      {
        type: "feature",
        id: "adjust",
        heading: "边看边调，不用停下来",
        body: "鼠标移到字幕上，就能调时间、换样式、换语言。字幕拖到哪里都行。",
        art: "tangled",
        fold: {
          label: "更多修正方法",
          points: [
            {
              title: "修正字幕文件",
              body: "同步前可编辑 SRT 和 WebVTT 的文本与时间，预览偏移校正，并在已准备的会话中直接使用修正后的副本。",
            },
            {
              title: "出了问题，在一处就能修",
              body: "**设置 → 检查与修复** 会检查翻译、识别和字幕匹配，先用电脑上已有的文件修复，不够才询问是否下载。",
            },
          ],
        },
      },
      { type: "download", id: "download" },
      {
        type: "needs",
        id: "requirements",
        heading: "开始之前",
        art: "popcorn",
        specs: [
          { term: "系统", detail: "Windows 11 或 Windows 10 22H2，x64 或 ARM64" },
          { term: "搜索字幕", detail: "OpenSubtitles 或 SubDL 的 API 密钥，或 ASSRT 令牌" },
          { term: "本地翻译", detail: "在设置中下载约 1.1 GB 的模型" },
        ],
        fold: {
          label: "完整要求和注意事项",
          note: "使用 Meowcal Sub 2 不需要安装 Meowcal Sub。",
          columns: [
            {
              title: "你需要准备",
              items: [
                "Windows 11 或 Windows 10 22H2，x64 或 ARM64，并安装 Microsoft WebView2。",
                "使用 Windows OCR 时，需要与画面文字对应的语言包。PP-OCRv6 无需语言包，即可识别英语、中文、日语、西班牙语、法语、德语、意大利语、葡萄牙语和波兰语等。俄语、乌克兰语和泰语等需要一个小的识别包，可在 **设置 → 检查与修复** 里安装。",
                "至少一项字幕源凭据，用于搜索。",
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
        heading: "都在你自己的电脑上",
        body: "识别和翻译在本机完成，字幕文件和播放记录也留在这台电脑上。",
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
        heading: "接着逛逛",
        items: [
          {
            art: "cup",
            name: "Sub1、Sub2 怎么选？",
            body: "看什么都能随看随译，或让现成好字幕自动跟上视频。",
            href: "@compare",
          },
          {
            art: "birds",
            name: "Meowcal Sub · 妙影",
            body: "圈出画面里的文字，直接看译文，不用另找字幕文件。",
            href: "@sub1",
          },
          {
            art: "watching",
            name: "MeowWatch",
            body: "同步看视频，同时使用悬浮聊天。",
            href: "https://github.com/PeterShanxin/MeowWatch",
          },
        ],
      },
    ],
  },
};
