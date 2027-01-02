# Change settings

<!-- Generated from settings.json by scripts/user-flows/check.mjs --write. Do not edit. -->

From wanting the app to fit better, to Home with the changes in place.

Thick arrows are the main path, thin arrows are choices, and dotted arrows are problems.

```mermaid
flowchart TB
  subgraph languages_stage["Subtitle languages"]
    home["Home, used before"]
    language_list["Picking the original language"]
    home_pair["Home with the new pair"]
    language_search["Searching the list"]
    language_none["No match"]
    pair_collision["The other language changes too"]
    reader_offer["The new language needs a reader"]
    reader_download["Downloading the reader from Home"]
    reader_failed["The reader cannot be downloaded"]
    reader_waits["Home waits for the reader"]
    swap_blocked["The languages cannot be swapped"]
    settings_unreadable["The settings did not load in time"]
  end
  subgraph style_stage["Subtitle style"]
    style["Subtitle style"]
    style_size["Larger text"]
    style_color["Another text color"]
    style_light["Light background"]
    style_position["Where subtitles first appear"]
    style_opacity["No background at all"]
    style_cover["The translation over the original"]
    save_failed["A change cannot be saved"]
    start_unsaved["Translation starts anyway"]
  end
  subgraph sections_stage["General and Translation"]
    general["Settings: General"]
    translation["Settings: Translation"]
    find_on["Finding subtitles is on"]
    theme["Another theme"]
    app_language["Another app language"]
    find_limit["How many areas to find"]
    compatibility["Compatibility profile"]
    windows_language["Windows OCR has no French yet"]
    settings_uac["Windows asks for permission"]
    windows_failed["The language pack is not ready"]
    advanced["Advanced opened"]
    recordings["The overlay in recordings"]
    cloud_on["Cloud AI for names (Beta)"]
    cloud_connected["The key works"]
    cloud_refused["The provider refuses"]
  end
  subgraph engine_stage["Shortcuts and Engine"]
    shortcuts["Settings: Shortcuts"]
    shortcut_new["A new shortcut"]
    engine["Settings: Engine"]
    packs["Recognition languages"]
    shortcuts_off["Shortcuts turned off"]
    shortcut_ignored["Unsupported shortcut"]
    shortcut_duplicate["Both actions have the same keys"]
    shortcut_taken["Another program uses these keys"]
    shortcut_lost["One shortcut is taken at startup"]
    engine_tested["Test"]
    calibrating["Measuring the speed again"]
    snapdragon["Snapdragon PC without the NPU files"]
    snapdragon_download["Downloading the acceleration files"]
    snapdragon_failed["The acceleration files do not arrive"]
    engine_cpu_locked["The graphics card is no longer used"]
    check_repair["Check & Repair"]
    pack_download["Downloading a pack"]
    pack_installed["The pack is installed"]
    pack_failed["The pack cannot be downloaded"]
    pack_damaged["A pack is damaged"]
    packs_unreadable["The list cannot be read"]
  end
  subgraph privacy_stage["Privacy, Logs and About"]
    privacy["Settings: Privacy"]
    logs["Settings: Logs"]
    about["Settings: About"]
    home_changed["Home with the changes"]
    stats_details["Usage details before sharing"]
    stats_summary["What will be sent"]
    stats_unavailable["Sharing is not available"]
    stats_failed["The choice is not saved"]
    logs_verbose["Verbose logs"]
    developer["Developer mode"]
    help["Settings: Help"]
    terms["Model terms opened"]
    feedback["Send feedback"]
  end
  subgraph live_stage["While a translation is running"]
    live["A translation is running"]
    island_style["Subtitle style on the island"]
    island_languages["Languages on the island"]
    island_failed["The new language cannot be read"]
    home_running["Home while translating"]
    settings_running["Engine settings while translating"]
  end
  home ==>|"Clicks the original language"| language_list
  language_list ==>|"Picks French"| home_pair
  home -->|"Has a translation language with no reader"| swap_blocked
  home -.->|"The PC is slow at the start"| settings_unreadable
  language_list -->|"Types a few letters"| language_search
  language_list -->|"Picks the language of the translation"| pair_collision
  language_list -->|"Picks Russian"| reader_offer
  language_list -.->|"Searches for Vietnamese"| language_none
  reader_offer -->|"Clicks Install reader"| reader_download
  reader_offer -->|"Clicks Not now"| reader_waits
  reader_download -.->|"Both download sites fail"| reader_failed
  language_search -->|"Presses Enter"| home_pair
  language_none -->|"Clears the search"| language_list
  pair_collision -->|"Opens a list and picks again"| language_list
  reader_download -->|"The reader is installed"| home_pair
  reader_failed -->|"Clicks Install reader again"| reader_download
  reader_waits -->|"Clicks Install reader"| reader_download
  swap_blocked -->|"Picks another language"| language_list
  settings_unreadable -->|"Clicks Try again, and it loads"| home
  home_pair ==>|"Clicks Subtitle style"| style
  style ==>|"Drags Text size"| style_size
  style_size ==>|"Clicks Light"| style_light
  style_light ==>|"Scrolls to Where subtitles first appear"| style_position
  style_size -->|"Picks a color"| style_color
  style_color -->|"Clicks Light"| style_light
  style_size -.->|"The settings file cannot be written"| save_failed
  save_failed -->|"Goes to Home and clicks Use last areas"| start_unsaved
  style_light -->|"Drags Background opacity to 0"| style_opacity
  style_position -->|"Picks Over the subtitle area, then translates"| style_cover
  save_failed -->|"Clicks Retry save, and it works"| style_size
  start_unsaved -->|"Stops the translation"| save_failed
  style_opacity -->|"Drags it back"| style_light
  style_cover -->|"Opens Subtitle style again"| style_position
  style_position ==>|"Clicks Settings"| general
  general ==>|"Clicks Translation"| translation
  translation ==>|"Turns on Find subtitles automatically"| find_on
  general -->|"Clicks Minimal"| theme
  general -->|"Picks the other app language"| app_language
  translation -->|"Sets Profile to Compatibility"| compatibility
  translation -->|"Opens Advanced and picks Windows OCR"| advanced
  translation -->|"Turns on Show overlay in recordings and streams"| recordings
  translation -->|"Turns on Improve name recognition with cloud AI"| cloud_on
  find_on -->|"Opens Stop finding at this many areas"| find_limit
  compatibility -->|"Returns to Home"| windows_language
  windows_language -->|"Clicks Install recognition language"| settings_uac
  settings_uac -.->|"Windows cannot install it"| windows_failed
  cloud_on -->|"Saves a key and clicks Check"| cloud_connected
  cloud_on -.->|"The key or the model is wrong"| cloud_refused
  theme -->|"Clicks Sketch"| general
  app_language -->|"Picks the first language again"| general
  compatibility -->|"Sets Profile to Automatic"| translation
  settings_uac -->|"The language pack is installed"| home_pair
  windows_failed -->|"Clicks Install recognition language again"| settings_uac
  windows_failed -->|"Goes back and picks Automatic"| translation
  advanced -->|"Sets Profile to Automatic"| translation
  recordings -->|"Turns it off"| translation
  cloud_connected -->|"Keeps it on"| translation
  cloud_refused -->|"Clicks Remove and enters another key"| cloud_on
  find_limit -->|"Picks a number"| find_on
  find_on ==>|"Clicks Shortcuts"| shortcuts
  shortcuts ==>|"Clicks a field and presses Ctrl+Alt+S"| shortcut_new
  shortcut_new ==>|"Clicks Engine"| engine
  engine ==>|"Scrolls down"| packs
  shortcuts -->|"Turns off Enable global shortcuts"| shortcuts_off
  shortcuts -.->|"Presses only a letter"| shortcut_ignored
  shortcuts -.->|"Presses the keys of the other action"| shortcut_duplicate
  shortcuts -.->|"Presses keys that another program uses"| shortcut_taken
  shortcuts -.->|"The app started after the other program"| shortcut_lost
  engine -->|"Clicks Test"| engine_tested
  engine -->|"Clicks Recalibrate"| calibrating
  engine -->|"Clicks Check & Repair"| check_repair
  engine -->|"Has a Snapdragon PC"| snapdragon
  engine -.->|"The graphics card failed earlier"| engine_cpu_locked
  snapdragon -->|"Clicks Download acceleration"| snapdragon_download
  snapdragon_download -.->|"The download fails"| snapdragon_failed
  packs -->|"Clicks Install"| pack_download
  pack_download -->|"The download is complete"| pack_installed
  pack_download -.->|"Both download sites fail"| pack_failed
  packs -.->|"Check & Repair finds a damaged pack"| pack_damaged
  packs -.->|"Core does not answer"| packs_unreadable
  shortcuts_off -->|"Turns them on again"| shortcuts
  shortcut_ignored -->|"Adds Ctrl or Alt"| shortcut_new
  shortcut_duplicate -->|"Presses other keys"| shortcut_new
  shortcut_taken -->|"Presses other keys"| shortcut_new
  shortcut_lost -->|"Presses other keys"| shortcut_new
  engine_tested -->|"Reads the time"| engine
  calibrating -->|"The test ends"| engine
  snapdragon_download -->|"The files are installed"| engine
  snapdragon_failed -->|"Clicks Download acceleration again"| snapdragon_download
  engine_cpu_locked -->|"Restarts the app"| engine
  check_repair -->|"Closes the check"| engine
  pack_download -->|"Clicks Cancel"| packs
  pack_installed -->|"Clicks Remove"| packs
  pack_failed -->|"Clicks Try again"| pack_download
  pack_damaged -->|"Clicks Repair"| pack_download
  packs_unreadable -->|"Clicks Try again"| packs
  packs ==>|"Clicks Privacy"| privacy
  privacy ==>|"Clicks Logs"| logs
  logs ==>|"Clicks About"| about
  about ==>|"Clicks Home"| home_changed
  privacy -->|"Clicks Usage details"| stats_details
  privacy -->|"Turns on sharing, then clicks Usage details"| stats_summary
  privacy -->|"Uses a build without statistics"| stats_unavailable
  privacy -.->|"The choice cannot be written"| stats_failed
  logs -->|"Picks Verbose"| logs_verbose
  logs -->|"Opens Developer options and turns on Developer mode"| developer
  about -->|"Clicks Help"| help
  about -->|"Opens Translation model terms"| terms
  about -->|"Clicks Send feedback"| feedback
  stats_unavailable -->|"Clicks Logs"| logs
  stats_details -->|"Clicks Close"| privacy
  stats_summary -->|"Clicks Close"| privacy
  stats_failed -->|"Clicks the switch again"| privacy
  logs_verbose -->|"Picks Basic"| logs
  developer -->|"Turns off Developer mode"| logs
  help -->|"Watches a tour and closes it"| about
  terms -->|"Closes the terms"| about
  feedback -->|"Closes the form"| about
  home_changed -->|"Starts a translation"| live
  live -->|"Clicks the gear"| island_style
  live -->|"Clicks either language"| island_languages
  island_languages -.->|"Picks Russian"| island_failed
  home_changed -->|"Opens the window during a translation"| home_running
  home_running -->|"Opens Settings, Engine"| settings_running
  island_style -->|"Clicks × or outside the island"| live
  island_languages -->|"Picks a language and clicks ×"| live
  island_failed -->|"Picks another language"| island_languages
  home_running -->|"Clicks Stop translation"| home_changed
  settings_running -->|"Stops the translation"| engine
  style_light -->|"Clicks Reset to defaults"| style
```

| Node | Screen | Screen in Chinese | Picture | What the user sees |
| --- | --- | --- | --- | --- |
| `home` | Home, used before | 用过之后的首页 | app | The language pair and the last areas are the ones from the last session. During a translation, the languages cannot be changed on this page. |
| `language-list` | Picking the original language | 选原字幕语言 | app | 22 languages. The last five picks come first, without a heading. Arrow keys and Enter work too. |
| `home-pair` | Home with the new pair | 换好语言的首页 | app | The pair is saved at once and stays after a restart. The button in the middle swaps the two languages. |
| `language-search` | Searching the list | 搜索语言 | app | A letter typed on the closed box opens the search. Chinese, English and native names and codes all match. |
| `language-none` | No match | 没有匹配的语言 | app | Vietnamese can be a translation language, but no reader can read it. The list does not say that. |
| `pair-collision` | The other language changes too | 另一种语言也跟着变了 | app | The user picked the language that was already the translation. The translation becomes English, or Simplified Chinese if the user picked English. No message says so. |
| `reader-offer` | The new language needs a reader | 换的语言要装识别器 | app | The new language is already saved. The question is only about the download. |
| `reader-download` | Downloading the reader from Home | 在首页下载识别器 | app | Home shows no percentage and no Cancel. Settings, Engine shows both. |
| `reader-failed` | The reader cannot be downloaded | 识别器下载失败 | app | The message names both download sites. The install button stays on Home. |
| `reader-waits` | Home waits for the reader | 首页等着装识别器 | app | Translation cannot start in this language until the reader is installed. Another language works at once. |
| `swap-blocked` | The languages cannot be swapped | 不能互换 | app | The target language has no subtitle reader. Hover over Swap languages or focus it with Tab to see why only swapping is unavailable. |
| `settings-unreadable` | The settings did not load in time | 设置没有及时读出来 | app | The app was not ready after five seconds. The languages on the screen are defaults, not the saved ones. Home, Subtitle style and most settings stay locked. |
| `style` | Subtitle style | 字幕样式 | app | The preview uses the translation language. The button at the end of the page restores the defaults of this page only, at once and without asking. |
| `style-size` | Larger text | 把字调大 | app | 20 to 48 px, 28 by default. The preview changes while the slider moves. |
| `style-color` | Another text color | 换文字颜色 | app | White, yellow, blue or gray. Each one has a darker version for the light background. |
| `style-light` | Light background | 浅色背景 | app | The text turns dark by itself: white becomes black, yellow becomes brown. |
| `style-position` | Where subtitles first appear | 翻译浮窗初始位置 | app | Below, above or over the original subtitles. A plate that the user has dragged stays where it is. |
| `style-opacity` | No background at all | 背景全透明 | app | At 0% only the text is left. The default is 78%. |
| `style-cover` | The translation over the original | 译文放在原字幕上 | app | A shorter translation leaves the ends of the original visible. Works only while the overlay is hidden from recordings. With Show overlay in recordings and streams on, the translation goes below instead. |
| `save-failed` | A change cannot be saved | 更改存不下来 | app | The message names each setting that is not saved. Shortcuts, statistics and the cloud AI key have their own message. The app uses the change until it closes. After that, the change may be gone. |
| `start-unsaved` | Translation starts anyway | 翻译照常开始 | app | Every start saves the settings again. If that still fails, translation uses the settings on the screen, and the message stays on Home. A new subtitle area that is not saved is named too. |
| `general` | Settings: General | 设置：通用 | app | Every change is saved at once, without a message. Reduce motion turns off slides and fades. The same option in Windows does this too. |
| `translation` | Settings: Translation | 设置：翻译 | app | The profile, automatic finding, what to translate, names and recordings. Changes count from the next start of a translation. Only a switch to or from the CPU, and turning off the cloud AI, work at once. |
| `find-on` | Finding subtitles is on | 打开自动寻找字幕 | app | Home now starts without a box to draw. The limit below can be changed only while this is on. |
| `theme` | Another theme | 换主题 | app | Minimal. The translation island follows, the subtitles keep their own style. Light or dark is a separate choice. Classic has a palette there instead. |
| `app-language` | Another app language | 换界面语言 | app | The whole window changes at once, and the tray menu too. The subtitle languages stay the same. |
| `find-limit` | How many areas to find | 找到几个就停 | app | 2 by default, drawn areas included. No limit still stops at 6, the most a session can hold. |
| `compatibility` | Compatibility profile | 「兼容」方案 | app | Reads with Windows OCR and translates on the processor. If a translation is running, the model restarts at once, but the reader changes at the next start. |
| `windows-language` | Windows OCR has no French yet | Windows OCR 还没有法语 | app | Compatibility needs a Windows language pack for the original subtitles. Automatic does not need one for French. |
| `settings-uac` | Windows asks for permission | Windows 要求授权 | mockup | After Yes, a PowerShell window shows the installation and closes by itself. Home waits. |
| `windows-failed` | The language pack is not ready | 语言包还不能用 | app | The line stays until the next try. It has other words when Windows needs a restart, or when the user said No. |
| `advanced` | Advanced opened | 展开「高级」 | app | Windows OCR changes the profile to Custom and adds Recognition quality. GPU text detection starts off. Only supported PP-OCRv6 layouts can use it. CPU compatibility mode in Engine takes priority. |
| `recordings` | The overlay in recordings | 让录屏录到浮窗 | app | Counts from the next start. Subtitles can then no longer be placed over a subtitle area. |
| `cloud-on` | Cloud AI for names (Beta) | 用云 AI 认名称（测试版） | app | Off by default. The line under the switch says that text leaves the PC, and no question follows. Without a saved key, nothing is sent. The key field says cloud AI is inactive. |
| `cloud-connected` | The key works | 密钥可用 | app | Check sends one made-up sentence. The key is kept by Windows, not in the settings file. Each provider has its own key. |
| `cloud-refused` | The provider refuses | 服务商拒绝了 | app | The message does not say which of the two is wrong. A limit, a bad address and no connection each have their own line. |
| `shortcuts` | Settings: Shortcuts | 设置：快捷键 | app | They work everywhere in Windows, but not while this Settings window is in front. |
| `shortcut-new` | A new shortcut | 换好快捷键 | app | Home shows the new shortcut immediately. Restore defaults resets both combinations if they are available. |
| `engine` | Settings: Engine | 设置：引擎 | app | Check the engine and the hardware selected by calibration. CPU compatibility mode restarts the engine on the CPU and pauses GPU text detection. |
| `packs` | Recognition languages | 识别语言 | app | The five packs that can be downloaded. If the current original language still needs one, that pack comes first. |
| `shortcuts-off` | Shortcuts turned off | 关掉快捷键 | app | Both stop working, and Home no longer shows them. The keys are kept for later. |
| `shortcut-ignored` | Unsupported shortcut | 不支持的快捷键 | app | The field shows which keys are allowed. The saved shortcut stays unchanged. |
| `shortcut-duplicate` | Both actions have the same keys | 两个操作用了同一组键 | app | Nothing is saved. The old shortcuts still work. |
| `shortcut-taken` | Another program uses these keys | 被别的程序占用 | app | Settings names the combination already in use. The previous shortcut still works. |
| `shortcut-lost` | One shortcut is taken at startup | 启动时一个快捷键被占用 | app | Settings marks Ctrl+Alt+T as taken. Ctrl+Alt+R still works and can be changed independently. |
| `engine-tested` | Test | 测试引擎 | app | Translates one sample sentence. The button shows the time for four seconds. If the test fails, a message gives the reason. |
| `calibrating` | Measuring the speed again | 重新测速 | app | Tries the processor and the graphics card again. There is no Cancel, and no translation can start until it ends. After it, the row says what is in use and the time per line. If it fails, the message says so and offers Check & Repair. |
| `snapdragon` | Snapdragon PC without the NPU files | 骁龙电脑，还没装加速组件 | app | Only a Snapdragon PC shows the download. Translation works without it. |
| `snapdragon-download` | Downloading the acceleration files | 下载加速组件 | app | 108 MiB in two files, then a new speed test. There is no Cancel. |
| `snapdragon-failed` | The acceleration files do not arrive | 加速组件没下成 | app | The message says that the download failed and offers Check & Repair. The button stays, so the user can try again. |
| `engine-cpu-locked` | The graphics card is no longer used | 不再用显卡了 | app | The engine failed on the graphics card or the NPU, so it uses the processor until the app is restarted. |
| `check-repair` | Check & Repair | 检查与修复 | app | Starts to check as soon as it opens. The rest is in the flow Something goes wrong. |
| `pack-download` | Downloading a pack | 下载识别包 | app | The download goes on when the user leaves the page. Cancel keeps the part that is already here. |
| `pack-installed` | The pack is installed | 识别包装好了 | app | Remove deletes it at once, without a question. Only one pack can be installed or removed at a time. |
| `pack-failed` | The pack cannot be downloaded | 识别包下载失败 | app | A full disk, a damaged file and a locked file each have their own sentence here. |
| `pack-damaged` | A pack is damaged | 识别包坏了 | app | Shows only after Check & Repair has found it. Before that, the row still says Installed. |
| `packs-unreadable` | The list cannot be read | 读不到识别包列表 | app | Core did not answer. Packs that are already installed are not affected. |
| `privacy` | Settings: Privacy | 设置：隐私 | app | Sharing is off until the user turns it on here or agreed earlier. Only sessions after that count. |
| `logs` | Settings: Logs | 设置：日志 | app | Basic is the default. Off stops new logs. Saved ones go away after 7 days at every level. |
| `about` | Settings: About | 设置：关于 | app | The version, the updates, feedback and the model terms. No section has a button that resets all settings. |
| `home-changed` | Home with the changes | 改好之后的首页 | app | The new language, automatic finding and the new shortcut are all in place. They stay after a restart. |
| `stats-details` | Usage details before sharing | 没分享时看统计详情 | app | Opening this sends nothing. It explains the data and retention. |
| `stats-summary` | What will be sent | 会发送的内容 | app | Sharing is on. The same readable details explain the reported data, how often it is sent and how it is stored. |
| `stats-unavailable` | Sharing is not available | 这个版本不能分享 | app | The switch is locked in a build that has no permission to send statistics. |
| `stats-failed` | The choice is not saved | 选择没存下来 | app | The switch goes back to where it was. |
| `logs-verbose` | Verbose logs | 详细日志 | app | Saves pictures of the subtitles and the text on this PC. They are sent only if the user adds them to feedback. The change applies at once, with no question. |
| `developer` | Developer mode | 开发者模式 | app | Anyone can turn it on. Show subtitle diagnostics puts technical text on the video. Turning off Developer mode also turns that off. |
| `help` | Settings: Help | 设置：帮助 | app | Both tours can be opened again at any time; themes are in Settings → General. More features on a tour’s last step opens this list and prevents later unsolicited guides or theme notices; consent prompts are unaffected. |
| `terms` | Model terms opened | 展开模型条款 | app | The same terms that the user agreed to in setup. The license is in English. |
| `feedback` | Send feedback | 发送反馈 | app | The same form opens from the icon in the title bar. The rest is in the flow Something goes wrong. |
| `live` | A translation is running | 正在翻译 | app | A new style from Subtitle style shows on the video at once. The island also has the style and the languages, so the user need not go back to Home. |
| `island-style` | Subtitle style on the island | 在翻译岛上改样式 | app | Size, color, background and opacity, on the real subtitle. The position is only in Subtitle style. If a change cannot be saved, nothing says so, and it is gone the next time the app opens. |
| `island-languages` | Languages on the island | 在翻译岛上换语言 | app | A pick applies at once and is saved for Home too. The last subtitle disappears until the next one is read. If the new pair cannot be saved, the translation goes on and Home says so. |
| `island-failed` | The new language cannot be read | 换的语言读不了 | app | Russian has no reader on this PC, so the old languages go on. The island has no install button. The user has to stop the translation, then install the reader on Home or in Settings, Engine. |
| `home-running` | Home while translating | 翻译时的首页 | app | Home says to change languages on the translation island, or to stop translation first. |
| `settings-running` | Engine settings while translating | 翻译时的引擎设置 | app | Recalibrate, Check & Repair and the Recognition languages heading say to stop translation first. Each pack keeps its status, size and license. The other sections still work, but most changes in Translation count from the next start. |
