---
'pixi-marrow': patch
---

The cache of tinted copies of the Canvas renderer held up to 32,768 small canvases, and then read all of them for each new copy. It now holds 4,096 canvases at most and drops one without a scan of the others. It is emptied when its Canvas renderer is destroyed.
