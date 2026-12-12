# Meowcal Core — unreleased

Core adds the optional Arabic PP-OCRv5 recognizer. It returns Arabic-script
subtitles in reading order, including numbers and Latin words, and joins
fragments on the same row. It expands Arabic presentation forms into ordinary
text, merges duplicate spaces where fragments meet, and attaches detached
sentence punctuation to the preceding word. Percent and currency signs stay
with their numbers. Latin-only and digit-only rows keep their visual order.
Arabic, Persian, Urdu and Uyghur remain candidates for Sub 1 pending
per-language evaluation.
