---
'pixi-marrow': patch
---

`diagnose`, `serializeTree` and `watch` throw a `MarrowError` for a root that was destroyed. A report no longer fails for a container that a skeleton left. `installDevtools` refuses `every` below 1, and its ticker waits for a root with one warning. `MarrowDebug` draws nothing while it is hidden, stays out of the bounds of its skeleton and shows 16 event labels at most.
