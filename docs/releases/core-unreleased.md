# Meowcal Core — unreleased

Recognition packs now install the verified model and dictionary together.
Core keeps models installed by 0.3.0 and supplies their dictionaries offline.
Check & Repair restores both files from local copies and reports
`recognitionPacks` state `needsDownload` when it needs a fresh model.
Only an explicit `ocrPackInstall` can download a recognition model.

Core adds the optional Arabic PP-OCRv5 recognizer. It returns Arabic-script
subtitles in reading order, including numbers and Latin words, and joins
fragments on the same row. It expands Arabic presentation forms into ordinary
text, merges duplicate spaces where fragments meet, and attaches detached
sentence punctuation to the preceding word. Percent and currency signs stay
with their numbers. Latin-only and digit-only rows keep their visual order.
Arabic, Persian, Urdu and Uyghur remain candidates for Sub 1 pending
per-language evaluation.
