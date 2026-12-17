---
'pixi-marrow': minor
---

`AnimationInfo` has `events`: the name and the time of each event key of the animation. A game can read when an event fires before the animation plays, as the official `EventTimeline` gives it.

`generateNames` of `pixi-marrow/optimize` takes a `NamesSource`: only the fields that it reads. An object that a build script writes by hand needs no `events` in its animations. `describeSkeleton` throws a `MarrowError` with the code `invalid-data` for an event key that points past the events of the model.
