#!/usr/bin/env python3
"""Generate sample-whitespace.po with real NBSP and multiline segments."""

from pathlib import Path

NBSP = "\u00a0"
TAB = "\t"

PO = f'''# Locversia sample — whitespace QA (NBSP + line breaks)
# Load this file, then enable Settings → Show spaces.
# On main: · regular space | ° non-breaking space | → tab
# Line breaks are real multiline content (no ↵ marker on main yet).

msgid ""
msgstr ""
"Content-Type: text/plain; charset=UTF-8\\n"
"Language: en\\n"

# Double spaces between words (look for · ·)
msgid "Double  space  between  words."
msgstr "Doble  espacio  entre  palabras."

# Non-breaking spaces (U+00A0 — look for blue °)
msgid "Non-breaking{NBSP}spaces{NBSP}keep{NBSP}words{NBSP}together."
msgstr "Los{NBSP}espacios{NBSP}duros{NBSP}mantienen{NBSP}unidas{NBSP}las{NBSP}palabras."

# Tab between columns (look for →)
msgid "Column one{TAB}Column two"
msgstr "Columna uno{TAB}Columna dos"

# Line break inside one segment (two lines in source and target)
msgid ""
"Line one in this segment.\\n"
"Line two in the same segment."
msgstr ""
"Línea uno en este segmento.\\n"
"Línea dos en el mismo segmento."

# Mix: spaces, NBSP, tab, and line break
msgid "Before{NBSP}after{TAB}tabbed, then break.\\nNext line here."
msgstr "Antes{NBSP}después{TAB}tabulado, luego salto.\\nSiguiente línea aquí."
'''

TXT = f'''Locversia whitespace sample (plain text)
Enable Settings → Show spaces after loading.

Double  spaces  here  (·)

Non-breaking{NBSP}spaces{NBSP}here  (°)

Tab{TAB}separated{TAB}columns  (→)

Line one in this block.
Line two after an Enter in the source file.
'''

out = Path(__file__).resolve().parent.parent / "samples"
(out / "sample-whitespace.po").write_text(PO, encoding="utf-8")
(out / "sample-whitespace.txt").write_text(TXT, encoding="utf-8")
print("Wrote samples/sample-whitespace.po and samples/sample-whitespace.txt")
