# Updates

<!-- Generated from updates.json by scripts/user-flows/check.mjs --write. Do not edit. -->

From the old version of the app to the new one, with everything kept.

Thick arrows are the main path, thin arrows are choices, and dotted arrows are problems.

```mermaid
flowchart TB
  subgraph find_stage["Find the new version"]
    old_home["Home of the old version"]
    home_dot["A dot on Settings"]
    settings_dot["The dot leads to About"]
    about_idle["Updates before a check"]
    checking["Checking for updates"]
    up_to_date["Up to date"]
    check_failed["The check fails"]
    auto_off["Automatic check off"]
    dot_while_translating["The dot during a translation"]
    update_tray["The window is closed, the app is in the tray"]
  end
  subgraph read_stage["Read what is new"]
    about_available["The new version in About"]
    notes_more["All changes of this version"]
    update_release_page["The release page on GitHub"]
    long_notes["A big release"]
    skipped_versions["More than one version behind"]
    msi_note["Installed from the MSI package"]
    no_notes["No summary"]
  end
  subgraph install_stage["Installer version: download and install"]
    preparing["Preparing the update"]
    connecting["The download is about to start"]
    downloading["Downloading the update"]
    installing["Handing over to the installer"]
    update_installer["The installer runs by itself"]
    cannot_stop["The translation does not stop"]
    home_during_download["Home during the download"]
    mirror_download["Going on from the mirror"]
    quit_during_download["Quitting during the download"]
    download_failed["The download stops"]
    verification_failed["Update verification failed"]
    installer_not_started["The installer does not open"]
    msi_remove["Remove the old MSI version?"]
    msi_permission["Permission for the change"]
    update_file_locked["A file is in use"]
    app_not_back["The app does not come back"]
  end
  subgraph after_stage["First start of the new version"]
    new_home["Home of the new version"]
    new_preparing["The first start loads the engine again"]
    new_translation["Translating as before"]
    new_about["The new version number"]
    new_themes["The notice about new themes"]
    usage_question["One last question about statistics"]
    usage_update["What the shared statistics gain"]
    npu_offer["Snapdragon: the accelerator again"]
    speed_test["A new speed test"]
    tour_after_update["The tour of a new feature"]
    needs_repair["The engine is not usable"]
  end
  subgraph portable_stage["Portable ZIP version"]
    portable_available["A new portable version"]
    update_zip["The browser downloads the ZIP"]
    update_folder["A new folder"]
    update_zip_warning["Windows warns again"]
    portable_open_failed["The browser does not open"]
    portable_check_failed["The portable check fails"]
    portable_old_window["The old window comes back"]
  end
  subgraph store_stage["Microsoft Store version"]
    store_available["A new Store version"]
    update_store_page["The Store page"]
    store_open_failed["The Store does not open"]
    store_idle["Updates in the Store version"]
    store_none["Nothing new in the Store"]
    store_check_failed["The Store does not answer"]
  end
  old_home ==>|"The check finds a new version"| home_dot
  home_dot ==>|"Clicks Settings"| settings_dot
  settings_dot ==>|"Clicks About"| about_available
  about_available ==>|"Opens More about this update"| notes_more
  notes_more ==>|"Clicks Download and install"| preparing
  preparing ==>|"Preparation succeeds"| connecting
  connecting ==>|"The first data arrives"| downloading
  downloading ==>|"The package passes signature verification"| installing
  installing ==>|"The installer starts"| update_installer
  update_installer ==>|"A few seconds later"| new_home
  new_home ==>|"Clicks Use last areas or presses Ctrl+Alt+T"| new_preparing
  new_preparing ==>|"The model is loaded and a subtitle is read"| new_translation
  old_home -->|"Opens Settings, then About"| about_idle
  about_idle -->|"Clicks Check for updates"| checking
  checking -->|"Nothing newer"| up_to_date
  checking -.->|"No source answers"| check_failed
  checking -->|"Finds a new version"| about_available
  up_to_date -->|"Clicks Check again"| checking
  check_failed -->|"Clicks Try again"| checking
  about_idle -->|"Turns off automatic checks"| auto_off
  auto_off -->|"Clicks Check for updates"| checking
  old_home -->|"Closes the window with ×"| update_tray
  update_tray -->|"Clicks Show Window"| old_home
  home_dot -->|"A translation is running"| dot_while_translating
  home_dot -->|"Reopens the app that day and goes to About"| no_notes
  dot_while_translating -->|"Clicks Settings"| settings_dot
  about_available -->|"The app is more than one version old"| skipped_versions
  about_available -->|"The app came from the MSI package"| msi_note
  about_available -.->|"The release has no summary"| no_notes
  about_available -->|"Leaves it for later and goes to Home"| home_dot
  notes_more -->|"Clicks Full release notes ↗"| update_release_page
  notes_more -->|"The version has many changes"| long_notes
  skipped_versions -->|"Clicks Download and install"| preparing
  msi_note -->|"Clicks Download and install"| preparing
  no_notes -->|"Clicks Download and install"| preparing
  long_notes -->|"Clicks Download and install"| preparing
  update_release_page -->|"Returns to the app"| notes_more
  preparing -.->|"The capture does not end in time"| cannot_stop
  cannot_stop -->|"Clicks Retry installation"| preparing
  downloading -->|"Clicks Home"| home_during_download
  downloading -->|"GitHub stops answering"| mirror_download
  downloading -->|"Clicks Quit in the tray menu, or the PC shuts down"| quit_during_download
  downloading -.->|"The PC stays offline, or no source works"| download_failed
  downloading -->|"Closes the window"| update_tray
  home_during_download -->|"The download ends"| installing
  mirror_download -->|"The package passes signature verification"| installing
  mirror_download -->|"The mirror fails too"| download_failed
  quit_during_download -->|"Opens the app again"| home_dot
  download_failed -->|"Clicks Continue download"| preparing
  downloading -.->|"The signature fails verification and no other source succeeds"| verification_failed
  verification_failed -->|"Clicks Check for updates"| checking
  installing -->|"The app came from the MSI package"| msi_remove
  msi_remove -->|"Clicks Yes"| msi_permission
  msi_remove -->|"Clicks No"| update_installer
  msi_permission -->|"Clicks Yes"| update_installer
  installing -.->|"Windows does not open the installer"| installer_not_started
  installer_not_started -->|"Clicks Retry installation"| preparing
  update_installer -.->|"A file cannot be replaced"| update_file_locked
  update_file_locked -->|"Clicks Retry"| update_installer
  update_file_locked -->|"Clicks Abort"| app_not_back
  update_installer -.->|"The new version does not open"| app_not_back
  app_not_back -->|"Opens the app from Start"| new_home
  new_home -->|"Opens Settings, then About"| new_about
  new_home -->|"Earlier Classic or unseen new-user theme notice, with no higher-priority prompt this start"| new_themes
  new_home -->|"Not sharing, and not asked by this version or a later one"| usage_question
  new_home -->|"Shares since an earlier version"| usage_update
  new_home -->|"Starts on a Snapdragon PC without the accelerator"| npu_offer
  npu_offer -->|"Clicks Download and translate"| speed_test
  npu_offer -->|"Clicks Skip and translate"| new_preparing
  new_home -->|"Starts, and the engine has changed"| speed_test
  speed_test -->|"The test ends"| new_preparing
  new_home -.->|"The engine is missing or damaged"| needs_repair
  usage_question -->|"Turns it on or dismisses it"| new_home
  usage_update -->|"Agrees or turns sharing off"| new_home
  new_about -->|"Clicks Home"| new_home
  new_translation -->|"Ends the translation and has not seen the tour"| tour_after_update
  tour_after_update -->|"Closes the tour"| new_home
  old_home -->|"Portable version: finds an update, and the user opens About"| portable_available
  portable_available -->|"Clicks Download portable ZIP"| update_zip
  update_zip -->|"Extracts the ZIP"| update_folder
  update_folder -->|"Opens Meowcal Sub.exe"| update_zip_warning
  update_zip_warning -->|"Clicks More info, then Run anyway"| new_home
  portable_available -.->|"No browser opens"| portable_open_failed
  portable_open_failed -->|"Clicks Open download page"| update_zip
  checking -.->|"Portable version: GitHub does not answer"| portable_check_failed
  portable_check_failed -->|"Clicks Try again"| checking
  update_tray -.->|"Portable version: opens the new copy while the old one is in the tray"| portable_old_window
  portable_old_window -->|"Quits it from the tray and opens the new copy"| new_home
  old_home -->|"Store version: finds an update, and the user opens About"| store_available
  store_available -->|"Clicks Open Microsoft Store"| update_store_page
  update_store_page -->|"Clicks Update, then Open"| new_home
  store_available -.->|"The Store does not open"| store_open_failed
  store_open_failed -->|"Clicks Open Microsoft Store"| update_store_page
  about_idle -->|"Store version: the same page"| store_idle
  store_idle -->|"Checks, and the Store has nothing new"| store_none
  store_idle -->|"Checks, and the Store has a new version"| store_available
  store_idle -.->|"The Store does not answer"| store_check_failed
  store_check_failed -->|"Clicks Try again"| store_idle
  about_available -->|"Clicks Download and install"| preparing
```

| Node | Screen | Screen in Chinese | Picture | What the user sees |
| --- | --- | --- | --- | --- |
| `old-home` | Home of the old version | 旧版的首页 | app | Two seconds after startup, the app checks if 24 hours have passed since the last check. Automatic checks and failures are silent. |
| `home-dot` | A dot on Settings | 「设置」上多了一个点 | app | The dot is the only sign of the new version. No message or window opens, and nothing is downloaded. |
| `settings-dot` | The dot leads to About | 点跟到了「关于」 | app | Settings opens on the section that was open last, or on General. The dot is now on About as well. |
| `about-idle` | Updates before a check | 「更新」，还没检查时 | app | Updates appears below the version number. About shows a remembered update until that version or a newer one is installed, or a check finds no update. |
| `checking` | Checking for updates | 正在检查更新 | app | The app asks GitHub for up to 8 seconds, then the mirror dl.shanxin.dev for up to 8 seconds. The page does not name the source. |
| `up-to-date` | Up to date | 已经是最新 | app | The button changes to Check again. The user can check as often as they like. |
| `check-failed` | The check fails | 检查失败 | app | If neither source answers, the page offers another check. An automatic check fails silently and tries again: after 30 seconds, then 5, 15 and 60 minutes, then every hour. |
| `auto-off` | Automatic check off | 关掉自动检查 | app | The choice is saved at once. The app then looks for a new version only when the user clicks the button. |
| `dot-while-translating` | The dot during a translation | 正在翻译时发现新版 | app | The translation goes on. The island and the video show nothing about the update. |
| `update-tray` | The window is closed, the app is in the tray | 窗口关了，应用在托盘里 | mockup | Closing the window keeps the app in the tray. Daily checks continue without opening a window or interrupting translation or downloads. |
| `about-available` | The new version in About | 「关于」里的新版本 | app | Up to three changes show under the button. The notes come with the check, in English only, also when the app is in Chinese. |
| `notes-more` | All changes of this version | 展开这一版的全部变化 | app | The rest of the first items, then the fixes. The button stays at the top of the page. |
| `update-release-page` | The release page on GitHub | GitHub 上的发布页 | mockup | Opens in the browser, for this version only. The page has a link to the Chinese notes. Without access to GitHub it does not open. |
| `long-notes` | A big release | 变化很多的一版 | app | The details list everything that did not fit above, so the page becomes long. The whole page scrolls. |
| `skipped-versions` | More than one version behind | 隔了不止一版 | app | The app goes straight to the newest version. Only the notes of that version show, and nothing says that others were skipped. |
| `msi-note` | Installed from the MSI package | 当初用 MSI 装的 | app | One more line, only for this update: Windows will ask twice. |
| `no-notes` | No summary | 没有更新摘要 | app | A remembered update or a release without a summary still links to the full notes. Download and install checks a remembered update again before proceeding. |
| `preparing` | Preparing the update | 正在准备更新 | app | The app ends any active translation and stops the engine, even if no translation is running. |
| `connecting` | The download is about to start | 准备下载 | app | The app waits for the download to start. The button is disabled and there is no way to cancel. |
| `downloading` | Downloading the update | 正在下载 | app | If the connection stalls or drops, the number just stands still. The app connects again by itself, at the latest after 30 seconds without data, and goes on from the same place. Three tries in a row without data end the download from this source. |
| `installing` | Handing over to the installer | 交给安装程序 | app | The signature has passed verification. The app closes once the installer starts. |
| `update-installer` | The installer runs by itself | 安装程序自己跑 | mockup | The app window is gone. The installer has no pages to click through, and it does not ask for administrator rights. |
| `cannot-stop` | The translation does not stop | 翻译停不下来 | app | If capture does not stop within two seconds, preparation fails before the download starts. Retry installation repeats preparation. |
| `home-during-download` | Home during the download | 下载时的首页 | app | Home no longer shows a live translation after preparation. The user can start another translation, but the app still closes when the download ends. |
| `mirror-download` | Going on from the mirror | 从镜像继续下载 | app | GitHub could not deliver the package, so the rest of the same version comes from the mirror. The percentage goes on from where it stopped. The page does not name the source. |
| `quit-during-download` | Quitting during the download | 下载到一半退出应用 | none | The partial download is lost. The old version opens with the update indicator still on Settings. |
| `download-failed` | The download stops | 下载中断 | app | The app keeps the partial download until it closes. If nothing arrived, Try again starts a new check. |
| `verification-failed` | Update verification failed | 更新验证失败 | app | The app discards the package without running it. Check for updates starts a new check. |
| `installer-not-started` | The installer does not open | 安装程序打不开 | app | The old version stays open. Retry installation downloads and verifies the package again. |
| `msi-remove` | Remove the old MSI version? | 要不要移除旧的 MSI 版 | mockup | Windows asks before the installer continues. Yes removes only the program: settings and the engine stay. After No, the installer goes on and the old version stays installed as well. |
| `msi-permission` | Permission for the change | 再问一次权限 | mockup | The MSI version was installed for all users, so Windows wants permission. Later updates do not ask. |
| `update-file-locked` | A file is in use | 有文件被占用 | mockup | Another program, such as an antivirus, holds a file. Retry works after that program lets go. |
| `app-not-back` | The app does not come back | 应用没有自己回来 | none | The installer was stopped, or the new version did not start. The user opens Meowcal Sub from the Start menu. |
| `new-home` | Home of the new version | 新版的首页 | app | The window comes back as it was: in front, behind others, minimized or in the tray. Languages, style, last areas and the engine are kept. Nothing says that the app was updated. |
| `new-preparing` | The first start loads the engine again | 第一次开始要重新加载引擎 | app | The update stopped the engine, so the first translation waits for the model. |
| `new-translation` | Translating as before | 照常翻译 | app | The new version runs, with the areas and settings of the old one. |
| `new-about` | The new version number | 新的版本号 | app | This is where the user can see that the update worked. The notes of the installed version are no longer in the app. |
| `new-themes` | The notice about new themes | 新主题提示 | app | Once for earlier users who kept Classic or new users who have not chosen a theme after both tours. Only on a different start from the statistics question or a tour. Take a look opens the theme cards in Settings; closed or not, it does not come back after a restart. |
| `usage-question` | One last question about statistics | 统计再问最后一次 | app | For who answered off in an earlier version or never answered. It is shown once and sharing stays off unless the user turns it on. |
| `usage-update` | What the shared statistics gain | 统计内容有优化 | app | For who shares since an earlier version, once no tour or theme notice is due. The line stays until they answer; sharing goes on in the earlier scope. Details gives the purpose of each addition and can turn sharing off. |
| `npu-offer` | Snapdragon: the accelerator again | 骁龙电脑：再问一次加速 | app | Asked once more for each new engine version, only if the accelerator is not installed. |
| `speed-test` | A new speed test | 重新测速 | app | Only when the new version changed the engine or the test itself. Otherwise the old result stays. |
| `tour-after-update` | The tour of a new feature | 新功能介绍 | app | Opens on Home after the first translation, for users who have not seen it. The other pages are in the flow First run. |
| `needs-repair` | The engine is not usable | 引擎用不了 | app | The new version found no engine that it can use. Settings are kept. Check & Repair belongs to another flow. |
| `portable-available` | A new portable version | 便携版有新版 | app | No release notes and no link to them. The app only opens the download, and does not replace itself. If the release has no ZIP for this processor, the page says up to date. |
| `update-zip` | The browser downloads the ZIP | 浏览器下载 ZIP | mockup | Straight from GitHub, there is no mirror. The app cannot see the download, so its page stays the same. |
| `update-folder` | A new folder | 解压到新文件夹 | mockup | The user extracts the ZIP beside the old folder and closes the old version. README.txt says the same, in English. |
| `update-zip-warning` | Windows warns again | Windows 又弹警告 | mockup | The new Meowcal Sub.exe is unknown to SmartScreen too. Settings and the engine are not in the folder, so the new copy finds them and the old folder can go. |
| `portable-open-failed` | The browser does not open | 浏览器打不开 | app | Check the default browser. Open download page tries the same release again. |
| `portable-check-failed` | The portable check fails | 便携版检查失败 | app | The portable version asks only GitHub, for up to 8 seconds. There is no mirror to fall back on. |
| `portable-old-window` | The old window comes back | 出来的还是旧版窗口 | app | The portable version runs once, so the new copy shows the window of the old one and closes. Nothing says why. The page with the download asks the user to quit the old copy first. |
| `store-available` | A new Store version | 商店版有新版 | app | No version number and no release notes. The dots are the same as in the installer version. |
| `update-store-page` | The Store page | 商店页面 | mockup | The Store downloads and installs the new version. The app has no part in it and shows no progress. Settings and the engine are kept. |
| `store-open-failed` | The Store does not open | 商店打不开 | app | Try opening Microsoft Store again or open it from Start. |
| `store-idle` | Updates in the Store version | 商店版的「更新」 | app | The heading names Microsoft Store. The Store can also update the app by itself. |
| `store-none` | Nothing new in the Store | 商店里还没有新版 | app | GitHub can already have a newer version. The Store offers it only after certification, and the page does not say so. |
| `store-check-failed` | The Store does not answer | 商店没有回应 | app | The app waits up to 9 seconds. The automatic check fails without a word here too. |
