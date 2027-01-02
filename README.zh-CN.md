<h1 align="center">Meowcal Sub · 妙影</h1>

<p align="center">
  <strong>把屏幕上已有的字幕，翻译成你想读的语言。</strong><br>
  在 Windows 10 22H2 和 Windows 11 上本地识别并翻译字幕。
</p>

<p align="center">
  <a href="https://github.com/PeterShanxin/Meowcal-Sub/releases/latest"><img alt="最新应用版本" src="https://img.shields.io/github/v/release/PeterShanxin/Meowcal-Sub?label=release"></a>
  <img alt="Windows 10 22H2 和 Windows 11，支持 x64 和 ARM64" src="https://img.shields.io/badge/Windows%2010%2022H2%20%7C%2011-x64%20%7C%20ARM64-52627a">
  <a href="LICENSE"><img alt="许可证：AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-52627a"></a>
</p>

<p align="center">
  <a href="#下载"><strong>下载 Windows 版</strong></a>
  &nbsp;·&nbsp; <a href="#开始使用">开始使用</a>
  &nbsp;·&nbsp; <a href="https://meowcal.shanxin.dev/zh-CN/">官网</a>
  &nbsp;·&nbsp; <a href="README.md">English</a>
  &nbsp;·&nbsp; <a href="https://github.com/PeterShanxin/Meowcal-Sub/issues/new/choose">反馈问题</a>
</p>

<p align="center">
  <img src="docs/assets/hero.zh-CN.svg" width="1200" alt="Meowcal Sub · 妙影：全本地运行，保护隐私，无付费。右侧为当前中文主界面。">
</p>

**Meowcal Sub · 妙影**（也有人连写为 MeowcalSub）是一款免费开源的 Windows 应用，
在你的电脑上翻译屏幕上已有的字幕。

圈出视频中的原字幕区域。Meowcal Sub 会识别这块区域的文字，在本机翻译，
再用悬浮字幕显示译文。正常使用不需要另外寻找字幕文件、注册云服务账号或填写 API key。

> **识别画面文字，不识别语音。** 视频需要有可见字幕。
> Meowcal Sub 不会听取音频，也不会为完全没有画面文字的视频生成字幕。

<p align="center">
  <img src="docs/assets/hero.zh-CN.gif" width="1040" alt="动图：在视频里圈出日语字幕，Meowcal Sub 识别这块区域，在下方显示中文译文；换一部视频后，把韩语字幕翻译成中文。">
</p>

<p align="center"><a href="https://github.com/user-attachments/assets/58fbac67-9032-42e2-8d4d-8e4df6c01e59">观看宣传片</a></p>

## 下载

- **[微软商店版](https://apps.microsoft.com/detail/9NNK2X23VLWT)：稳定省心。** 新版通过商店审核后上架，由商店自动更新。
- **GitHub 安装版：更新最先到。** 想第一时间用新版，选下方对应的 x64 或 ARM64 安装包。
- **便携版：解压即用。** 不用安装，下载下面对应的 ZIP 就能运行。

**公开测试版 · v0.20.1** — [更新说明与全部安装文件](https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/v0.20.1)。

| 你的电脑 | 安装包 |
| --- | --- |
| Intel / AMD Windows 电脑 | **[下载 x64（.exe）](https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.20.1/Meowcal.Sub_0.20.1_x64-setup.exe)** |
| 骁龙或其他 Windows on ARM 电脑 | **[下载 ARM64（.exe）](https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.20.1/Meowcal.Sub_0.20.1_arm64-setup.exe)** |

便携 ZIP（解压即用）：[x64](https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.20.1/Meowcal.Sub_0.20.1_x64-portable.zip) · [ARM64](https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.20.1/Meowcal.Sub_0.20.1_arm64-portable.zip).

国内镜像：安装包 [x64](https://dl.shanxin.dev/meowcal-sub/v0.20.1/Meowcal.Sub_0.20.1_x64-setup.exe) · [ARM64](https://dl.shanxin.dev/meowcal-sub/v0.20.1/Meowcal.Sub_0.20.1_arm64-setup.exe)，便携版 [x64](https://dl.shanxin.dev/meowcal-sub/v0.20.1/Meowcal.Sub_0.20.1_x64-portable.zip) · [ARM64](https://dl.shanxin.dev/meowcal-sub/v0.20.1/Meowcal.Sub_0.20.1_arm64-portable.zip)，[`SHA256SUMS.txt`](https://dl.shanxin.dev/meowcal-sub/v0.20.1/SHA256SUMS.txt)。和 GitHub 上是同一批签名文件，GitHub 打不开或很慢时用它。

MSI 安装包和 `SHA256SUMS.txt` 校验文件也在该发布页。
更新版本请看[最新应用发布页](https://github.com/PeterShanxin/Meowcal-Sub/releases/latest)。
使用安装版不需要自行安装 Rust、Node.js 或 Meowcal Core。

**引擎要求：** Windows 报告的系统内存至少 **8 GiB**，
引擎安装所在磁盘至少有 **3 GiB 空闲空间**。这是设置时的检查门槛，
不是流畅运行的保证；还要为视频播放器留出余量。

**Windows 10：** 从 v0.16.1 起支持 Windows 10 22H2（build 19045）。
在 Windows 10 上识别时，屏幕四周会显示一圈黄框。这是系统限制，不影响识别。

首次设置需要约 **1.1 GB** 的翻译模型。缓存和保留的旧版本还需要额外磁盘空间。
内置的 PP-OCRv6 不需要 Windows 语言组件。使用 Windows OCR 时，需要安装原字幕语言的 Windows 识别包。

**尚未发布 · 首次设置。** 安装包包含基础翻译运行环境。先选择原字幕和译文语言。下载页只会预选当前缺少的识别包。可以另选其他包，也可以全选。符合条件的设备还可以安装可选加速组件。

**Windows 可能提示“未知发布者”。** GitHub 独立安装包尚未使用 Authenticode 签名。
请只从本仓库下载，并将文件的 SHA-256 与发布页校验文件比对；不要全局关闭 Windows 安全防护。
[安装与校验帮助 →](docs/USAGE.zh-CN.md#安装)

## 开始使用

**界面语言：** 在 **设置 → 通用 → 界面语言** 中选择 **跟随系统**、
**English** 或 **简体中文**，立即生效并保存。界面语言不影响原字幕和目标语言。
以下步骤使用中文界面。详见[使用指南](docs/USAGE.zh-CN.md#界面语言)。

1. **设置翻译。** 打开应用，让设置向导安装并测试翻译引擎。
   完成后，在首页选择原字幕语言和目标语言。
2. **开始翻译。** 将应用主窗口移到播放视频的屏幕，点击 **开始翻译**，
   妙影会自己找到屏幕上的字幕。想自己选区域，先关掉 **自动寻找字幕**，
   点击 **选择字幕区域**，圈住原字幕，而不是整个视频。
3. **观看。** 通过悬浮字幕阅读译文。在 **字幕样式** 调整字号和深色／浅色底板；
   结束后点击 **退出翻译** 或 **停止翻译**。

![流程示意图：圈选已有字幕，在本机识别文字，在本机通过 HY-MT 翻译，再显示悬浮字幕。](docs/assets/architecture.zh-CN.svg)

[设置、故障排查与常见问题 →](docs/USAGE.zh-CN.md)

## 为观看而做

<p align="center">
  <img src="docs/assets/screenshot-overlay.png" width="720" alt="Meowcal Sub 演示画面：英文字幕 “The last ferry leaves before sunrise.”，下方悬浮字幕显示中文译文。">
</p>

| 你需要什么 | Meowcal Sub 怎么做 |
| --- | --- |
| 看懂画面里的字幕，不想再找字幕文件 | 用内置的 PP-OCRv6 读取屏幕上的字幕区域，也可以改用 Windows OCR。 |
| 不把识别内容和译文交给云服务 | OCR 与腾讯 HY-MT 翻译都在本机运行。 |
| 不离开视频就能阅读译文 | 始终置顶的悬浮字幕，支持调整字号与深色／浅色底板。 |
| 偶尔翻译字幕以外的可读文字 | 在 Settings 开启 **Translate any text**，放宽字幕专用筛选；默认关闭。 |
| 安装与维护本地引擎 | 设置向导、文件完整性校验、引擎修复，以及带签名验证的应用内更新。 |

**也有边界。** 每次只翻译一个屏幕，以开始时应用主窗口所在的屏幕为准，无须另选屏幕。
翻译期间移动主窗口不会切换屏幕；需要换屏时，停止翻译并重新开始。
捕获屏幕断开，或其位置、分辨率、缩放发生变化时，翻译会停止，重新开始后才能继续。
识别效果取决于原文语言、文字清晰度，以及屏幕捕获实际能看到什么。
艺术字体、快速变化的文字或受保护的视频，可能造成漏识别或错误。
翻译并非瞬时完成，也不保证完全准确；速度取决于电脑和文本。

新版 Core 接入后，Automatic 会在符合条件的本地后端上各翻译两条短字幕。受支持的骁龙电脑首次开始翻译时可选择下载加速组件。设置中可以查看测量结果或重新校准。

**自动模式会测试这台电脑可用的翻译硬件。** Windows x64 可以使用兼容的 Vulkan 显卡；受支持的骁龙电脑也可以使用可选的 NPU 组件。想用 CPU，可以在「设置 → 翻译 → 运行方案 → 兼容」切换。
[兼容性说明 →](docs/USAGE.zh-CN.md#不同架构的-gpu-支持有何区别)

**尚未发布 · 36 种译文语言。** 译文可选简体中文、繁体中文、日语、韩语、英语、西班牙语、法语、德语、阿拉伯语、孟加拉语、缅甸语、粤语、捷克语、荷兰语、菲律宾语、古吉拉特语、希伯来语、印地语、印度尼西亚语、意大利语、高棉语、马来语、马拉地语、波斯语、波兰语、葡萄牙语、俄语、泰米尔语、泰卢固语、泰语、藏语、土耳其语、乌克兰语、乌尔都语、维吾尔语或越南语。翻译质量因语言组合而异。哈萨克语和蒙古语可以选作原字幕。由于 HY-MT 还不能稳定地用西里尔字母输出这两种语言，暂不提供相应的译文选项。

**尚未发布 · 22 种原字幕语言。** 内置识别器支持简体中文、繁体中文、日语、英语、西班牙语、法语、德语、捷克语、荷兰语、菲律宾语、印度尼西亚语、意大利语、马来语、波兰语和葡萄牙语。自动模式优先使用已安装的韩语识别包。识别包不可用时会尝试 Windows OCR。兼容模式仍使用 Windows OCR。哈萨克语和蒙古语共用一个西里尔字母识别包，俄语和乌克兰语共用另一个。泰米尔语和泰语分别下载各自的识别包。[x64 识别测试结果](docs/evidence/2026-12-12-ocr-reader-intervals-x64.md)

## 隐私与联网

| 留在你的电脑上 | 需要联网的情况 |
| --- | --- |
| 字幕区域的画面捕获、文字识别、翻译推理和悬浮显示 | 引擎／模型安装或修复下载、你选择下载的字幕识别包、必要的 Windows 识别语言安装，应用更新检查与下载、主动发送的反馈、自愿分享的使用统计，以及可选的云 AI 名称识别 |

捕获、识别和翻译在本机运行。反馈表单会预览即将公开到 GitHub Issue 的 Markdown 正文、正文截图和你设为公开的文件。应用和 Windows 版本默认公开，可取消勾选。你选择发送的私密附件和诊断资料会加密，仅维护者可查看；Issue 关闭 30 天后，服务端会删除加密副本。

**云 AI 名称识别默认关闭（下个版本）。** 在「设置 → 翻译 → 名称」下，可以用你自己的 OpenAI、Anthropic、DeepSeek、Google Gemini 或其他兼容 OpenAI 接口的 API 密钥开启「用云 AI 优化名称识别」（测试版）。开启期间，最近几行字幕会发送给该服务商，适用其条款和计费。若同时开启「翻译任意文字」，发送的是所选区域里识别到的任何文字。密钥保存在 Windows 凭据管理器中，不写入设置文件。

**使用统计。** 不开启就不会发送。从 v0.20.1 起，安装的最后一页用两个按钮询问，点哪个都会完成安装。更新前没有分享的用户，首页会再问一次，之后不再询问。已经在分享的用户，在下个版本的首页会看到一行字，说明统计增加了什么。点**同意**才会包含，没点就仍只发送当初同意的内容。v0.20.0 不能发送统计。在「设置 → 隐私」中点「统计详情」，可以查看统计内容以及发送与保存方式。这些计数能帮助我们决定先改进哪些语言和识别器、先修复哪些问题。

- **哪些会话计入统计。** 只统计最近一次开启分享后新开始并已完成的翻译会话。在 v0.18.2 及更早版本中，关闭日志后的会话不计入。从 v0.19.0 起也会计入，但只留在内存里：应用不保存会话记录，关闭应用后，还没发送的计数就会丢弃。应用启动时会删除超过七天的会话记录。
- **发送什么。** 每 24 小时最多发送一次。摘要按应用版本、处理器架构、语言组合、识别方案及其选择方式、实际使用的识别器、翻译硬件、首次切换识别器的原因和耗时区间汇总次数。另有[六类问题](docs/USAGE.zh-CN.md#使用统计)，每类在一次会话中最多计一次。在 v0.20.1 或更新版本中开启分享后，还会发送 UTC 上报日期，以及这次上报和各类问题是否为当天、本月首次。在下个版本中开启分享或点**同意**后，还会发送翻译、重试补上和漏掉的字幕句数、漏掉的原因，以及正在用的主题。活跃设备数是估计值，漏报、重装或重新开启都会影响。摘要不含字幕原文、译文、截图、日志、个人信息、设备或安装标识。
- **服务端保留什么。** 每份摘要都带有格式版本和随机编号。接收端用 IP 地址限制请求频率，不将 IP 地址存入统计数据库，统计后会丢弃摘要正文。为避免重试时重复计数，随机编号保留八天。汇总数字长期保留，旧格式的每日汇总保留 13 个月。
- **以后调整。** 从下个版本起，开启分享或点**同意**后，这些匿名统计再有调整，会先在首页通知再生效，当场就能关闭分享。这只包括次数、时长和设置。字幕内容、截图、片名，以及任何能认出你或设备的信息，都要另外征得你的同意。
- **如何停止分享。** 在「设置 → 隐私」中关闭分享，就能取消待发送的摘要。本机记录在过期前仍可用于反馈。服务端已收到的计数无法撤回。再次开启分享也不会补发以前的记录。

生产日志默认记录支持代码、耗时和计数，不记录字幕文字。
本地日志设置可主动开启“详细”级别，在本机保留截图、OCR 文本和翻译结果，
总量上限 256 MiB。这些文件可能包含隐私内容，不会自动上传。
安装好引擎和识别语言后，OCR 与翻译可以离线运行；在线视频本身仍可能需要联网。

应用启动时至多每天自动检查一次更新，也可以在
**设置 → 关于 → 检查更新** 手动检查（已发布版本在 **设置 → 引擎与更新**）。
应用更新只在你启动更新后下载。更新包签名验证与 Windows 发布者签名不是一回事，
不会消除前面提到的安装警告。

## More Meow tools

面向观看、理解和构建的小工具，各自专注一个任务。

| 项目 | 用来做什么 |
| --- | --- |
| **[Meowcal Sub](https://github.com/PeterShanxin/Meowcal-Sub)** | 直接捕获屏幕字幕并在本地翻译，就是当前这个应用。 |
| **[Meowcal Sub 2](https://github.com/PeterShanxin/Meowcal-Sub-2)** | 搜索字幕，并让字幕会话跟随视频播放进度。 |
| **[MeowWatch](https://github.com/PeterShanxin/MeowWatch)** | 同步看视频，同时使用悬浮聊天。 |
| **[Meowcal Core](core/README.md)** | 面向开发者的共享、版本化的文字识别与本地翻译运行环境；源码位于本仓库。 |

Sub 2 是另一种工作流，不是 Sub 1 用户必须升级到的版本。
Core 是底层运行环境，不是用户需要额外手动安装的应用。

## 技术实现

桌面应用采用 Tauri 2 与 Rust。[Meowcal Core](core/README.md) 负责文字识别（PP-OCRv6 或 Windows OCR）和
托管的 HY-MT 引擎；应用负责捕获、字幕筛选、翻译策略与显示。
本仓库发布 Windows x64 和 ARM64 安装包。

可阅读[架构说明](docs/ARCHITECTURE.md)、
[Core 设计决策](docs/adr/0004-versioned-meowcal-core.md)和
[Core 性能证据](docs/CORE_PERFORMANCE.md)。测量结果对应特定测试条件，
不是对所有电脑的端到端字幕延迟承诺。

## 文档

| 文档 | 用途 |
| --- | --- |
| [使用指南](docs/USAGE.zh-CN.md) · [安装](docs/USAGE.zh-CN.md#安装) · [常见问题](docs/USAGE.zh-CN.md#常见问题) · [故障排查](docs/USAGE.zh-CN.md#故障排查) | 设置项、应用当前状态、故障排查、日志，以及如何安全地反馈问题 |
| [版本说明](docs/releases/) | 每个已发布版本的改动 |
| [架构说明](docs/ARCHITECTURE.md) | 数据流、字幕队列与时序、恢复机制和存储位置 |
| [贡献指南](CONTRIBUTING.md) | 构建、测试和提交改动 |
| [开发约定](docs/AGENT_GUIDE.md) | 工作约定、质量标准和文档维护规则 |
| [评估说明](evals/README.md) | 各层验证方法与测量方法 |
| [Meowcal Core](core/README.md) | Core 的 API 与存储约定 |

使用指南适用于 v0.12.1。
架构、贡献和评估文档跟随 `main` 分支。

## 反馈与参与

[反馈问题或提出改进建议](https://github.com/PeterShanxin/Meowcal-Sub/issues/new/choose)。
请提供应用版本、Windows 构建号、处理器架构和不含隐私的复现步骤。
不要公开贴出捕获的字幕文字、私人截图或含有这些内容的原始日志。
安全漏洞请按 [SECURITY.md](SECURITY.md) 私下报告。

开发请从 [CONTRIBUTING.md](CONTRIBUTING.md) 和
[开发约定](docs/AGENT_GUIDE.md) 开始。准备好 Windows 开发环境后运行：

```powershell
.\scripts\verify.ps1
.\dev-tauri.cmd
```

`.\dev-browser.cmd` 用于浏览器模式开发，不能证明原生捕获、OCR、悬浮层或安装包正常。
主动提交的贡献受 [CLA](CLA.md) 约束。

## 许可证

社区源码采用 **[AGPL-3.0-only](LICENSE)**，另见[应用声明](LICENSE-NOTICE.md)。
遵守 AGPL 使用公开项目无需购买许可证；需要不同条款的组织可采用商业许可。

翻译模型适用独立的[许可与使用条款](LICENSE-NOTICE.md#separately-downloaded-translation-model)。
[名称与图标的使用](TRADEMARKS.md)也单独约定。
