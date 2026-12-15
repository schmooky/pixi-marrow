---
'pixi-marrow': patch
---

Four cases in which a pose engine left out work that the official runtime does now equal it. In 4.1 and 4.2, the first is a path constraint whose slot bone is posed after it. The second is a constraint on a bone that no skin lists, and the third is a path that a caller took from another slot. In 4.3, it is a physics constraint whose mix a slider writes.

With `deform` set to false, the deform of a path stays, so path constraints pose their bones as before.
