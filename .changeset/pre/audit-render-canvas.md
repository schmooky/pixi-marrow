---
'pixi-marrow': patch
---

On the Canvas renderer, a skeleton that was posed once did not appear when the code of the canvas mode arrived later. It now draws when the code arrives. So does a skeleton that no renderer can batch, when the code of the mesh mode arrives. A chunk of the canvas mode that did not load was imported again in every update, and the console said nothing. The console now warns once, and the import is tried again after a pause that grows from 1 to 64 seconds.
