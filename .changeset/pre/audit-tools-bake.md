---
'pixi-marrow': patch
---

A file of baked clips is checked before a clip of it plays. The rate, the number of frames and the duration must fit each other and the arrays. Two arrays cannot share bytes. A clip holds 100000 frames at most, so `bakeAnimation` throws for a rate above that. The bake budget no longer drops a clip that a display object still plays.
