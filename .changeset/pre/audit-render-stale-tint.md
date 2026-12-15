---
'pixi-marrow': patch
---

In the batched mode, a slot that showed again kept an old tint and an old alpha of its display object. This occurred when the object or a parent changed its alpha or its tint while the slot was hidden. The triangles of a clip had the same fault in the frame in which the tint changed. A slot that shows again now gets the tint of that moment. A skeleton whose tint stays the same writes nothing more than before.
