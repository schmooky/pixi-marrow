---
'pixi-marrow': minor
---

The public types are tighter, and the parts of the API that can change in a minor version say so.

- `TrackFields` gives each field of the official `TrackEntry` its type. A flag is a boolean, `mixBlend` is one of `setup`, `first`, `replace` and `add`, and every other field is a number. Before, `configure({ loop: 'yes' })` compiled.
- The option `bake` takes the animation names of the names type: `new MarrowSpine<HeroNames>(asset, { bake: ['runn'] })` does not compile. `MarrowSpineOptions` and `BakeMode` have a type parameter for that, with a default.
- The option `skeleton` of a load no longer takes any object. A promise that nobody awaited, a `Response`, a `File` or a list does not compile. Parsed JSON still does, also with the type `object`.
- `MarrowEvent` has `audioPath`: the path of the audio file of the event, or null.
- The tag `@experimental` marks what is outside the semantic versioning promise: `MarrowSpine.engine`, `MarrowAsset.createEngine`, `ResolvedPerf.given`, `TrackFields`, and the classes `SpineLinks` and `SpinePhysics`.
