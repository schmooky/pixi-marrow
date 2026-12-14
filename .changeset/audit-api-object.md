---
'pixi-marrow': minor
---

The display object holds against wrong use.

- `removeChildren()` keeps the children the object draws its skeleton with. Their labels start with `marrow-`. Before, the skeleton was gone for good, and an object with the idle cache threw on each frame.
- The private members of `MarrowSpine`, `Bone`, `Slot`, `Track` and `MarrowAsset` are real private members of JavaScript. A subclass in a game can name its own members `idle`, `draw`, `watch`, `pose` or `rest`. The declarations no longer list them.
- After `destroy()`, the setters of `timeScale`, `defaultMix`, `physics` and `renderMode` throw a `MarrowError` with the code `destroyed`, and so do `resetPhysics`, `physicsTranslate` and `physicsRotate`. Before, they did nothing.
- `destroy({ children: true })` destroys the containers of `attach` too.
- `attach` and `follow` throw for the display object itself and for a parent of it. Before, the call filled the stack.
- `attach` and `follow` throw for a container that another display object holds. Before, the two objects took the container from each other.
- An attached container that the game gives another parent, or takes out, is let go of, as `detach` does. Before, the object took it back at the next change of the slots.
- The options `ticker`, `label` and `perf` are checked: `ticker: {}`, `label: 5` and `perf: 5` throw a `MarrowError` before anything is made.
- A skin that is named twice in `skins` counts once.
