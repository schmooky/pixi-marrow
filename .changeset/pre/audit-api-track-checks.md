---
'pixi-marrow': minor
---

`play`, `queue`, `stop`, `update` and the `Track` check their arguments before they change anything. A call that throws leaves the tracks as they were.

- `play` and `queue` check the fields of the option `entry` before anything plays. Before, a wrong field threw after the animation had started, and the caller had no `Track`.
- `stop` checks its options as `play` does, and throws a `MarrowError` with the code `invalid-option`. That is for options that are no object and for a key that is no option. It is also for a `track` that is no whole number from 0 and a `mix` that is no finite number from 0. Before, `stop(1)` stopped every track, `stop({ mix: Infinity })` left `finished` pending, and skeletons of Spine 4.2 and 4.3 did not agree.
- `Track.configure`, the setters of a `Track` and the option `entry` throw for a number that is NaN or infinite.
- `update(seconds)` throws for seconds below 0 and for a value that is no number. Before, `update(-0.5)` made the object leave out later updates. The ticker of `autoUpdate` passes 0 for a time below 0, so it never throws.
- A value below 0 throws for `mix`, `speed`, `Track.speed`, `timeScale`, `defaultMix` and `setMix`. The official runtime does not play time backward: use `reverse`. A `delay` below 0 stays valid, and its TSDoc says what it does.
- `Track.stop()` does nothing once another animation took the place of its animation. Its TSDoc says that it stops the whole track, with what is queued there.
- Options that are no object, such as `null` or a list, throw a `MarrowError` in place of a `TypeError`.
