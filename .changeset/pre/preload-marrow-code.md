---
"pixi-marrow": minor
---

Add `preloadMarrowCode`, which loads code that loads on demand before a display object needs it. A loading screen calls it with the parts the game needs: `canvas`, `mesh`, `attach`, `idle` and `bake`. Without it, the first skeletons on the Canvas renderer drew nothing until the code of the canvas mode arrived, one request later.

When a chunk does not load, the promise rejects with a `MarrowError` with the code `not-loaded`. A loading screen can show that error and try again. A skeleton on the Canvas renderer can wait in the pause between two tries of its own. It now draws as soon as any load brings the code, also when it is at rest.
