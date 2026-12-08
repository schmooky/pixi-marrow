---
'pixi-marrow': minor
---

Skeletons draw on the Canvas renderer of Pixi, in a mode of their own. Before, a Canvas renderer drew no skeleton and the console warned once.

- The renderer decides. A view that a Canvas renderer is about to draw changes to the canvas mode, and `stats.renderMode` is then `'canvas'`. The option `renderMode` keeps its values and does not apply there. The code of the mode loads on demand, so a game on WebGL or WebGPU never loads it.
- A region is one image. A mesh that no bone bends is one image. A mesh that bends is one image for each triangle, each 0.5 pixels larger so that no seam shows.
- Alpha, the blend modes additive, multiply and screen, clipping attachments and containers of `attach` draw there. A tint and a dark color (tint black) draw from tinted copies of the regions. A page with premultiplied alpha gets one copy with straight alpha.
- Skeletons share no draw call there. The cuts of overdraw, the idle cache, `skinning: 'gpu'` and instancing are off, and the perf report says why.
- The new rule MARROW027 names a skeleton that draws more than 256 images in a frame on the Canvas renderer.
- The warning `this renderer draws no skeleton` is gone. A new warning says once that an atlas page of another origin without CORS shows no dark color on the Canvas renderer.
- `pnpm check:render` ends with a pixel check of the Canvas renderer against WebGL, and `pnpm bench:canvas` measures both.

The type of `stats.renderMode` has the new value `'canvas'`. Code that switches over its values needs a branch for it.
