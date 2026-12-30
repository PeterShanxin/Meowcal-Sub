# Daily use

<!-- Generated from daily-use.json by scripts/user-flows/check.mjs --write. Do not edit. -->

A film in the evening, from opening the app to putting it away.

Thick arrows are the main path, thin arrows are choices, and dotted arrows are problems.

```mermaid
flowchart TB
  subgraph open_stage["Open the app"]
    daily_desktop["The icon on the desktop"]
    home["Home, ready to start"]
    daily_tray_menu["The menu of the tray icon"]
    languages["Changing a language"]
    swap_blocked["Swap is not available"]
    home_swapped["The two languages swapped"]
    home_find["Home with automatic finding on"]
    other_screen["The window is on another screen"]
    no_shortcuts["Home shows the working shortcut"]
    shortcut_taken["The combination is already in use"]
    shortcut_set["A new combination"]
    shortcuts_off["Shortcuts turned off"]
  end
  subgraph area_stage["Draw the area"]
    box_last["The selector opens with the last box"]
    box_draw["Drawing a new box"]
    box_ready["The new box is ready"]
    box_screens["The hint for two screens"]
    box_enter["A box from the keyboard"]
    box_small["The box is too small"]
    box_edge["A box at the bottom edge"]
    box_large["A box over almost the whole screen"]
    box_no_room["No room outside the box"]
    box_display_changed["The screen changed while drawing"]
  end
  subgraph watch_stage["Watch"]
    loading["Loading the translation model"]
    last_areas["The last areas are back"]
    home_starting["Home while translation starts"]
    finding["Looking for subtitles"]
    found["Found and translated"]
    finding_slow["Nothing found after 30 seconds"]
    started["Translation starts"]
    reading["The film with its translation"]
    faded["Only the translation stays"]
    island_languages["Changing the languages while watching"]
    language_changed["The new translation language"]
    language_refused["The language cannot be read yet"]
    island_style["The subtitle style on the island"]
    home_running["Home during the film"]
    inside_box["The translation inside a large area"]
    engine_stopped["The engine stops"]
    island_keyboard["The island from the keyboard"]
    found_frame["The frame of a found area"]
    stop_finding["Stop finding here?"]
  end
  subgraph arrange_stage["Move things"]
    plate_drag["Moving the translation"]
    plate_moved["The translation in its new place"]
    plate_keyboard["Moving it with the arrow keys"]
    plate_reset["Back below the area"]
    add_area["Adding a second area"]
    add_too_small["The second box is too small"]
    two_areas["Two areas, two translations"]
    join_drag["Putting two translations together"]
    joined["One place, two lines"]
    all_frames["The frames of all areas"]
    six_areas["Six areas are the limit"]
  end
  subgraph change_stage["The next film"]
    quiet["No subtitles for a while"]
    quiet_area["Remove this area?"]
    redraw["Redraw"]
    film_moved["The next film does not fit the area"]
    found_place["Did the subtitles move?"]
    video_other_screen["The video goes to the other screen"]
    screen_changed["The screen is unplugged or changed"]
    screen_changed_home["The reason in Home"]
    area_drag["Moving the area"]
    area_fits["The area fits again"]
    no_areas["No area left"]
  end
  subgraph stop_stage["Stop and close"]
    farewell["The island says goodbye"]
    exit_stuck["Translation does not stop yet"]
    home_stopped["Home after the film"]
    tray_notice["The app keeps running"]
    daily_in_tray["The app in the tray"]
    quit["The app closes"]
  end
  daily_desktop ==>|"Opens the app"| home
  daily_desktop -->|"The app still runs: right-clicks its tray icon"| daily_tray_menu
  daily_tray_menu -->|"Clicks Select Area"| box_last
  daily_tray_menu -->|"Clicks Show Window"| home
  daily_tray_menu -->|"Clicks Quit"| quit
  home ==>|"Plays the video and clicks Select subtitle area"| box_last
  home -->|"Clicks a language"| languages
  home -->|"Clicks Swap languages"| home_swapped
  home -->|"Automatic finding is on"| home_find
  home -->|"Moves the window to a second screen"| other_screen
  home -.->|"Another app uses Ctrl+Alt+T"| no_shortcuts
  home -->|"Clicks Use last areas or presses Ctrl+Alt+T"| loading
  languages -.->|"Translates into Arabic"| swap_blocked
  languages -->|"Picks a language or presses Esc"| home
  swap_blocked -->|"Picks another translation language"| languages
  home_swapped -->|"Clicks Swap languages again"| home
  home_find -->|"Clicks Start translation or presses Ctrl+Alt+R"| loading
  other_screen -->|"Clicks Select subtitle area"| box_screens
  other_screen -->|"Moves the window back"| home
  no_shortcuts -->|"Opens Settings, then Shortcuts"| shortcut_taken
  shortcut_taken -->|"Presses a new combination"| shortcut_set
  shortcut_taken -->|"Turns the switch off"| shortcuts_off
  shortcut_set -->|"Returns to Home"| home
  shortcuts_off -->|"Turns shortcuts back on and returns to Home"| no_shortcuts
  box_last ==>|"Clicks Redraw"| box_draw
  box_draw ==>|"Drags across one line of subtitles"| box_ready
  box_ready ==>|"Clicks Confirm and start"| loading
  box_last -->|"The PC has a second screen"| box_screens
  box_last -.->|"The resolution changes, then clicks Confirm and start"| box_display_changed
  box_last -->|"Presses Enter to use the same box"| loading
  box_last -->|"Presses Esc or clicks Exit"| home
  box_screens -->|"Presses Esc and moves the window"| home
  box_display_changed -->|"Presses Esc"| home
  box_draw -->|"Presses Enter"| box_enter
  box_draw -.->|"Draws a tiny box"| box_small
  box_draw -->|"Presses Esc, clicks Cancel or right-clicks"| home
  box_enter -->|"Presses Enter again"| loading
  box_small -->|"Drags again"| box_ready
  box_ready -->|"The subtitles are at the very bottom"| box_edge
  box_ready -->|"Draws a very large box"| box_large
  box_large -->|"The overlay is visible in recordings"| box_no_room
  box_ready -->|"Clicks Save and exit"| home
  box_ready -->|"Clicks Redraw"| box_draw
  box_edge -->|"Clicks Confirm and start"| loading
  box_large -->|"Clicks Confirm and start"| inside_box
  box_no_room -->|"Turns the switch off"| box_large
  loading ==>|"The model is loaded"| started
  started ==>|"The next subtitle appears"| reading
  reading ==>|"The pointer stays away for four seconds"| faded
  loading -->|"Used the last areas"| last_areas
  loading -->|"Looks at Home"| home_starting
  loading -->|"Automatic finding is on"| finding
  loading -->|"Clicks × on the island"| home
  last_areas -->|"Keeps watching"| faded
  home_starting -->|"The model is loaded"| started
  finding -->|"A subtitle appears"| found
  finding -.->|"30 seconds pass"| finding_slow
  finding -->|"Clicks Add a subtitle area"| add_area
  found -->|"Keeps watching"| faded
  found -->|"The first line stays for 15 seconds, or later there is no readable text for 60 seconds or no new line for 10 minutes"| finding
  finding_slow -->|"A subtitle appears"| found
  finding -->|"Clicks either language"| island_languages
  finding_slow -->|"Clicks either language"| island_languages
  no_areas -->|"Clicks either language"| island_languages
  reading -->|"Clicks either language"| island_languages
  reading -->|"Clicks Subtitle style"| island_style
  reading -->|"Looks at Home"| home_running
  reading -->|"The area covers almost the whole screen"| inside_box
  reading -.->|"The engine stops and cannot start again"| engine_stopped
  reading -->|"Clicks Exit translation"| farewell
  island_languages -->|"Picks another translation language"| language_changed
  island_languages -.->|"Picks Russian without its pack"| language_refused
  island_languages -->|"Presses Esc or clicks ×"| reading
  language_changed -->|"Keeps watching"| faded
  language_refused -->|"Goes to the main window to stop first"| home_running
  language_refused -->|"Closes the list"| reading
  island_style -->|"Presses Esc or clicks ×"| reading
  home_running -->|"Clicks Stop translation or presses Ctrl+Alt+T"| home_stopped
  home_running -->|"Closes the window"| reading
  inside_box -->|"Presses Ctrl+Alt+T"| home_stopped
  inside_box -->|"Drags the frame smaller"| reading
  engine_stopped -->|"Clicks Exit and repair, and the repair succeeds"| home
  faded -->|"Presses Ctrl+Alt+R"| island_keyboard
  faded -->|"Points at the translation of a found area"| found_frame
  found_frame -->|"Shows every subtitle area and removes it, twice"| stop_finding
  faded -->|"Points near the area"| reading
  island_keyboard -->|"Presses Esc to return to the previous window"| faded
  island_keyboard -->|"Tabs to the translation and uses the arrow keys"| plate_keyboard
  island_keyboard -->|"Presses Enter on Exit translation"| farewell
  found_frame -->|"Moves the pointer away"| faded
  found_frame -->|"Clicks Show every subtitle area"| all_frames
  stop_finding -->|"Clicks Stop here or ×"| faded
  faded ==>|"Drags the translation"| plate_drag
  plate_drag ==>|"Lets go"| plate_moved
  plate_moved ==>|"A quiet scene, or the film is paused"| quiet
  plate_drag -->|"Uses the arrow keys instead"| plate_keyboard
  plate_keyboard -->|"Lets go of the keys"| plate_moved
  plate_moved -->|"Clicks the reset button or double-clicks"| plate_reset
  plate_moved -->|"Other text at the top: clicks Add a subtitle area"| add_area
  plate_moved -->|"Several areas: clicks Show every subtitle area"| all_frames
  plate_reset -->|"Keeps watching"| faded
  add_area -->|"Drags across the text at the top"| two_areas
  add_area -.->|"Draws a tiny box"| add_too_small
  add_area -->|"Presses Esc"| reading
  add_too_small -->|"Clicks Add a subtitle area again"| add_area
  two_areas -->|"Drags one translation onto the other"| join_drag
  two_areas -->|"Clicks the areas button"| all_frames
  join_drag -->|"Lets go"| joined
  joined -->|"Clicks the split button"| two_areas
  all_frames -.->|"Draws a seventh area"| six_areas
  all_frames -->|"Clicks the button again, or waits"| faded
  six_areas -->|"Removes an area with ×"| all_frames
  quiet ==>|"Opens the next film in a smaller window"| film_moved
  found_place -->|"Clicks Use this place"| area_fits
  film_moved -->|"The film plays for about a minute"| found_place
  found_place -->|"Clicks Redraw"| redraw
  found_place -->|"Clicks ×"| film_moved
  redraw -->|"Draws the new box"| area_fits
  film_moved ==>|"Drags the outline of the area"| area_drag
  area_drag ==>|"Lets go over the subtitles"| area_fits
  area_fits ==>|"The film ends: clicks Exit translation"| farewell
  quiet -->|"Automatic finding is on and the area has no text for 90 seconds"| quiet_area
  quiet -->|"The next subtitle appears"| faded
  quiet_area -->|"Clicks Remove"| no_areas
  quiet_area -->|"Clicks × or waits"| quiet
  film_moved -->|"The video is on another screen"| video_other_screen
  film_moved -.->|"A screen is unplugged, or its resolution changes"| screen_changed
  film_moved -->|"Stops, then draws a new box"| farewell
  film_moved -->|"Automatic finding is on"| found
  video_other_screen -->|"Presses Ctrl+Alt+T and starts there again"| home_stopped
  screen_changed -->|"Clicks Select area"| box_draw
  screen_changed -->|"Opens Home"| screen_changed_home
  screen_changed_home -->|"Clicks Select subtitle area"| box_draw
  area_drag -->|"Clicks × on the frame instead"| no_areas
  no_areas -->|"Clicks Add a subtitle area"| add_area
  no_areas -->|"Automatic finding is on"| finding
  farewell ==>|"Looks at Home, still open"| home_stopped
  home_stopped ==>|"Clicks × on the window"| daily_in_tray
  home_stopped -->|"Clicks × for the first time"| tray_notice
  tray_notice -->|"Clicks Keep running"| daily_in_tray
  tray_notice -->|"Clicks Quit Meowcal Sub"| quit
  farewell -.->|"The screen capture does not stop"| exit_stuck
  exit_stuck -->|"Clicks Exit translation again"| farewell
  home_stopped -->|"Clicks Select subtitle area for one more film"| box_last
  daily_in_tray -->|"Right-clicks the icon and clicks Quit"| quit
  daily_in_tray -->|"Clicks the icon, or the one on the desktop"| home
  quit -->|"Opens the app the next evening"| daily_desktop
  reading -->|"Clicks Add a subtitle area"| add_area
  film_moved -->|"Clicks Add a subtitle area"| add_area
```

| Node | Screen | Screen in Chinese | Picture | What the user sees |
| --- | --- | --- | --- | --- |
| `daily-desktop` | The icon on the desktop | 桌面上的图标 | mockup | The app does not start with Windows. Its window opens at its last place and size. When the app already runs, the icon brings back its window, also a minimized one. |
| `home` | Home, ready to start | 首页，可以开始 | app | The language pair is the last one used, and the greeting changes each time. Use last areas shows only on the screen where the last session ran. |
| `daily-tray-menu` | The menu of the tray icon | 托盘图标的菜单 | mockup | A left click on the icon opens the window without this menu. Settings opens the window on its Settings page. Select Area does not need the window, and first stops a running translation. |
| `languages` | Changing a language | 换语言 | app | Recent choices come first, and typing searches the list. The choice is saved at once. A language without its subtitle pack brings an offer to install it. |
| `swap-blocked` | Swap is not available | 互换按钮是灰的 | app | The app can translate into Arabic but cannot read Arabic subtitles. The reason shows only when the pointer rests on the button. |
| `home-swapped` | The two languages swapped | 两种语言互换了 | app | One click exchanges the two languages and saves the pair. |
| `home-find` | Home with automatic finding on | 首页，已打开自动找字幕 | app | The main button starts without an area. Use last areas stays beside it. |
| `other-screen` | The window is on another screen | 窗口在另一块屏幕上 | app | The last areas belong to the first screen, so Use last areas goes away. Home does not say why. |
| `no-shortcuts` | Home shows the working shortcut | 首页显示可用的快捷键 | app | Another app uses Ctrl+Alt+T. Home still shows Ctrl+Alt+R for selecting an area. |
| `shortcut-taken` | The combination is already in use | 快捷键被占用 | app | Settings identifies the occupied combination and the active shortcut. Either can be changed independently. |
| `shortcut-set` | A new combination | 换一个组合键 | app | The user clicks the field and presses the new keys. Both shortcuts work again at once. |
| `shortcuts-off` | Shortcuts turned off | 关掉快捷键 | app | Neither shortcut works, in any app. The combinations stay saved. |
| `box-last` | The selector opens with the last box | 选区打开，上次的框还在 | app | The screen dims over a still picture of all that is on it, also the app window when that covers the video. Areas that were moved during a session do not change this box. |
| `box-draw` | Drawing a new box | 重新框选 | app | The last box stays saved until a new one is confirmed. |
| `box-ready` | The new box is ready | 新框好了 | app | The mouse or the arrow keys move the box, and Shift with the arrow keys resizes it. Save and exit keeps this box for the selector, but Use last areas still brings back the areas of the last session. |
| `box-screens` | The hint for two screens | 两块屏幕时的提示 | app | The selector opens on the screen that holds the app window, or under the pointer when a shortcut or the tray menu opened it. On a screen without a last box, it opens empty. |
| `box-enter` | A box from the keyboard | 用键盘放一个框 | app | Enter places a box low on the screen and puts the focus on Confirm and start. Tab moves through the buttons, and the arrow keys move the box. |
| `box-small` | The box is too small | 框太小 | app | The rejected box stays on the screen. The user can drag again at once. |
| `box-edge` | A box at the bottom edge | 框贴着屏幕底边 | app | With no room below the box, the buttons sit above it. They always stay on the screen. |
| `box-large` | A box over almost the whole screen | 框住几乎整个屏幕 | app | The selector says nothing about the size. The translation will sit inside the box. |
| `box-no-room` | No room outside the box | 选区外放不下译文 | app | Shown only when the overlay is visible in recordings. The user makes the box smaller, or turns the switch off here. Confirm and start still works, but then no translation shows. |
| `box-display-changed` | The screen changed while drawing | 框的时候屏幕变了 | app | The resolution changed or a screen was unplugged after the selector opened. No box can be confirmed until the user presses Esc and opens the selector again. |
| `loading` | Loading the translation model | 加载翻译模型 | app | The model leaves memory five minutes after the last session, so the first start of the evening waits here. With the model still loaded, this passes in a moment. |
| `last-areas` | The last areas are back | 上次的区域回来了 | app | Nothing to draw. The areas, the places of the translations and the joined ones are as the last session left them. |
| `home-starting` | Home while translation starts | 启动时的首页 | app | The languages and the button are locked until the start ends. Only × on the island cancels it. |
| `finding` | Looking for subtitles | 正在寻找字幕 | app | The app looks over the whole screen for text in the script of the original language. The island waits at the top; its language pair remains available. |
| `found` | Found and translated | 找到并翻译 | app | A dashed frame marks an area that the app found. If the first line stays on screen for 15 seconds, the area goes away. Once the line changes, the area stays when the film is paused. It goes away after 60 seconds without readable text or 10 minutes without a new line. Once the user moves its translation, it stays. |
| `finding-slow` | Nothing found after 30 seconds | 30 秒还没找到 | app | The animation stops and the text stays the same. The app goes on looking, less often. Changing the languages restarts the search. |
| `started` | Translation starts | 翻译开始 | app | The language pair shows for about two seconds. Then the island waits for the first subtitle. |
| `reading` | The film with its translation | 边看边翻 | app | The island holds the language pair, the speed, and buttons to add an area, change the style and exit. It cannot be dragged: it follows the lowest area. |
| `faded` | Only the translation stays | 只剩译文 | app | The frame and the island fade. They come back when the pointer comes near the area or onto the translation, or when the user presses Ctrl+Alt+R. Clicks anywhere else reach the player. |
| `island-languages` | Changing the languages while watching | 边看边换语言 | app | The original language and target open their searchable lists directly on the island; the swap button stays between them. |
| `language-changed` | The new translation language | 换成新语言了 | app | The old line clears, and the subtitle on the screen is translated again into the new language. The new pair is saved for the next session too. |
| `language-refused` | The language cannot be read yet | 这个语言还读不了 | app | The list also holds languages whose subtitle pack is not installed. The film goes on with the old pair. The pack is installed in the main window, and only after the translation stops. |
| `island-style` | The subtitle style on the island | 在翻译岛上调样式 | app | The translation changes while the user moves a slider. The Subtitle style page has the same settings, and also the place where a translation starts out. |
| `home-running` | Home during the film | 看片时的首页 | app | The languages are locked. × only hides the window, and the translation goes on. In any app, Ctrl+Alt+T stops translation and Ctrl+Alt+R moves keyboard focus to the island. |
| `inside-box` | The translation inside a large area | 区域太大，译文放在里面 | app | With no room outside the area, the island moves inside it, first to the upper right, clear of the translation. When the user drags the frame smaller, the island goes back outside. |
| `engine-stopped` | The engine stops | 翻译引擎停了 | app | The last line stays on the screen. The button leaves the translation and opens Check & Repair in the main window. |
| `island-keyboard` | The island from the keyboard | 用键盘操作翻译岛 | app | During translation, Ctrl+Alt+R brings the island back and puts keyboard focus on its first button. Tab moves through the buttons and on to the translation. Esc returns to the previous window. |
| `found-frame` | The frame of a found area | 看看找到的区域 | app | With several areas, the frame of a found one shows only while the pointer is on its translation. The lowest area is an exception. The frame hides again before the pointer reaches its ×, so Show every subtitle area has to be on to remove it. |
| `stop-finding` | Stop finding here? | 以后不在这里找了？ | app | Asked when the user removes a found area at the same place twice within five minutes. The question is about that place, but it shows beside the lowest area, for 12 seconds. Stop here counts only until this translation ends. |
| `plate-drag` | Moving the translation | 拖动译文 | app | The translation can go anywhere on this screen, also over the area, unless the overlay is visible in recordings. The frame of its area lights up during the drag. |
| `plate-moved` | The translation in its new place | 译文换了位置 | app | Every next line appears here, and Use last areas brings the place back. After a new box, the translation starts below the area again. |
| `plate-keyboard` | Moving it with the arrow keys | 用方向键移动 | app | Press Ctrl+Alt+R, then Tab to the translation. Move it with the arrow keys. Shift makes each step five times as long. The place is saved when the keys rest. Esc returns to the previous window. |
| `plate-reset` | Back below the area | 放回原处 | app | The tip shows at most twice after each start of the app. A double click on the translation does the same as the button. |
| `add-area` | Adding a second area | 再加一个区域 | app | The film keeps playing below. The area is added when the mouse button is released, with no button to confirm. |
| `add-too-small` | The second box is too small | 第二个框太小 | app | The outline is dashed. On release the box disappears without a message, and no area is added. |
| `two-areas` | Two areas, two translations | 两个区域，两条译文 | app | Each area has its own translation. With two or more areas, the island also gets the button Show every subtitle area. |
| `join-drag` | Putting two translations together | 把两条译文合到一起 | app | The line above says what letting go does. A button on the translation joins it with the nearest one without a drag. |
| `joined` | One place, two lines | 合成一块 | app | The line of the upper area comes first. The button above it shows the two apart again. |
| `all-frames` | The frames of all areas | 显示所有区域 | app | A solid frame is an area of the user, a dashed one was found by the app. A found area that is moved or resized belongs to the user from then on. After × on a found area, the app leaves that place alone for a minute. |
| `six-areas` | Six areas are the limit | 最多六个区域 | app | The add button stays, and a seventh box can be drawn. On release it disappears, and nothing names the limit. |
| `quiet` | No subtitles for a while | 好一阵没有字幕 | app | The app has no pause button. When the film is paused on a subtitle, the translation of an area of the user stays. A film without dialogue and a paused film need no answer, so the island only waits. |
| `quiet-area` | Remove this area? | 要移除这个区域吗？ | app | With automatic finding on, the app asks once after 90 seconds without text in a drawn area. Without an answer the question leaves after 12 seconds, and the area stays. |
| `redraw` | Redraw | 重新框选 | app | Draw a box around the subtitles in their new place. Reading continues there as soon as the user lets go. |
| `film-moved` | The next film does not fit the area | 下一部片子和框对不上 | app | An area stays in place when the video goes full screen or its window moves. With one drawn area and automatic finding off, the app looks for the subtitles after a minute without a new line, and only while the picture moves. |
| `found-place` | Did the subtitles move? | 字幕位置是否已更改？ | app | The area in use keeps its frame. The app saw several different lines at another place and marks its corners. Nothing moves until the user clicks. If the old area never read a subtitle, the island says Subtitles found elsewhere. The offer leaves by itself when the old area reads a subtitle again. |
| `video-other-screen` | The video goes to the other screen | 视频挪到另一块屏幕 | app | The session stays on the screen where it started, also when the app window moves over. To follow the video, the user stops and starts again on the other screen. |
| `screen-changed` | The screen is unplugged or changed | 屏幕拔掉或改了分辨率 | app | Translation stops. A message over the video explains why and offers Select area to draw a new box on this screen. Click × or wait 10 seconds to close it. Home also gives the reason. |
| `screen-changed-home` | The reason in Home | 首页说明原因 | app | Home explains in the app’s language that the display changed and asks the user to select the subtitle area again. |
| `area-drag` | Moving the area | 把区域挪过去 | app | A drag just inside the outline moves the area. A drag on the edge or a corner resizes it. |
| `area-fits` | The area fits again | 又对上了 | app | Reading goes on at the new place at once, without a stop. Use last areas remembers this place. |
| `no-areas` | No area left | 一个区域都没有了 | app | The session goes on without an area, and the island moves to the top of the screen. Its language pair remains available. With automatic finding on, the app starts to look again instead. |
| `farewell` | The island says goodbye | 翻译岛说再见 | app | The line shows for about a second, then the island closes. No window opens. With reduced motion, the island closes without the line. |
| `exit-stuck` | Translation does not stop yet | 一时停不下来 | app | The screen capture did not end within two seconds. The same button tries again. |
| `home-stopped` | Home after the film | 看完回到首页 | app | The message goes away after four seconds. When Home or the shortcut stops the translation, the island fades without the goodbye. |
| `tray-notice` | The app keeps running | 妙影会留在后台 | app | Shows only the first time that the user closes the window. It says how to open the window again and how to close the app completely. |
| `daily-in-tray` | The app in the tray | 收进托盘 | mockup | × hides the window and the app still runs. The shortcuts keep working from here. |
| `quit` | The app closes | 彻底退出 | none | Quit asks nothing. During a film, the island and the translation disappear at once, without the goodbye. The last areas are already saved, except for a change in the last two seconds. |
