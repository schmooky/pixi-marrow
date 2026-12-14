---
'pixi-marrow': patch
---

`pixi-marrow typegen` and `generateNames` write a file that is safe to compile whatever the skeleton holds. An editor version or a name can no longer end its comment or its string and add code to the file. That holds for `*/`, a quote, a line break and a hidden character.
