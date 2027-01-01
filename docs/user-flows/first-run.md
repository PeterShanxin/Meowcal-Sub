# First run

<!-- Generated from first-run.json by scripts/user-flows/check.mjs --write. Do not edit. -->

From opening the installer to the first translated subtitle.

Thick arrows are the main path, thin arrows are choices, and dotted arrows are problems.

```mermaid
flowchart TB
  subgraph get_stage["Get the app"]
    site["The product site"]
    smartscreen["Windows does not know the publisher"]
    smartscreen_more["Run anyway appears"]
    installer_language["Installer language"]
    installer_welcome["Installer welcome"]
    installer_folder["Install folder"]
    installer_copied["Files copied"]
    installer_finish["App installed"]
    store["Microsoft Store"]
    portable["Portable ZIP"]
  end
  subgraph choose_stage["Set up"]
    welcome["Welcome"]
    languages["Languages, as first shown"]
    language_list["Picking the original language"]
    downloads["What will be downloaded"]
    settings_unavailable["Settings cannot be read"]
    core_missing["An antivirus removed Core"]
    closed["The app closes"]
    terms["Model terms opened"]
    packs["Extra subtitle packs opened"]
    pack_needed["The chosen language needs a pack"]
    snapdragon["Snapdragon PC"]
  end
  subgraph install_stage["Install the engine"]
    engine["Unpacking the engine"]
    model["Downloading the model"]
    verify["Checking the download"]
    engine_check["Trying the engine"]
    engine_measure["Testing the speed"]
    all_done["The last checks"]
    ready["Setup is done"]
    waiting_data["The download stalls"]
    backup_source["Switching to the backup source"]
    pack_download["Downloading a subtitle pack"]
    npu_skipped["NPU acceleration unavailable"]
    stats_details["Statistics details"]
    pc_unsupported["The PC does not meet the requirements"]
    disk_full["Not enough disk space"]
    no_network["No network"]
    damaged["The download is damaged"]
    pack_failed["A subtitle pack fails"]
    engine_failed["The engine does not start"]
    sample_failed["The sample translation fails"]
  end
  subgraph home_stage["Home for the first time"]
    home["Home"]
    tour_find_1["Finding tour, page 1: automatic finding"]
    tour_find_2["Finding tour, page 2: wrong guesses"]
    tour_find_3["Finding tour, page 3: your own areas"]
    tour_find_4["Finding tour, page 4: turn it on?"]
    home_find["Home with automatic finding on"]
    reader_offer["The new language needs a pack"]
    reader_missing["Home without the pack"]
    engine_checking["Checking files…"]
    engine_folder_failed["Couldn’t save the folder"]
    engine_drive["Connect drive D:"]
    engine_repairing["Repairing the engine"]
    engine_folder["Engine folder not found"]
    needs_repair["The engine needs a repair"]
  end
  subgraph watch_stage["Translate the first line"]
    select["Draw a box around the subtitles"]
    selected["The box is ready"]
    preparing["Loading the model"]
    started["Translation starts"]
    waiting["Waiting for a subtitle"]
    first_translation["The first translated subtitle"]
    select_enter["A suggested box"]
    select_screens["Two screens"]
    too_small["The box is too small"]
    measuring["Home during a speed test"]
    npu_offer["Snapdragon: use acceleration?"]
    start_failed["Translation cannot start"]
    finding["Looking for subtitles"]
    found["Found and translated"]
    tour_areas_1["Areas tour, page 1: add an area"]
    tour_areas_2["Areas tour, page 2: keep translations together"]
    tour_areas_3["Areas tour, page 3: adjust areas"]
    yellow_border["Windows 10: a yellow border"]
    slow["Translation is slow"]
    nothing_read["Nothing is ever read"]
    reader_stopped["Recognition stops"]
  end
  site ==>|"Downloads the installer and opens it"| smartscreen
  smartscreen ==>|"Clicks More info"| smartscreen_more
  smartscreen_more ==>|"Clicks Run anyway"| installer_language
  installer_language ==>|"Clicks OK"| installer_welcome
  installer_welcome ==>|"Clicks Next"| installer_folder
  installer_folder ==>|"Clicks Next and waits a few seconds"| installer_copied
  installer_copied ==>|"Clicks Next"| installer_finish
  installer_finish ==>|"Clicks Finish"| welcome
  site -->|"Picks the Microsoft Store"| store
  site -->|"Picks the portable ZIP"| portable
  store -->|"Clicks Open"| welcome
  portable -->|"Opens Meowcal Sub.exe"| welcome
  welcome ==>|"Clicks Start"| languages
  languages ==>|"Clicks Original subtitles"| language_list
  language_list ==>|"Picks a language and clicks Continue"| downloads
  downloads ==>|"Agrees to the terms and clicks Install"| engine
  welcome -->|"Clicks Cancel or ×"| closed
  welcome -.->|"The app cannot read its settings"| settings_unavailable
  welcome -.->|"Core’s file is gone"| core_missing
  settings_unavailable -->|"Clicks Try again"| welcome
  closed -->|"Opens the app again"| welcome
  downloads -->|"Opens the terms"| terms
  downloads -->|"Opens the pack list"| packs
  downloads -->|"The original language is Russian"| pack_needed
  downloads -->|"The PC has a Snapdragon processor"| snapdragon
  engine ==>|"A few seconds later"| model
  model ==>|"The download reaches 100%"| verify
  verify ==>|"The file is correct"| engine_check
  engine_check ==>|"The engine answers"| engine_measure
  engine_measure ==>|"The test ends"| all_done
  all_done ==>|"The sample translation comes back"| ready
  ready ==>|"Answers the question about statistics"| home
  engine -.->|"Memory or Windows is below the minimum"| pc_unsupported
  engine -.->|"Less than 3 GB free"| disk_full
  model -->|"No data arrives"| waiting_data
  model -->|"The main source fails or is slow"| backup_source
  model -->|"A subtitle pack was ticked"| pack_download
  model -->|"The NPU files cannot be installed"| npu_skipped
  model -.->|"Both sources fail"| no_network
  model -.->|"The checksum does not match"| damaged
  model -.->|"The pack cannot be downloaded"| pack_failed
  all_done -.->|"The engine is not ready in time"| engine_failed
  all_done -.->|"No translation comes back"| sample_failed
  ready -->|"Clicks Details"| stats_details
  waiting_data -->|"Data arrives again"| model
  backup_source -->|"The backup source answers"| model
  pack_download -->|"The pack is installed"| all_done
  npu_skipped -->|"Setup goes on"| all_done
  no_network -->|"Clicks Try again"| model
  no_network -->|"Clicks Cancel setup"| closed
  damaged -->|"Clicks Try again"| model
  pack_failed -->|"Clicks Retry or Skip"| all_done
  pc_unsupported -->|"Clicks Try again"| engine
  pc_unsupported -->|"Clicks Cancel setup"| closed
  disk_full -->|"Clicks Try again"| engine
  disk_full -->|"Clicks Cancel setup"| closed
  core_missing -->|"Clicks Repair"| welcome
  core_missing -->|"Clicks Cancel"| closed
  engine_failed -->|"Clicks Try again"| all_done
  sample_failed -->|"Clicks Try again"| all_done
  stats_details -->|"Closes the details"| ready
  home ==>|"Plays the video and clicks Select subtitle area"| select
  home -->|"Picks Find subtitles automatically in the menu"| tour_find_1
  tour_find_1 -->|"Clicks Next"| tour_find_2
  tour_find_2 -->|"Clicks Next"| tour_find_3
  tour_find_3 -->|"Clicks Next"| tour_find_4
  tour_find_4 -->|"Clicks Turn it on"| home_find
  tour_find_4 -->|"Clicks Maybe later"| home
  tour_find_1 -->|"Clicks Skip"| home_find
  home -->|"Changes the original language to Russian"| reader_offer
  reader_offer -->|"Clicks Not now"| reader_missing
  reader_offer -->|"Installs the pack"| home
  reader_missing -->|"Installs the pack"| home
  home -.->|"The drive is disconnected"| engine_drive
  engine_drive -->|"The drive returns"| home
  engine_drive -->|"Selects Repair"| engine_repairing
  engine_repairing -->|"Repair finishes"| home
  home -.->|"The saved folder is missing"| engine_checking
  engine_checking -->|"Finds a working engine"| home
  engine_checking -.->|"Cannot check files or save the folder"| engine_folder_failed
  engine_folder_failed -->|"Selects Try again"| engine_checking
  engine_checking -.->|"No working copy found"| engine_folder
  engine_folder -->|"Reconnects the drive or chooses a verified folder"| home
  engine_folder -->|"Selects Repair"| engine_repairing
  home -.->|"Some engine files are damaged"| needs_repair
  select ==>|"Drags across one line of subtitles"| selected
  selected ==>|"Clicks Confirm and start"| preparing
  preparing ==>|"The model is loaded"| started
  started ==>|"Two seconds later"| waiting
  waiting ==>|"The next subtitle appears"| first_translation
  select -->|"Presses Enter"| select_enter
  select -->|"The PC has a second screen"| select_screens
  select -->|"Presses Esc"| home
  select_enter -->|"Moves the box over the subtitles"| selected
  select_screens -->|"Presses Esc and moves the app window"| home
  select -.->|"Draws a tiny box"| too_small
  too_small -->|"Draws again"| selected
  preparing -->|"Setup saved no speed result"| measuring
  preparing -->|"Snapdragon PC without the NPU files"| npu_offer
  npu_offer -->|"Downloads or skips"| preparing
  measuring -->|"The measurement ends"| started
  preparing -.->|"The engine does not answer"| start_failed
  start_failed -->|"Clicks Exit and repair"| home
  home_find -->|"Clicks Start translation"| finding
  finding -->|"A subtitle appears"| found
  found -->|"Keeps watching"| first_translation
  first_translation -->|"The PC runs Windows 10"| yellow_border
  first_translation -->|"Stops translating"| tour_areas_1
  tour_areas_1 -->|"Clicks Next"| tour_areas_2
  tour_areas_2 -->|"Clicks Next"| tour_areas_3
  tour_areas_3 -->|"Finishes, then starts again (if finding tour is unseen)"| tour_find_1
  tour_areas_1 -->|"Skips, then starts again (if finding tour is unseen)"| tour_find_1
  waiting -.->|"Nothing can be read"| nothing_read
  nothing_read -->|"Stops and tries something else"| home
  first_translation -.->|"The PC cannot keep up"| slow
  first_translation -.->|"The reader stops answering"| reader_stopped
  reader_stopped -->|"Clicks Exit and repair"| home
```

| Node | Screen | Screen in Chinese | Picture | What the user sees |
| --- | --- | --- | --- | --- |
| `site` | The product site | 官网 | site | The user picks an installer here. Three routes: installer, Microsoft Store, portable ZIP. A line at the installer buttons says how to get past the Windows warning. |
| `smartscreen` | Windows does not know the publisher | Windows 说不认识发布者 | mockup | The installer has no Authenticode signature, so SmartScreen stops it. The only visible button is Don’t run. |
| `smartscreen-more` | Run anyway appears | 「仍要运行」出现了 | mockup | Run anyway shows only after More info. |
| `installer-language` | Installer language | 选安装语言 | installer | The installer starts with the Windows language selected. |
| `installer-welcome` | Installer welcome | 安装向导欢迎页 | installer | One of three pages before anything is installed. |
| `installer-folder` | Install folder | 选安装位置 | installer | This folder holds the app only. The 1.1 GB model goes to the user’s local app data folder. Next starts the installation. |
| `installer-copied` | Files copied | 文件复制完成 | installer | The files are copied in a few seconds. The page then waits for one more Next. |
| `installer-finish` | App installed | 应用装好了 | installer | Run Meowcal Sub and the desktop shortcut are already ticked. |
| `store` | Microsoft Store | 微软商店 | mockup | The Store version has no SmartScreen warning and no installer pages. New versions arrive after certification. |
| `portable` | Portable ZIP | 便携版 ZIP | mockup | The user extracts the ZIP and opens Meowcal Sub.exe. SmartScreen can stop it too. |
| `welcome` | Welcome | 欢迎 | app | A picture, one sentence and one button. Home stays hidden until setup is complete. |
| `languages` | Languages, as first shown | 语言，刚打开时 | app | The translation language starts as the Windows language. The original language is an empty slot with a dashed frame. Until the user picks it, Continue says so, and pressing it moves there. |
| `language-list` | Picking the original language | 选原字幕语言 | app | 22 languages. Search also matches Chinese names. |
| `downloads` | What will be downloaded | 要下载什么 | app | Each row says what the download is for. Until the user agrees to the model terms, Install says so, and pressing it moves to the box to tick. |
| `settings-unavailable` | Settings cannot be read | 读不到设置 | app | The only way on is Try again. Cancel closes the app. |
| `core-missing` | An antivirus removed Core | 内核被杀毒软件删了 | app | Core also supplies the languages, so Setup finds this at once. Repair downloads the file again, and Setup goes on. |
| `closed` | The app closes | 应用直接退出 | none | Cancel, Cancel setup and the window’s × all close the app during first setup. Downloaded data stays. The next start opens Welcome again. |
| `terms` | Model terms opened | 展开模型条款 | app | A short summary comes first. The full license text below it is in English and scrolls inside the page. |
| `packs` | Extra subtitle packs opened | 展开额外字幕包 | app | Packs for languages that the built-in reader cannot read. |
| `pack-needed` | The chosen language needs a pack | 选的语言需要字幕包 | app | For Russian, Thai, Korean and some others, the pack is ticked in advance. |
| `snapdragon` | Snapdragon PC | 骁龙电脑 | app | An NPU download is added to the list. Translation works without it. |
| `engine` | Unpacking the engine | 解压引擎 | app | The engine ships with the app, so nothing is downloaded yet. One bar above the list covers the whole installation. |
| `model` | Downloading the model | 下载模型 | app | 1.13 GB. This is the longest wait of the first run. |
| `verify` | Checking the download | 校验下载 | app | Core compares the whole file with its published checksum. |
| `engine-check` | Trying the engine | 试运行引擎 | app | Core loads the model for the first time. |
| `engine-measure` | Testing the speed | 测速 | app | Core tries the processor and the graphics card, keeps the faster one, and saves the result. It takes 45 seconds at most. |
| `all-done` | The last checks | 最后的检查 | app | Every row says Done while the app starts the engine and runs a sample translation. The bar is not full yet and says what is being done. |
| `ready` | Setup is done | 安装完成 | app | Says the next step: open the video and draw a box around its subtitles. Shows a sample translated on this PC, and asks whether to share usage statistics. Each of the two answers also finishes Setup. Nothing is shared before an answer; closing the window leaves the question to Home. |
| `waiting-data` | The download stalls | 下载卡住 | app | No data has arrived for a while. The line above the bar says that it is waiting, and the bar stays where it is. |
| `backup-source` | Switching to the backup source | 换备用下载源 | app | Hugging Face cannot be reached or is much slower, so Core uses ModelScope. |
| `pack-download` | Downloading a subtitle pack | 下载字幕包 | app | Packs come after the model. |
| `npu-skipped` | NPU acceleration unavailable | NPU 加速装不上 | app | The model is already installed. Setup goes on without the NPU files. |
| `stats-details` | Statistics details | 统计详情 | app | Before choosing: what is never sent, each field that is, and how long it stays. |
| `pc-unsupported` | The PC does not meet the requirements | 电脑不满足要求 | app | Less than 8 GB of memory, or Windows older than 10 22H2. The page does not name the cause, and Try again cannot help. |
| `disk-full` | Not enough disk space | 磁盘空间不够 | app | Core needs 3 GB free. The page shows the code but not the amount. |
| `no-network` | No network | 断网 | app | Both sites failed. The page names the last one. Try again continues from the downloaded part. |
| `damaged` | The download is damaged | 下载的文件不对 | app | The checksum does not match on either site. The file is deleted, so the download starts again. |
| `pack-failed` | A subtitle pack fails | 字幕包下载失败 | app | The model is already installed. The user can retry or skip this pack. |
| `engine-failed` | The engine does not start | 引擎启动不了 | app | The engine answered during the installation, but does not start again. If it already fails during the installation, the page shows only the general sentence. |
| `sample-failed` | The sample translation fails | 示例翻译失败 | app | The engine runs but returns no usable translation. |
| `home` | Home | 首页 | app | The first screen after setup. Until an area is chosen, it repeats the next step from Setup, unless automatic finding is on. It offers both ways to start: draw an area, or find subtitles automatically. |
| `tour-find-1` | Finding tour, page 1: automatic finding | 自动找字幕介绍，第 1 页 | app | Opens the first time the user asks for automatic finding, or by itself after the areas tour, once. Later the menu switches it at once. |
| `tour-find-2` | Finding tour, page 2: wrong guesses | 自动找字幕介绍，第 2 页：认错了会自己走 | app | Explains found areas that go away. |
| `tour-find-3` | Finding tour, page 3: your own areas | 自动找字幕介绍，第 3 页：动过就归你 | app | Explains areas the user has changed. |
| `tour-find-4` | Finding tour, page 4: turn it on? | 自动找字幕介绍，第 4 页：要不要打开 | app | Turning it on returns to Home, ready to start. More features opens Settings → Help and keeps the remaining introductions and theme notice from opening automatically. |
| `home-find` | Home with automatic finding on | 首页，已打开自动找字幕 | app | The main button becomes Start translation. |
| `reader-offer` | The new language needs a pack | 换的语言需要字幕包 | app | Asked only when the user changes the original language on Home. |
| `reader-missing` | Home without the pack | 没装字幕包的首页 | app | Languages with no other reader cannot start. |
| `engine-checking` | Checking files… | 正在检查文件… | app | Wait for the check or select Choose folder. Repair appears only with a final size. |
| `engine-folder-failed` | Couldn’t save the folder | 无法保存文件夹位置 | app | If checking files or saving their location fails, select Try again. |
| `engine-drive` | Connect drive D: | 请接上 D 盘 | app | Reconnect the drive. Home checks it automatically, even under a different letter. |
| `engine-repairing` | Repairing the engine | 正在修复引擎 | app | Follow progress on Home or cancel the repair. |
| `engine-folder` | Engine folder not found | 找不到引擎文件夹 | app | Review the download size and select Repair, or choose the moved folder. |
| `needs-repair` | The engine needs a repair | 引擎需要修复 | app | Some files in the engine folder are damaged. |
| `select` | Draw a box around the subtitles | 框住字幕 | app | The screen dims over a still picture of the video. |
| `selected` | The box is ready | 框好了 | app | The box can still be moved or resized. |
| `preparing` | Loading the model | 加载模型 | app | Right after setup the engine is still running, so this passes quickly. It can take this long when the app was closed and opened again. |
| `started` | Translation starts | 翻译开始 | app | The island shows the language pair for about two seconds. |
| `waiting` | Waiting for a subtitle | 等第一句字幕 | app | Stays until the next subtitle is read. |
| `first-translation` | The first translated subtitle | 第一句译文 | app | The first run is complete. |
| `select-enter` | A suggested box | 建议选框 | app | Enter places a box near the bottom of the screen. |
| `select-screens` | Two screens | 有两块屏幕 | app | Only the screen that holds the app window is dimmed. |
| `too-small` | The box is too small | 框太小 | app | The user draws again. |
| `measuring` | Home during a speed test | 正在测速时的首页 | app | Only when setup could not finish the speed test, or after a Core update. Home names the option being tested. |
| `npu-offer` | Snapdragon: use acceleration? | 骁龙电脑：要不要加速 | app | Asked at the first start when setup did not install the NPU files. |
| `start-failed` | Translation cannot start | 开始不了 | app | The island stays on the video. Its only button leaves and opens the repair. |
| `finding` | Looking for subtitles | 自动找字幕 | app | No area to draw. Only text in the script of the original language counts. The animation stops after 30 seconds without a find. The language pair remains available. |
| `found` | Found and translated | 找到并翻译 | app | The found line is translated at once. |
| `tour-areas-1` | Areas tour, page 1: add an area | 区域介绍，第 1 页：加一个区域 | app | Opens once by itself on idle Home after the first translated line, if the statistics question did not already take this start. Otherwise it waits for the next start. |
| `tour-areas-2` | Areas tour, page 2: keep translations together | 区域介绍，第 2 页：合并译文 | app | Explains how to combine two translations. |
| `tour-areas-3` | Areas tour, page 3: adjust areas | 区域介绍，第 3 页：调整区域 | app | Finish or skip the tour and the next automatic introduction waits for a later start. More features opens Settings → Help and stops further unsolicited introductions and theme notices. |
| `yellow-border` | Windows 10: a yellow border | Windows 10：屏幕有黄框 | app | Home explains the border once. |
| `slow` | Translation is slow | 翻译太慢 | app | Two slow lines out of five bring up this notice. |
| `nothing-read` | Nothing is ever read | 一直没有译文 | app | Protected video, a badly placed box, or subtitles in a script that the chosen language’s reader cannot read all look like this. Home gives no hint. |
| `reader-stopped` | Recognition stops | 识别中断 | app | The button leaves the session and opens the repair. |
