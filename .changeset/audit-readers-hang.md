---
'pixi-marrow': patch
---

A damaged skeleton file could make `importSkeleton`, `describeSkeleton` or the first update run without an end. The readers now throw a `MarrowError` for such a file.

- A JSON deform key whose `vertices` is not a list.
- A physics constraint in a JSON file whose FPS is below 0, above 1,000,000 or no number. An FPS of 0 plays as in the official runtime: the physics make no step.
- Weights with a count of bones below 0. `describeSkeleton` also ends on a model that has such a count.
