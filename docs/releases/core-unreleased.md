# Meowcal Core — unreleased

Recognition packs now install the verified model and dictionary together.
Core keeps models installed by 0.3.0 and supplies their dictionaries offline.
Check & Repair restores both files from local copies and reports
`recognitionPacks` state `needsDownload` when it needs a fresh model.
Only an explicit `ocrPackInstall` can download a recognition model.
