# Something goes wrong

<!-- Generated from trouble.json by scripts/user-flows/check.mjs --write. Do not edit. -->

From the first sign of a problem to feedback that the maintainers can read.

Thick arrows are the main path, thin arrows are choices, and dotted arrows are problems.

```mermaid
flowchart TB
  subgraph watch_stage["While watching"]
    watching["Translated subtitles"]
    line_missing["A line is not translated"]
    engine_stopped["The engine does not come back"]
    exit_failed["Leaving does not work"]
    nothing_read["The subtitle is not read"]
    fix_language["Changing the languages on the spot"]
    slow["Translation is slow"]
    capture_compat["Compatibility capture"]
    capture_failed["The screen cannot be captured"]
    capture_toast["The same failure on Home"]
    reader_fallback["Reading with Windows OCR"]
    reader_stopped["The reader stops answering"]
    display_changed["The screen setup changed"]
    session_ended["Translation stopped by itself"]
  end
  subgraph repair_stage["Check and repair"]
    repair_running["The check runs"]
    repair_fine["Everything is fine"]
    repair_fixed["Repaired"]
    repair_accel["Acceleration can be installed"]
    repair_download["Files must be downloaded"]
    repair_downloading["Downloading the files"]
    repair_download_failed["The download fails"]
    repair_language["Windows needs a language"]
    repair_language_failed["The language is not installed"]
    repair_problem["A problem remains"]
    repair_details["Technical details opened"]
    repair_busy["Another copy uses the engine"]
    repair_no_core["Downloading the app’s own engine file"]
    repair_protected["The app’s folder is protected"]
  end
  subgraph start_stage["Trying again"]
    home_again["Home looks normal"]
    settings_engine["Check & Repair in Settings"]
    home_needs_repair["Engine files are missing"]
    home_no_core["The app’s own engine file is gone"]
    settings_unreadable["Settings cannot be read"]
    settings_restored["A damaged settings file is replaced"]
    settings_unsaved["A change is not saved"]
    setup_failed["Setup stops, details copied"]
    start_failed["Translation cannot start"]
    start_damaged["The engine’s files are damaged"]
    start_reader["The reader cannot start"]
    start_pack["The downloaded reader is damaged"]
    home_start_error["The same error on Home"]
    home_after["Home keeps the start failure"]
    settings_about["Send feedback in Settings"]
  end
  subgraph feedback_stage["Write feedback"]
    feedback_open["The feedback form"]
    feedback_error["Opened with Report error"]
    feedback_narrow["In a small window"]
    feedback_history["My feedback"]
    history_failed["My feedback cannot be read"]
    feedback_written["Type, title and text"]
    feedback_format["Formatting the text"]
    feedback_screenshot["A picture in the text"]
    feedback_invalid["Something is missing"]
    draft_lost["Closed before sending"]
    feedback_materials["What the app adds"]
    materials_verbose["With Verbose logs"]
    settings_logs["Log level"]
    trouble_file_picker["Choosing a file"]
    file_added["A file is attached"]
    file_public["The file is made public"]
    file_too_large["The file is too large"]
    file_too_many["Too many public files"]
    file_bad_image["The picture cannot be public"]
    feedback_confirm["One last check"]
    feedback_posting["Posting"]
    send_unconfirmed["No confirmation"]
    background_post["Posting in the background"]
    background_resumed["After the app starts again"]
    background_failed["Not posted in the background"]
    send_limited["The service says no"]
    send_expired["An earlier upload is too old"]
  end
  subgraph after_stage["After sending"]
    sent["Feedback sent"]
    background_sent["Posted in the background"]
    issue_page["The issue on GitHub"]
    history_saved["Listed in My feedback"]
    history_not_saved["Sent, but not listed"]
    link_failed["The link does not open"]
  end
  watching ==>|"The engine closes while translating"| line_missing
  line_missing ==>|"Starting it again fails"| engine_stopped
  engine_stopped ==>|"Clicks Exit and repair"| repair_running
  repair_running ==>|"The engine still does not start"| repair_problem
  repair_problem ==>|"Clicks Close"| home_again
  home_again ==>|"Selects the subtitles and starts again"| start_failed
  start_failed ==>|"Closes Check & Repair without fixing the problem"| home_after
  home_after ==>|"Clicks Feedback in the title bar"| feedback_open
  feedback_open ==>|"Chooses a type and writes"| feedback_written
  feedback_written ==>|"Opens Suggested diagnostics"| feedback_materials
  feedback_materials ==>|"Clicks Post to GitHub"| feedback_confirm
  feedback_confirm ==>|"Clicks Post"| feedback_posting
  feedback_posting ==>|"The service answers with a number"| sent
  watching -.->|"Nothing is read for 15 seconds"| nothing_read
  watching -.->|"Lines take 5 seconds or more"| slow
  watching -.->|"The normal screen capture fails"| capture_compat
  watching -.->|"The downloaded reader fails"| reader_fallback
  watching -.->|"A screen is unplugged or changed"| display_changed
  watching -.->|"The translation task fails"| session_ended
  nothing_read -->|"Clicks the language pair"| fix_language
  capture_compat -.->|"The older capture fails too"| capture_failed
  capture_failed -->|"Opens the app window"| capture_toast
  reader_fallback -.->|"The last reader fails too"| reader_stopped
  engine_stopped -.->|"The capture is still stopping"| exit_failed
  line_missing -->|"The engine is back"| watching
  engine_stopped -->|"A later try works"| watching
  exit_failed -->|"Clicks Exit and repair again"| repair_running
  fix_language -->|"Picks the right language"| watching
  slow -->|"Closes other apps"| watching
  capture_failed -->|"A capture works again"| watching
  capture_failed -->|"Clicks Exit to Home"| home_again
  capture_toast -->|"Clicks Report error"| feedback_error
  reader_fallback -->|"Goes on watching"| watching
  reader_stopped -->|"Clicks Exit and repair"| repair_running
  capture_compat -->|"Clicks Report error"| feedback_error
  display_changed -->|"Closes the message"| home_again
  display_changed -->|"Clicks Report error"| feedback_error
  session_ended -->|"Closes the message"| home_again
  session_ended -->|"Clicks Report error"| feedback_error
  repair_running -->|"Nothing is wrong"| repair_fine
  repair_running -->|"The app can repair it by itself"| repair_fixed
  repair_running -->|"Snapdragon PC without the acceleration files"| repair_accel
  repair_running -.->|"Files are missing or damaged"| repair_download
  repair_running -.->|"Windows OCR has no such language"| repair_language
  repair_download -->|"Clicks Download needed files"| repair_downloading
  repair_downloading -.->|"Both sources fail"| repair_download_failed
  repair_download_failed -->|"Clicks Retry download"| repair_downloading
  repair_downloading -->|"The files are complete"| repair_fixed
  repair_language -.->|"Clicks Install recognition language, then No"| repair_language_failed
  repair_language -->|"The language is installed"| repair_running
  repair_language_failed -->|"Tries again"| repair_language
  repair_fine -->|"Clicks Close"| home_again
  repair_fixed -->|"Clicks Close"| home_again
  repair_accel -->|"Clicks Install acceleration, and it checks again"| repair_running
  repair_accel -->|"Clicks Close"| home_again
  repair_problem -->|"Clicks Report this problem"| feedback_error
  repair_problem -->|"Clicks Technical details"| repair_details
  repair_problem -.->|"Files must be replaced, but another copy is open"| repair_busy
  repair_problem -.->|"Core’s file is gone"| repair_no_core
  repair_problem -->|"Clicks Try again"| repair_running
  repair_busy -->|"Closes the other copy, clicks Try again"| repair_running
  repair_no_core -->|"The file is back and the other checks pass"| repair_fixed
  repair_no_core -->|"Neither source answers"| repair_download_failed
  repair_no_core -.->|"This account cannot change the app’s folder"| repair_protected
  repair_protected -->|"Clicks Close"| home_no_core
  home_again -->|"Opens Settings, Engine"| settings_engine
  settings_engine -->|"Clicks Check & Repair"| repair_running
  home_again -.->|"Engine files are gone at the next start"| home_needs_repair
  home_needs_repair -.->|"Core’s file is gone"| home_no_core
  home_again -.->|"The app cannot read its settings"| settings_unreadable
  home_again -.->|"The settings file is damaged"| settings_restored
  settings_restored -.->|"The file was only locked at the start"| settings_unsaved
  settings_restored -.->|"The engine is gone too, and setting it up again fails"| setup_failed
  home_needs_repair -->|"Clicks Check & Repair"| repair_running
  home_needs_repair -->|"Clicks Report error"| feedback_error
  home_no_core -->|"Clicks Check & Repair"| repair_no_core
  settings_unreadable -->|"Clicks Try again"| home_again
  settings_restored -->|"The app opens as usual"| home_again
  settings_unsaved -->|"Clicks Retry save, and it works"| home_again
  settings_unsaved -->|"Clicks Report error"| feedback_error
  setup_failed -->|"Clicks Try again, and it works"| home_again
  start_failed -.->|"The files do not pass the check"| start_damaged
  start_failed -.->|"The reader fails instead"| start_reader
  start_reader -.->|"Its download is damaged"| start_pack
  start_failed -->|"Goes to the app window instead"| home_start_error
  start_damaged -->|"Clicks Check & Repair"| repair_running
  start_reader -->|"Clicks Check & Repair"| repair_running
  start_pack -->|"Clicks Download reader again"| home_again
  start_pack -->|"Clicks Report error"| feedback_error
  home_start_error -->|"Clicks Report error"| feedback_error
  home_after -->|"Opens Settings, About"| settings_about
  settings_about -->|"Clicks Send feedback"| feedback_open
  feedback_open -->|"Report error opened it"| feedback_error
  feedback_open -->|"The window is small"| feedback_narrow
  feedback_open -->|"Clicks My feedback"| feedback_history
  feedback_history -.->|"The list’s file is damaged"| history_failed
  feedback_error -->|"Writes the title and the text"| feedback_written
  feedback_narrow -->|"Clicks Write"| feedback_written
  feedback_history -->|"Clicks Open"| issue_page
  feedback_written -->|"Marks words, clicks a format button"| feedback_format
  feedback_written -->|"Pastes or drops a picture"| feedback_screenshot
  feedback_written -->|"Clicks × or presses Esc"| draft_lost
  feedback_written -.->|"Posts with an empty field"| feedback_invalid
  draft_lost -->|"Opens Feedback again"| feedback_open
  feedback_invalid -->|"Fills it in"| feedback_written
  feedback_materials -->|"Verbose logging was on"| materials_verbose
  feedback_materials -->|"Closes the form to change the log level"| settings_logs
  feedback_materials -->|"Clicks Add attachment"| trouble_file_picker
  trouble_file_picker -->|"Chooses a file"| file_added
  file_added -->|"Turns off Encrypt"| file_public
  feedback_materials -.->|"Adds a file over 16 MiB"| file_too_large
  feedback_materials -.->|"Makes a ninth file public"| file_too_many
  feedback_materials -.->|"Makes a broken picture public"| file_bad_image
  settings_logs -->|"Makes the problem happen again"| home_again
  file_added -->|"Clicks Post to GitHub"| feedback_confirm
  file_public -->|"Clicks Post to GitHub"| feedback_confirm
  file_too_large -->|"Chooses another file"| trouble_file_picker
  file_too_many -->|"Leaves it encrypted and posts"| feedback_confirm
  file_bad_image -->|"Leaves it encrypted and posts"| feedback_confirm
  feedback_confirm -->|"Clicks Cancel or presses Esc"| feedback_written
  feedback_posting -.->|"No clear answer to the last try"| send_unconfirmed
  feedback_posting -.->|"The service refuses the report"| send_limited
  feedback_posting -.->|"The server deleted an earlier upload"| send_expired
  feedback_posting -->|"Clicks Post in background or presses Esc"| background_post
  background_post -->|"Quits the app before the report is posted, and starts it later"| background_resumed
  background_post -.->|"The last try failed"| background_failed
  background_post -->|"The service answers with a number"| background_sent
  background_resumed -->|"The last try failed"| background_failed
  background_resumed -->|"The service answers with a number"| background_sent
  background_failed -->|"Clicks View, then Try again"| feedback_posting
  background_sent -->|"Clicks View"| sent
  send_unconfirmed -->|"Clicks Try again"| feedback_posting
  send_unconfirmed -->|"Clicks Back"| feedback_written
  send_limited -->|"Waits, then clicks Try again"| feedback_posting
  send_expired -->|"Clicks Try again"| feedback_posting
  sent -->|"Clicks Open"| issue_page
  sent -->|"Clicks My feedback"| history_saved
  sent -.->|"The list cannot be written"| history_not_saved
  sent -.->|"No browser opens"| link_failed
  history_saved -->|"Clicks Open"| issue_page
  link_failed -->|"Finds it later in My feedback"| history_saved
  feedback_written -->|"Clicks Post to GitHub"| feedback_confirm
  feedback_format -->|"Opens Suggested diagnostics"| feedback_materials
  feedback_screenshot -->|"Opens Suggested diagnostics"| feedback_materials
  materials_verbose -->|"Clicks Post to GitHub"| feedback_confirm
  repair_details -->|"Closes the details"| repair_problem
```

| Node | Screen | Screen in Chinese | Picture | What the user sees |
| --- | --- | --- | --- | --- |
| `watching` | Translated subtitles | 译文正常 | app | Everything works. The controls fade after a few seconds. |
| `line-missing` | A line is not translated | 有一句没翻出来 | app | After one second of recovery, the island shows “Translation engine is recovering…” until the engine is ready or recovery fails. |
| `engine-stopped` | The engine does not come back | 引擎没能恢复 | app | The app tries again after 30, 60 and 120 seconds, then every 5 minutes, while there are subtitles. The notice clears when the engine is ready or a translation arrives. Home still says “Subtitles are live” and has no Report error. |
| `exit-failed` | Leaving does not work | 退不出去 | app | The screen capture has not stopped yet. The button stays, and the user can press it again. |
| `nothing-read` | The subtitle is not read | 字幕读不出来 | app | Also shown after the start, until the first line is translated. The message is the same for a box in the wrong place, a protected video that comes out black, and a wrong original language. |
| `fix-language` | Changing the languages on the spot | 当场换语言 | app | A click on the language pair opens the picker. The change applies at once and is kept for the next time. |
| `slow` | Translation is slow | 翻译变慢 | app | Shown when two of the last five lines took 5 seconds or more. If less than 4 GB of memory was free when the engine started, it runs on the processor, which is slower. The island shows “Running on CPU”, but not why. |
| `capture-compat` | Compatibility capture | 兼容捕获模式 | app | The normal capture failed, so the app uses an older one. Translation goes on. Only Home says so. |
| `capture-failed` | The screen cannot be captured | 截不到屏幕 | app | The app keeps trying. When a capture works again, the message goes away by itself. |
| `capture-toast` | The same failure on Home | 首页上的同一个错误 | app | Home has the support code and Report error. The island has neither. The technical text is always in English. |
| `reader-fallback` | Reading with Windows OCR | 改用 Windows OCR | app | The downloaded reader is damaged or missing, so the app uses the next one. Translation goes on. Only Home says so. |
| `reader-stopped` | The reader stops answering | 识别器没有反应 | app | Shown after three failed reads in a row, when no other reader is left. The words are the same as for a failed capture, only the button is different. Home says that text recognition is not responding, and has Stop and repair. |
| `display-changed` | The screen setup changed | 显示器变了 | app | A screen was unplugged, or its size or scaling changed. Translation stops. A message over the video offers Select area for 10 seconds. Home stays where it was and gives the reason in the app’s language. |
| `session-ended` | Translation stopped by itself | 翻译自己停了 | app | The translation task ended with an error of its own. The island says that translation is interrupted, and offers Exit to Home. |
| `repair-running` | The check runs | 正在检查 | app | Opens by itself and starts at once. It checks the files, the acceleration, a test translation and the reader. Close hides the window, and the check goes on. |
| `repair-fine` | Everything is fine | 一切正常 | app | Hardware acceleration is optional. Without it, the check still counts as complete. |
| `repair-fixed` | Repaired | 修好了 | app | The app restored files from this PC, downloaded them after the user agreed, or restarted the engine. The window does not say which. |
| `repair-accel` | Acceleration can be installed | 可以装加速组件 | app | Only on some Snapdragon PCs. Translation works without it. |
| `repair-download` | Files must be downloaded | 需要下载文件 | app | The model or the engine is missing or damaged, and this PC has no good copy. The page does not say how large the download is. |
| `repair-downloading` | Downloading the files | 正在下载 | app | There is no cancel button. Close hides the window, and the download goes on. |
| `repair-download-failed` | The download fails | 下载失败 | app | The text names the download sources. Retry download continues from the part that has already arrived. |
| `repair-language` | Windows needs a language | 缺 Windows 语言包 | app | Only when Windows OCR reads the subtitles. Windows asks for permission first. |
| `repair-language-failed` | The language is not installed | 语言包没装上 | app | The user said No to Windows, or closed the installer. Some installs also need a restart of Windows first. The message then says so. |
| `repair-problem` | A problem remains | 问题还在 | app | The files are fine, but the engine still does not start. The line above the list says what to do: restart the PC and check again. Report this problem opens the feedback form with the diagnostics, and nothing is sent before the user sends it. |
| `repair-details` | Technical details opened | 展开技术详情 | app | The exact error, in English. There is no copy button here. |
| `repair-busy` | Another copy uses the engine | 另一个妙影占用了引擎 | app | The installed and the portable version can be open together, and they share the engine. While the other one uses it, the files cannot be replaced. The check waits 10 seconds, then says to close the other app. |
| `repair-no-core` | Downloading the app’s own engine file | 正在下载应用自带的内核 | app | An antivirus removed it, or an update left the old one. The check downloads it again without another question, because nothing works without it. Then it goes on with the other checks. |
| `repair-protected` | The app’s folder is protected | 安装目录改不了 | app | For example, the MSI package installed the app for all users. The window opens the download page. The installer keeps the settings and the model. |
| `home-again` | Home looks normal | 首页看起来正常 | app | Home checks only that the engine’s files are there. It does not say that the last check failed. |
| `settings-engine` | Check & Repair in Settings | 设置里的「检查与修复」 | app | The same check can be started here at any time when nothing is being translated. |
| `home-needs-repair` | Engine files are missing | 引擎文件不见了 | app | The model or the engine was deleted. Settings are kept. Report error is under the main button. |
| `home-no-core` | The app’s own engine file is gone | 应用自带的内核不见了 | app | The page is the same, but the two language fields show codes such as ja-JP and cannot be opened. Check & Repair brings the file back. |
| `settings-unreadable` | Settings cannot be read | 读不到设置 | app | The app did not get its settings within 5 seconds. Until they are read, translation cannot start. The two languages shown are the defaults, not the user’s own. |
| `settings-restored` | A damaged settings file is replaced | 设置文件坏了，自动换回备份 | none | The app puts back its last good copy and keeps the damaged file beside it. If there is no good copy, the settings return to their defaults. Home says once what happened and offers to show the damaged file. |
| `settings-unsaved` | A change is not saved | 改动没保存 | app | The message names the change. The new value is in use now, and translation starts with it, but it can be gone after the app closes. If the settings file was locked when the app started, only opening the app again helps. |
| `setup-failed` | Setup stops, details copied | 重新设置失败，已复制详情 | app | Setup is the only place with Copy details. The copy holds the code and the exact error, ready to paste into feedback. |
| `start-failed` | Translation cannot start | 翻译启动失败 | app | The island explains that the engine failed to start or took too long. Check & Repair opens the check on Home. |
| `start-damaged` | The engine’s files are damaged | 引擎文件损坏 | app | The island identifies missing or damaged engine files and offers Check & Repair. |
| `start-reader` | The reader cannot start | 识别器启动失败 | app | The reader could not start. Check & Repair checks text recognition on Home. |
| `start-pack` | The downloaded reader is damaged | 下载的识别器损坏 | app | Download reader again is available on the island and on Home. It replaces the damaged reader. |
| `home-start-error` | The same error on Home | 首页上的同一个错误 | app | Home offers the same action and a way to report the error, even when the island does not fit on screen. |
| `home-after` | Home keeps the start failure | 首页保留启动失败提示 | app | Home keeps the message and action until a start or repair succeeds or you dismiss the message. |
| `settings-about` | Send feedback in Settings | 设置里的「发送反馈」 | app | At the bottom of About. The Help page has guides only, and the island and the tray have no feedback. |
| `feedback-open` | The feedback form | 反馈窗口 | app | The left side is for writing. The right side shows what the public will see on GitHub. There is no private report. |
| `feedback-error` | Opened with Report error | 从「报告错误」打开 | app | The type is already chosen, and the records belong to the moment of the error. The user still writes the title and the text. |
| `feedback-narrow` | In a small window | 窗口很小时 | app | Writing and the public view take turns. Two buttons switch between them. |
| `feedback-history` | My feedback | 我的反馈 | app | Up to 100 reports sent from this PC. Remove from list does not touch the issue on GitHub. |
| `history-failed` | My feedback cannot be read | 我的反馈读不出来 | app | The list’s file is damaged or locked. Sending still works, but new reports are not added to the list. |
| `feedback-written` | Type, title and text | 选类型，写标题和正文 | app | The public view changes while the user types. The app version and the Windows version are added unless the user clears the box. |
| `feedback-format` | Formatting the text | 给文字加格式 | app | Nine buttons write Markdown. Ctrl+B, Ctrl+I and Ctrl+K also work. |
| `feedback-screenshot` | A picture in the text | 正文里放截图 | app | A pasted picture is public. The app shrinks it to 1440 pixels and removes hidden data such as the place and time. |
| `feedback-invalid` | Something is missing | 有一项没填 | app | The cursor goes to the empty field, and a small bubble names the problem. It checks the type, then the title, then the text. The text can have 10,000 characters. |
| `draft-lost` | Closed before sending | 没发就关了窗口 | none | The × and Esc close the form without a question. The text and the files are gone. |
| `feedback-materials` | What the app adds | 应用附上的资料 | app | Only Runtime diagnostics is ticked in advance: versions, reader, speed and error counts. The user can read every item here. All of them are encrypted, and only maintainers can open them. |
| `materials-verbose` | With Verbose logs | 开了详细日志时 | app | The captured picture, the recognized text and the translation can be added too. None of them is ticked in advance. |
| `settings-logs` | Log level | 日志级别 | app | The user must turn on Verbose and make the problem happen again. The page does not show where the logs folder is. |
| `trouble-file-picker` | Choosing a file | 选文件 | mockup | One file at a time. Files can also be dropped on the form. |
| `file-added` | A file is attached | 附件加好了 | app | Every file starts encrypted. The public view shows only how many encrypted items there are. |
| `file-public` | The file is made public | 把附件设为公开 | app | Anyone can then download it. Its name and size appear in the public view. |
| `file-too-large` | The file is too large | 文件太大 | app | All encrypted files together can have 16 MiB. A public file can have 10 MiB, and all public files together 20 MiB. The file is not added, and the message does not name it. |
| `file-too-many` | Too many public files | 公开文件太多 | app | Eight at most, with the pictures in the text. The ninth stays encrypted. |
| `file-bad-image` | The picture cannot be public | 图片不能公开 | app | The app cannot open this picture file. It stays attached and encrypted. Files that are not pictures can be public whatever their type. |
| `feedback-confirm` | One last check | 发布前确认 | app | It repeats what becomes public, and how many items are encrypted. Ctrl+Enter also posts. |
| `feedback-posting` | Posting | 正在发布 | app | The app encrypts the items and uploads everything. If the connection fails, it tries again by itself for about 18 minutes. Post in background closes the form at once. |
| `send-unconfirmed` | No confirmation | 没收到回执 | app | The last try had no clear answer, so the report may be on GitHub already. Try again sends the same report and does not make a second issue. After any change in the form, it can. |
| `background-post` | Posting in the background | 在后台发布 | app | The form closes, and the report goes on, also while the window is in the tray. My feedback lists it until it is posted and can cancel it. |
| `background-resumed` | After the app starts again | 重启应用之后 | app | A confirmed report that was not posted goes on by itself. This message appears only when the first try fails. Until it is posted, an encrypted copy stays on the PC for up to seven days. |
| `background-failed` | Not posted in the background | 后台没能发布 | app | View opens the form as it was, with the reason and Try again. Dismissing the message clears the report. |
| `send-limited` | The service says no | 服务器拒收 | app | More than six tries in a minute from one network, or more than 120 new reports from everyone that day. If the service finds the report itself invalid, the text says only that it could not be posted. |
| `send-expired` | An earlier upload is too old | 之前上传的已过期 | app | Only when a try failed and the form stayed open for a long time: more than a day with public files, 30 days without them. Try again works right away. |
| `sent` | Feedback sent | 反馈发出去了 | app | The number is the public issue on GitHub. The user follows the answer there. The form keeps what was sent, but nothing can be changed. |
| `background-sent` | Posted in the background | 后台发布成功 | app | The message stays until the user closes it. View shows the link to the issue. |
| `issue-page` | The issue on GitHub | GitHub 上的工单 | none | Opens in the browser. Anyone can read the title, the text and the public files. Encrypted items are only a count. The service deletes all files 30 days after the issue is closed. The app does not tell the user about answers. |
| `history-saved` | Listed in My feedback | 已记入我的反馈 | app | The list keeps the number, the title, the type and the date. It does not keep the text, and it does not show whether the issue is solved. |
| `history-not-saved` | Sent, but not listed | 发出去了，但没记下来 | app | The report is on GitHub. Only the list on this PC could not be written, so the user must keep the link. |
| `link-failed` | The link does not open | 链接打不开 | app | Windows could not open a browser. Copy link still works. |
