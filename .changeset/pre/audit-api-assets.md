---
'pixi-marrow': minor
---

`MarrowAsset.from` is gone. It was deprecated: call `MarrowAsset.fromData`, which takes the same argument. `MarrowAsset.get` and `MarrowAsset.fromCache` both stay, and do the same.

- `MarrowAsset.load` never throws from the call: a wrong argument rejects the promise with a `MarrowError`, before any request. It checks the keys of its options, so a key with a typo, such as `outline`, rejects. An `atlas` that is no string and a `renderMode` that is none reject too, also for an asset that is shared.
- Outlines with damaged content that are passed to `MarrowSpine.from` or `MarrowAsset.fromCache` leave no rejection that nobody handles. The console warns once, the regions keep their quads, and `asset.optimized` still rejects for a game that reads it.
- The warning of outlines that were not read has a new text: `pixi-marrow: the outlines were not read, so every region keeps its quad:`.
