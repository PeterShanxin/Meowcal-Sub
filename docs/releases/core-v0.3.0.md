# Meowcal Core 0.3.0

Core now answers one question for both apps: which languages exist, which of them can be translated, and which reader can recognize subtitles in each. The new `languages` method returns all 38 languages HY-MT translates, with their names, script and text direction. The readers listed for each language match what the apps use today, so nothing changes on screen yet.

Core can also download optional recognizer packs for scripts the built-in reader cannot read: Korean, Russian and Ukrainian, Kazakh and Mongolian, Thai, Hindi and Marathi, Tamil, and Telugu. A pack is downloaded only when an app asks for it, is verified before use, is shared between apps on the same PC, and is kept across Core upgrades without downloading it again. Check & Repair reports each installed pack separately. No app uses packs yet; each language is switched on only after it passes the multilingual recognition gate.
