---
'pixi-marrow': patch
---

A skeleton at a scale of 0 no longer throws from `update()` with `idleCache: 'auto'`. Before, a skeleton that rested at scale 0 threw `A placement of scale 0 has no inverse.` on each frame. That stopped the Pixi ticker, and the skeleton stayed hidden after the scale returned.

- A skeleton at a scale of 0, or at a scale whose inverse is no finite number, gets no idle image. It draws again in the frame the scale returns.
- The idle cache computes the place of an image before it changes the view. So a step that throws leaves the skeleton visible.
- A skeleton whose view the game took out with `removeChild` gets no idle image, and `update()` throws nothing for it.
