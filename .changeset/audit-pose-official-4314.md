---
'pixi-marrow': patch
---

Skeletons of Spine 4.3 play as the official runtime 4.3.14 plays them. Version 4.3.14 changed the official slider and the official clipping, and pixi-marrow follows both.

- A slider counts the slots of the deform and sequence timelines of its animation as slots it writes. Before, the pose of such a slot could come from the update before. A looped slider on an animation without length no longer divides by 0.
- A clipping polygon that goes around more than once is not convex. The clipping now cuts it as the official runtime does.
