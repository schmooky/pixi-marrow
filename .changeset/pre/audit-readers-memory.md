---
'pixi-marrow': patch
---

A damaged file of some hundred bytes could make a reader keep hundreds of megabytes. A binary 4.1 or 4.2 file could also give a pose that is not a number. The readers now check each count against what the file holds.

- A binary count of keys, curves or triangles cannot ask for more than the bytes that remain in the file.
- A binary timeline cannot hold more Bezier curves than it declares, and it cannot declare more than its keys can use.
- A JSON list of keys or of names must be a list, and the vertex count of an attachment must fit its `vertices`.
- A binary 4.1 or 4.2 timeline without keys throws a `MarrowError`. Before, its animation had a duration that is not a number.
