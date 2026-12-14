---
'pixi-marrow': patch
---

A bone handle of a hidden skeleton gives the pose of the tracks. A skeleton that nothing draws plays without a pose, and `hero.bone(name).worldX` gave the pose from before it was hidden. The handle now lets the pose engine catch up before it reads or writes the pose. The new `PoseEngine.catchUp` does the same for code that reads the arrays of `engine.state`.
