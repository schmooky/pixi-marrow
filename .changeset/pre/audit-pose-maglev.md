---
'pixi-marrow': patch
---

An update allocates nothing after warm-up, also in a function that V8 keeps in its Maglev tier. Such a function allocated a number on the heap for each read of a typed array, through `Number(array[i])`. A legacy skeleton with physics on bones that inherit in part allocated about 5 bytes per update. One that the game moved before each update allocated about 3 bytes. The source reads elements with a unary plus now, and the source check refuses `Number(array[i])`. The heap test has both cases.

The same reads in `bone().worldX`, `worldY`, the local values of a bone and `slot().alpha` use the unary plus too.
