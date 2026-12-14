---
'pixi-marrow': patch
---

The pose engines refuse input that the official runtime cannot run, with a `MarrowError` of the code `invalid-option` and before they change anything. They refuse a number that is not finite and a track index above 1023. They refuse an update too long for the physics to end, and a track entry that does not play or wait in the engine. A physics constraint with a step below one millionth of a second throws when the engine is made: an update did not end before. A chain of some thousand bones no longer ends with a RangeError, and a skin that the 4.3 engine refuses leaves the skin it had.
