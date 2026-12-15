---
'pixi-marrow': patch
---

A batched skeleton that outlived its render group or its stage threw a `TypeError` in its next update. This occurred when the group was destroyed without `{ children: true }`. The skeleton now lets go of the destroyed batcher and draws in the batch of its next render group. A batched skeleton that shows no slot now adds nothing to the bounds of a parent: a rotated one made them infinite. A batcher keeps no skeleton and no texture of a build that is over.
