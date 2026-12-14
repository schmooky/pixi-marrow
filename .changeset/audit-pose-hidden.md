---
'pixi-marrow': patch
---

A skeleton that rested while hidden shows the right pose after `stop`, `clearTrack` or any other command. After `advance`, a pose engine catches up before a command reads or writes the pose. It applies every timeline of the animation but the event timelines. A track that is cleared while `deform` is false leaves the deform that the official runtime leaves.
