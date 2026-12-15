# pixi-marrow design

A Spine runtime for PixiJS v8 with its own pose core and its own render path. It plays 4.1, 4.2 and 4.3 skeletons.

This document holds the design: what the code does and why. Each statement is true of the code, or it stands as open work in the exit checklist of section 16.4. Section 18.2 lists the decisions that changed, where the change explains the code of today.

For names, the truth is `packages/pixi-marrow/api.md`. For numbers, it is `scripts/facts.json`, `scripts/size-limit.mjs` and `ci/memory-baseline.json`. A number of a bench in this document names its run. It is true for that run and that machine only. The benchmarks page of the site has the numbers of today.

## 0. Facts this design rests on

| Fact | Where it shows |
|---|---|
| Three official `spine-core` versions, one for each of 4.1, 4.2 and 4.3, run side by side in one process | The parity suite imports all three in one process. So one test run compares our core with the official core of the version of each file. |
| The 4.3 core cannot read 4.2 files | 4.2.22 exports of spineboy and celestial-circus throw in `spine-core` 4.3.13 and 4.3.14 for both `.json` and `.skel`. |
| 4.2 to 4.3 is a restructure | Poses split from objects, constraints unified, sliders added. Most files differ in hundreds of lines. So 4.3 has a pose engine of its own (section 5.3). |
| The official core finds the current keyframe by a linear scan from the first key on every call | `Timeline.search` in 4.3.13 and 4.3.14. |
| 4.1 to 4.2 JSON is additive | Key diff of the two parsers: 4.2 adds physics keys, `inherit`, `referenceScale`. 4.2 removes nothing. |
| 4.2 to 4.3 JSON is not | 4.3 drops `offsets`, `order`, `relative`, `uniform`. It adds a unified `constraints` list, sliders and generalized transform constraint properties. |
| The official binary readers ignore the offset of a typed array view | They read from the start of the buffer of the view, in all three versions. A small file read in Node, which is a view into a pool, fails to load there. Our readers read the view. |
| The official deform timeline packs Bezier curves with its own arithmetic | `DeformTimeline.setBezier` differs from `CurveTimeline.setBezier` in all three versions. Using the generic one changes floats in 168 of 246 deform curves of the 4.1 and 4.2 fixtures. |
| The official 4.1 JSON reader has a bug in transform constraint timelines | It never carries the shearY mix from key to key. Every key stores the first key's value. The importer reproduces it for 4.1 files. |
| The official 4.3 JSON and binary readers disagree on a slider with a bone | For `diamond-pro` the JSON reader leaves `max` at 0 and the binary reader stores 2. Each importer follows its own official reader. |
| The official 4.3 loader overwrites the size of a linked mesh with its parent's | `setSourceMesh`. In 4.1 and 4.2 a linked mesh keeps its own size. |
| The official atlas reader misreads a file that starts with an empty line and has header fields | The first loop treats `''` as "no line". The importer does not copy this. The misread does not affect real exports. |
| Pixi's batcher starts a new batch when the blend mode changes | `Batcher.mjs`: `breakRequired = blendMode !== adjustedBlendMode`. |
| The official Pixi runtime maps each slot blend mode to a Pixi blend mode | `SpinePipe.js` in 4.3.13 and 4.3.14. An additive slot between normal slots costs two extra batches. |
| The official Pixi runtime repacks every vertex attribute each animated frame | `updateRenderable` calls `updateElement` for every visible slot. |
| The official Pixi runtime runs a full pose and vertex pass every tick, even with nothing playing | `_updateAndApplyState` sets `_stateChanged` unconditionally, in 4.3.13 and 4.3.14. |
| It computes vertices for alpha 0 slots, and each visibility flip rebuilds the instructions | `transformAttachments` in 4.3.13 and 4.3.14. |

## 1. Goals and non-goals

Goals, in priority order:

1. Correct playback of 4.1, 4.2 and 4.3 skeletons in one runtime, mixed in one scene.
2. Three render wins from the first usable release: less overdraw, fewer batch breaks, one premultiplied pipeline with additive in the same batch.
3. A pose core built for speed and low memory. Its state is in typed arrays, with no per-frame allocation and shared data stored once. It skips only work that would repeat (section 2).
4. Optimizations that are on by default when they are exact. Each other one is an option with a name of its own (section 8.3).
5. A small API that a person or an AI agent can use correctly from one page of docs.
6. Every performance claim names its measurement and its machine. The bench is `pnpm bench:ab` of this repository. Numbers for phones wait for spine-benchmark.

Non-goals:

- `skinning: 'gpu'` and instancing on WebGL1. Their shaders read data textures with `texelFetch` and integer math, which GLSL 1.00 does not have. On WebGL1 these views draw nothing, and `console.warn` says so once.
- Spine 3.8 and 4.0.
- Editing or authoring skeletons.
- A runtime dependency on `spine-core`.

The Canvas renderer of Pixi draws a skeleton in a third mode, see 7.7.

WebGL1 draws the batched mode, the mesh mode with `skinning: 'cpu'` and clip masks. Pixi uses WebGL1 where a browser has no WebGL2: old machines, old phones and some blocked drivers. Every program is GLSL 3.00. A shader of these three also has a program of GLSL 1.00, made from the same sources, see `src/render/glsl100.ts`:

- Pixi completes a source without `#version 300 es`. Its defines turn `in`, `out`, `texture` and `finalColor` into the names of GLSL 1.00. The library removes the version and the `flat` qualifier.
- Without `flat`, the page of a triangle is interpolated between three equal values. The fragment stage compares it with the middle between two pages, so the error never selects another page. The batch shader of Pixi 7 did the same.
- The shader puts an accessor on `glProgram`. In a render of a WebGL1 renderer it returns the program of GLSL 1.00. In all other renders it returns the program of GLSL 3.00. So WebGL2 compiles the same source as before, and its picture keeps every bit.
- `pnpm check:render --renderer=webgl1` compares the picture on WebGL1 with the official runtime on WebGL1. The restore check also runs on WebGL1. With `--skinning=gpu` WebGL1 leaves the run, because those views draw nothing there by design.
- The answers of `context-watch.ts`, lost and WebGL1, are for the render that is under way. A render of another renderer can start inside a render, from a callback. So `prerender` keeps the answers it found on a stack, and `postrender` gives them back. The outer render goes on with its own answers.
- A view with `skinning: 'gpu'` on WebGL1 is blind for that renderer: its ranges, its clip masks and its instanced draws draw nothing. It uploads nothing, and its stats say 0 draw calls. What waits to upload stays noted, so a later renderer of WebGL2 gets all of it.
- WebGL1 has 32-bit indices only with `OES_element_index_uint`. A renderer of WebGL1 without it warns once at the first skeleton. A batch or a mesh of more than 65535 vertices then draws nothing.

Caveats of the WebGL1 path, which are known and accepted:

- The program a shader hands Pixi depends on one answer of the module, not on the renderer that reads it. It is right inside every render. Outside a render it is the answer from before the last render. So code that reads `shader.glProgram` there, as a devtool can, sees the program of WebGL2. A render that throws never calls `postrender`, so its answers stay until the next render starts.
- `skinning: 'gpu'` does not fall back to the CPU by itself. The view is made for the GPU before a renderer is known. A game that wants WebGL1 sets `skinning: 'cpu'` when `renderer.context.webGLVersion` is 1.
- Without `OES_element_index_uint` the library warns and does not split a batch. Pixi itself relies on that extension for its batches of more than 65535 indices.
- The accessor gives the shaders of the library an own property where a Pixi shader has a data property. The places in Pixi that read `glProgram` then see two shapes of object. A subclass of `Shader` has a shape of its own too, so it would not remove that. The cost is not measured.
- The pixel check of WebGL1 runs in headless Chrome through ANGLE, on a developer machine and in the workflow `render.yml`. It does not run on the old GPUs that use WebGL1 in the field, where `mediump` is a 16-bit float.
- A new shader that uses GLSL 3.00 alone, as `texelFetch` or integer math, must not call `serveWebGL1`. `tests/render/webgl-check.test.ts` scans the programs of WebGL1 for words of GLSL 3.00.

## 2. The pose core is ours

The runtime has two halves. The pose half converts time into bone transforms, slot colors, attachments and draw order. The render half converts a pose into pixels.

Decision: this project writes both halves. Nothing from Esoteric ships in the package.

What the project still uses the official cores for, as dev dependencies only:

- Reference for pose: the parity suite compares every bone and slot after every update with the official core of the file's own version. It compares every event too.
- Reference for pixels: the pixel check compares frames with `spine-pixi-v8` for 4.2 and 4.3.
- Baseline for the benchmark A/B.

What an own core makes possible that a wrapped core does not:

| Item | Official core | Own core | Exact |
|---|---|---|---|
| Keyframe lookup | Linear scan from the first key on every call | The same scan for a timeline of up to 32 keys, and a search by halves above that (`src/pose/shared/search.ts`). Both find the same key. There is no cursor: a trial build was inside the noise. | Yes |
| Data layout | One object per bone, slot, pose | Typed arrays. The renderer reads them directly, with no copy step. | Yes, to the bit (section 15) |
| Allocation | The core mostly reuses its arrays. The Pixi layer allocates in places, for example a new clipper per bounds call. | None in an update that reports no event, after warm-up. `tests/pose/heap.test.ts` measures it on playing engines. An update with events allocates the list and one object for each event. | Yes |
| Constant timelines | Evaluated every frame | The engines skip an apply that would repeat the one before. That is an entry past its end, or a clip whose timelines all hold one value. The engines still apply a constant timeline inside a clip that moves. | Yes |
| Bones that did not change | Every bone transformed every frame | The engines pose a bone again only when its own pose, its parent or the placement of the skeleton changed. The engines never skip a bone for the reason that nobody looks at it. The pose state is public and equals the official one in every number. | Yes |
| Timelines nobody needs | All applied | All applied while the pose changes, for the same reason. | |
| Path constraints | Curve lengths recomputed every frame | The engines skip a constraint and the bones it writes while nothing it reads changed. A measurement showed that a cache inside a path that moves is not worth it: its inputs stay only when the whole group rests. | Yes |
| Many copies of one rig | One pose each | One pose each. The runtime does not share poses. Sharing needs a clone of an engine with its track state, events sent to several objects and a fork on every command. The gain shows in a bench of identical instances and is small for a few dozen symbols. | |
| Baking | None | An animation sampled at a fixed rate from the same core: at build time in Node, or in a game in idle time (section 8.3) | The frames are exact. Playback shows the nearest frame. |

Price:

- The core is the largest piece of work in the project. The official one is 9,000 to 12,000 lines per version.
- Every Spine release needs a port.
- The project must prove correctness, not assume it. Section 15 says how.
- Data that the runtime does not support fails with a typed error that names it. It never plays wrong silently.

## 3. What changes versus the official Pixi runtime

| Area | Official `spine-pixi-v8` | pixi-marrow |
|---|---|---|
| Versions | One version per package, 4.2 or 4.3 | 4.1, 4.2, 4.3 together |
| Additive slots | New batch at every change of blend mode | Same batch as normal slots |
| Atlas pages | Batch by texture, up to the batcher limit | The same in batched mode. In mesh mode up to 8 pages in one draw per skeleton. |
| Vertex data | All attributes repacked each frame | UVs, indices and weights uploaded once. Positions only when needed. |
| Attachment or draw-order key | Full instruction rebuild | Index rewrite in place, in both modes. No instruction rebuild. |
| Rigid region attachments | Positions computed on CPU and uploaded | On the CPU by default, and only when their bone moved. With `skinning: 'gpu'` in the mesh mode, the vertex shader places them from bone matrices. |
| Hidden slots (alpha 0) | Not in the batch, but the official runtime still computes their vertices, and each change of visibility rebuilds the instructions | Skipped by an index rewrite. No vertex work, no rebuild. |
| Overdraw | Quads as authored | With outlines of the atlas regions: invisible regions and covered slots skipped, and tight outlines as an option. Outlines are off unless the load asks (section 7.4). |
| Clipping | CPU triangle clipping always, so vertex counts change every frame and Pixi rebuilds the instructions | Batched mode: CPU clipping into a room of constant size, no rebuild. Mesh mode: stencil mask. |
| Idle skeleton | Full pose and vertex pass every tick | Sleeps: no pose work, no upload. In the batched mode a parent that moves or fades still costs a write of every vertex, unless it is a render group (section 7.3). |
| Pose work | Every timeline and every bone, every frame | Only what would not repeat the frame before (section 2) |
| Setup | Extensions register on import | Nothing at import. The first skeleton registers what draws it. `registerMarrowAssets()` adds the loaders of Pixi `Assets`. |
| Errors | Throws from deep inside the parser | Typed errors with cause, fix and valid names |
| Names | Plain strings | Plain strings, or generated literal types |

## 4. Architecture

Two pose engines pose a `PoseState` (section 5.3). A `SkeletonView` draws it in the batched mode, the mesh mode or the canvas mode (sections 5.4 and 7.2).

```
file bytes
   |  sniff version
   v
reader (json42, binary42, json43 or binary43, loaded on demand)
   |
   v
SkeletonModel  (immutable, typed arrays, shared by all instances)
   |
   v
pose engine (legacy for 4.1 and 4.2, v43 for 4.3): tracks, mixing, events, constraints
   |
   v
PoseState  (typed arrays per instance, with a version and stamps)
   |
   v
SkeletonView  (batched, mesh or canvas mode)
   |
   v
Pixi renderer (WebGL2, WebGPU, WebGL1 or Canvas)
```

Layers and the rule between them. A layer imports only from layers above it in this list.

| Layer | Folder | Knows about |
|---|---|---|
| base | `src/base` | Errors, name checks, the Spine versions. No Pixi. |
| model | `src/model` | `SkeletonModel` and its tables |
| formats | `src/formats` | Version sniffing and four readers: JSON and binary, each for 4.1 with 4.2 and for 4.3. Loaded on demand. |
| pose | `src/pose` | Timelines, players, constraint solvers, skinning kernels |
| geometry | `src/geometry` | Vertex positions and UVs, region outlines, opaque rectangles, the triangulator, the clip kernel |
| render | `src/render` | The view: the batched, the mesh and the canvas mode, shaders, clipping, overdraw cuts. It imports Pixi. |
| api | `src/api` | `MarrowSpine`, handles, options. It imports Pixi too. |
| features | `src/bake`, `src/debug`, `src/diagnose`, `src/perf`, `src/optimize` | Optional entry points |

`base`, `model`, `formats`, `pose` and `geometry` never import Pixi. They form `pixi-marrow/core`, which runs in Node. `pnpm check:source` checks the rule, and CI runs it.

## 5. Classes

### 5.1 Public (root import)

The table names the main symbols. `packages/pixi-marrow/api.md` is the full list.

| Symbol | Kind | Responsibility |
|---|---|---|
| `MarrowSpine` | class, extends Pixi `Container` through `SpineLinks` and `SpinePhysics` | The display object. Play, queue, skins, bones, slots, events, perf. Its view is a child container. |
| `MarrowAsset` | class | The model, the atlas, one texture per page, the outlines and the factory of the pose engines. Shared by all instances. |
| `Track` | interface | One playing or queued animation. Loop, speed, alpha, and `finished`, a promise that resolves with the reason the animation ended. |
| `Bone` | class | Read and write local transform, read world transform, convert points. |
| `Slot` | class | Attachment, tint, alpha and dark tint of one slot. A slot has no visibility of its own in Spine: no attachment or an alpha of 0 hides it. |
| `MarrowError` | class | `code`, one of nine, a message with cause and fix, `fix`, `validNames` and `closest` when a name was wrong, and an optional `docs` address. |
| `MarrowSpineOptions`, `MarrowLoadOptions`, `PlayOptions`, `PerfOptions`, `PerfEntry`, `PerfMemory`, `ViewStats`, `SkeletonInfo`, `MarrowNames` | types | Options and results. Literal unions, no numeric enums. |
| `registerMarrowAssets` | function | Optional: adds parsers to Pixi `Assets` for aliases, manifests, bundles and the output of AssetPack. `MarrowSpine.from` then takes the aliases and returns at once. |

Most exports of the root are types.

### 5.2 Model and formats

The model is plain data described by interfaces, not classes. The importers are functions.

| Piece | Responsibility |
|---|---|
| `SkeletonModel` | Header plus the parts below. Immutable after import. A faithful import: a 4.1 file keeps its 4.1 fields. |
| `BoneTable` | Names, parent index, setup transform (7 floats per bone), inherit mode, length. One typed array per property. Parents come before children. |
| `SlotTable` | Names, bone index, setup color and dark color, setup attachment, blend mode, visibility. One typed array per property. |
| `SkinData` | Attachments sorted by slot and name, each with its data. Bones and constraints the skin activates. |
| `AttachmentData` | Region, mesh, bounding box, path, point or clipping. Vertices and weights in the official encoding. A linked mesh holds a reference to its parent and no geometry. |
| `AttachmentRef` | Skin, slot and name. Attachments have no global index. |
| `ConstraintData` | One list for all constraints, each tagged with its type. Fields that exist for some versions only are optional. |
| `AnimationData`, `TimelineData` | Timelines in the order the official runtime applies them. `frames` and `curves` equal the official arrays bit for bit. |
| `AtlasModel` | Pages, plus regions as 11 integers each. The model stores no texture coordinates. |
| `sniffSkeleton` | Reads format and version from JSON or the binary header. |
| `importSkeleton` | Picks the reader for the format and version and loads it on demand. |
| `importJson42`, `importJson43` | JSON to model. 4.1 and 4.2 share one reader because 4.2 only adds keys. |
| `importBinary42`, `importBinary43` | Binary to model. 4.1 and 4.2 share helpers. Their byte layouts differ in most records. |
| `importAtlas` | Atlas text to `AtlasModel`. |
| `describeSkeleton` | Names, counts and features of a model as plain JSON. |
| `TimelineWriter`, `BinaryInput` | Shared by the readers. A test checks each bit for bit against the official class it mirrors. |

Limits of the model: the indices of bones and slots are 16-bit with a sign. Import fails with a typed error for a file with more than 32,767 bones or slots, or a mesh with more than 65,536 vertices.

### 5.3 Pose

The pieces of the pose layer:

| Piece | Responsibility |
|---|---|
| `PoseState` | Per instance, in typed arrays. For bones: local pose (7 numbers per bone), inherit mode, bone activity and world transforms (6 numbers per bone). Also slot colors and dark colors, sequence index, deform and draw order. The numbers are 64-bit. |
| `PoseEngine` | The interface of a pose engine. It mirrors the official `AnimationState` and `Skeleton` calls: tracks, queue, mixing, skins, setup pose, update, events. |
| `createPoseEngine` | Picks the engine for the model's version and loads it on demand. |
| `src/pose/legacy` | The engine for 4.1 and 4.2. Their differences are branches on the version. |
| `src/pose/v43` | The engine for 4.3. The official 4.3 runtime mixes animations with other arguments in every timeline, so it cannot share the 4.1 and 4.2 player. |
| `createAttachmentLookup`, `meshSource` | Find attachments by skin, slot and name, and the mesh that owns the geometry of a linked mesh. |

The engines solve every constraint: IK, transform, path, physics and sliders. Each engine ports the solvers and the update order of its own official runtime, so there is no shared kernel with version modes. The 4.3 engine includes the generalized transform constraints, because 4.3 has no other kind.

Physics has state: the simulation of each constraint and the time of the skeleton. `engine.physics` is the official `Physics` argument: `update`, `pose`, `reset` or `none`. `physicsTranslate` and `physicsRotate` are the official calls of those names.

`PoseState.yDown` is the official static `Skeleton.yDown`, which the official Pixi runtime sets to true. It decides which way gravity pulls when a physics constraint rotates or scales a bone. That is separate from the scale of -1 that flips the pose. The display object sets both.

A slider of 4.3 applies an animation to the applied pose, not to the animated one. So a bone, a slot, a constraint or the draw order that a slider touches has two poses in the 4.3 engine. `PoseState` holds what the renderer draws: the applied values of slots and of the draw order, and the world transform of the applied bone pose. `local` stays the animated bone pose. A skeleton without sliders has one pose and pays nothing.

The official runtime is the specification, with its quirks. The engines keep three of them:

- A slider writes the animated pose of the extra slots that a deform timeline reaches through a linked mesh.
- A physics reset key inside a slider never fires.
- In 4.1 and 4.2 a constraint never runs when its order number is the count of constraints or more. It also never runs when an earlier constraint has the same number.

Three rules of the update path:

- The engines apply timelines through a `switch` on a small operation number, not through one closure per timeline.
- No function on the update path takes or returns a fractional number. Time, alpha and sampled values go through one shared `Float64Array`, and kernels get indices. V8 puts a double on the heap when it crosses a call that is not inlined.
- A bone with a rotation of 0 skips its trigonometry. The cosine of 0 is 1 and the sine of 0 is 0, so the result is the same to the bit.

Measured once on an Apple M4 in Node 24, on the longest animation of each rig. The update took 27 to 99 percent of the time of the official core for the same work.

An update that fires no event allocates nothing once V8 optimizes the path. `tests/pose/heap.test.ts` measures the heap of playing engines of both kinds. The official cores allocate 17 to 8,359 bytes per update on the same rigs. The same trigonometry calls limit the rigs nearest to the official time. A physics step is mostly `cos`, `sin`, `atan2` and `pow`, and both runtimes call them with the same arguments.

One step goes beyond the official code and stays exact. The official 4.2 runtime computes the applied transform of a bone after every physics constraint. The 4.2 engine does that only when a later bone update or constraint reads it. A test runs every physics fixture both ways and compares the world transforms to the bit.

The engines skip what would repeat. What they tell a renderer is in the pose state:

- `version` rises in every update and command that changed something a renderer reads. `boneStamps`, `slotStamps` and `drawOrderStamp` hold the version at which each last changed. A stamp may move although the values stayed. A value never changes without its stamp. The parity suite checks that after every call of every script.
- An update that would repeat the one before runs no timeline: every entry is past its end or holds one value, and nothing mixes. Times, events and the skeleton time continue as in the official runtime. Such an update takes 27 to 70 nanoseconds, 0.3 to 7 percent of an update that plays.
- The engine poses a bone again only when its inputs changed. A constraint and the bones it writes form a group that runs whole when something it reads changed. When most bones move, the engine stops these tests for a while and poses everything.
- Slot stamps are tight: a timeline that writes the value that is there does not stamp. On the fixtures 4 to 8 percent of the slots get a stamp per update.
- Code that writes an array of the state itself raises the version or calls `touchPose`. The plain fields `x`, `y`, `scaleX`, `scaleY`, `yDown` and the wind and gravity directions need no call.

What it costs and what it does not reach:

- An animation that moves every bone pays for the stamps. When the stamps came, that was 1 to 7 percent of the engine time on some rigs. It was 11 percent on the one rig with a slider. For animations that move little, the time fell by up to 74 percent (raptor-pro `gun-grab`, spineboy-pro `shoot`, tank-pro `shoot`).
- Physics in mode `update` does not rest. The official arithmetic almost never reaches a fixed point: the world becomes still, but the offsets and velocities keep changing in their last bits. An engine that parked it would differ. The engine skips a physics group only when one more step gives the same bits, which happens for physics that was never disturbed. The stamps stay tight there, so the view rests while the engine works.
- The engines hold 5.7 percent more bytes per instance for the stamps and the notes of what changed.

Each engine in `src/pose/legacy` and `src/pose/v43` ports the player, the timelines and the solvers of its official runtime as functions. There is no pose program and no set of needed bones (section 18.2).

### 5.4 Geometry and render

| Piece | Responsibility |
|---|---|
| `SkeletonView` | Turns a `PoseState` into a picture, in one of three modes. It holds the buffers of one instance. |
| `buildTemplate` and the layouts | The static part of a skeleton for a set of skins: which vertices each attachment has, with their UVs, pages, bones and weights. The instances of an asset share it (section 8.6). |
| `DrawRanges` | The draw ranges in draw order. A change of attachment, draw order or visibility rewrites them in place. |
| `MarrowPipe`, `MarrowBatcher`, `MarrowDarkBatcher`, `BatchElement` | The batched mode: a Pixi render pipe and batchers of our own, with the premultiplied shader (section 7.2). |
| `RangeMesh`, `InstancePipe` | The mesh mode: Pixi meshes with our shader, and instanced draws with `skinning: 'gpu'`. |
| `CanvasPipe`, `CanvasPaint` | The canvas mode (section 7.7). |
| `ClipMask`, `TriangleClipper` | Clipping: a stencil mask in the mesh mode, and a port of the official clipper on the CPU in the batched mode (section 7.5). |
| `AtlasOutlines`, `buildAtlasOutlines`, `readAtlasOutlines` | The tight outline and the opaque rectangle of each atlas region, from the pixels of the pages or from a file (section 7.4). |
| `CoverTest` | Answers whether a later slot covers a slot fully. |

### 5.5 Control and features

| Piece | Responsibility |
|---|---|
| `bakeAnimation`, `bakeAnimations`, `BakedClip` | Sample an animation at a fixed rate into typed arrays: the world transforms of the bones that move and the slot values that change. Played back, a frame replaces the timelines and the constraints, and the engine still runs the tracks and fires the events. |
| `createProbe` of `pixi-marrow/perf` | Timers and counters for the pose, geometry and event work of every update. |
| `diagnose`, `watch` and `installDevtools` of `pixi-marrow/diagnose` | Read every skeleton of a scene tree as plain data, and name each cause of cost with a rule id. |

No class decides when an instance sleeps: the stamps of the pose state do (section 5.3). No optimizer picks a strategy: the game sets each option by name, and the report says what the runtime decided (sections 8.3 and 8.5).

## 6. Life of a frame

The page One frame of the docs site shows the same steps with a diagram.

Load, once per asset:

1. Sniff the version. Load the reader of that format and version on demand.
2. Read the skeleton into a `SkeletonModel` and the atlas into an `AtlasModel`.
3. Load the page images through Pixi `Assets`, and set up each texture from its atlas page.
4. Load the pose engine of the version on demand, and the code of the mesh mode when the instances need it.
5. Keep the asset by its URLs and options. A second load of the same things returns the same asset.

Each update, per instance:

1. The pacing decides whether the update is due (`updateRate` and `offscreen`, section 8.3). An update that is not due adds its seconds to the next one.
2. The engine advances the tracks. It applies the timelines, solves the constraints and poses the bones, each only where the result would not repeat (section 5.3). The stamps of the pose state record what changed.
3. The containers that follow a bone or sit on a slot move (section 7.6).
4. The view does what the stamps ask for. It places the vertices of the bones that moved, and it colors the slots that changed. For a change of attachment, draw order or visibility it rewrites the draw ranges. Pixi builds no instruction again (section 7.3).
5. The events of the update fire.

Then Pixi renders. The batched mode adds the vertices of the skeleton to a shared batch. The mesh mode draws one call per range. The canvas mode draws images.

A baked animation replaces the timelines and the constraints of step 2 with one frame of its clip.

## 7. Render path

### 7.1 One premultiplied pipeline

- Every texture on the GPU holds premultiplied colors. The runtime premultiplies straight atlases on upload. It uses premultiplied atlases as they are.
- One blend state for normal and additive: source `ONE`, destination `ONE_MINUS_SRC_ALPHA`.
- The shader multiplies color by alpha. For an additive slot it then writes alpha 0, which makes the same blend state add.
- So an additive slot adds no alpha to the target. On a transparent target the alpha differs from the official runtime, and the colors match. The migration page of the site says what a team sees.
- Multiply and screen need a different blend state. They start a new draw range. The perf report counts them.
- Test: the same rig exported straight and premultiplied must render the same pixels within tolerance.

### 7.2 Two render modes

These are the two modes of a GPU renderer. The Canvas renderer has a third mode, see 7.7.

| Mode | For | Draw calls | Placement of vertices |
|---|---|---|---|
| batched | Skeletons of up to 1024 batch vertices | Shared with the other pixi-marrow skeletons of the render group | On the CPU, into the buffer of the batch |
| mesh | Larger skeletons | One per draw range of every instance | In skeleton space on the CPU and moved by the vertex shader, or from the bones in the vertex shader with `skinning: 'gpu'` |

`renderMode: 'auto'` is the default. It picks the batched mode when the skeleton needs at most 1024 vertices in a batch. The renderer must also be able to sample the pages of a run. `mesh` and `batched` force one side. The property can change at run time. `await spine.perf.report()` names the mode and the reason: `small`, `large`, `limit`, `option` or `canvas`.

How the batched mode works:

- Two batchers of our own, one with dark tint, feed Pixi's batch pipe. They carry the premultiplied pipeline of 7.1: normal and additive slots share a batch, multiply and screen break it. A skeleton without dark colors joins an open batch with dark tint.
- A skeleton is one element of a batch. The batcher gives it a stretch of the vertex buffers and a stretch of the index buffer. The stretches keep their size while the skeleton plays: every slot has room for its largest attachment, and unused indices are degenerate triangles.
- Slots that multiply or screen split a skeleton into runs. So do slots on a page outside the 16 pages of the slots before them. Each run is a batch of its own.
- So a change of draw order, visibility, attachment or color rewrites data in place. Pixi does not build the instructions of the render group again for it. Pixi builds them again when the runs of a skeleton change, when its vertex ranges need more room, and when Pixi itself asks. Pixi's own batcher packs indices only when it builds a batch, which is why the batcher is ours. The official runtime rebuilds on most frames.
- An instance holds no Pixi mesh, geometry, buffer or shader. It holds one view container and one element.
- The import registers nothing. The pipe installs itself into a renderer at the first render of a skeleton, and the batchers register at the same time.

Why 1024: on WebGL2 on the bench machine, a batch saves about 2.7 microseconds per instance. It costs about 5 nanoseconds per vertex, so the two cross near 570 vertices. On WebGPU the batched frame takes 0.64 to 0.76 of the mesh frame from 44 to 819 vertices. A draw call costs more on a phone than on this desktop, so the limit sits above the WebGL2 crossover. The rig raptor-pro has 667 vertices. It pays 3 percent of frame time for the limit on WebGL2 and gains 27 percent on WebGPU.

Limits, stated:

- A Pixi object between two skeletons in draw order breaks our batch. It does not break the batch of the official runtime, which uses Pixi's default batcher.
- The two modes are not equal to the bit. One places vertices in 64-bit on the CPU, and the other in 32-bit on the GPU. Each passes the pixel check against the official runtime. Against each other they differ by 5 levels at most, on 0.006 percent of pixels by more than 1.
- On WebGPU Pixi gives every mesh draw a slot of one uniform buffer per frame, with room for 2047, and throws past that. A mesh of the mesh mode binds a small uniform buffer of its own once fewer than 256 slots remain. Its uniform group is static, so Pixi uploads it only after new values arrive, which happens when its transform, tint or rounding change. So 1200 instances of a rig with a clip, four draws each, draw in the mesh mode. The batched mode never used the slots.
- The 256 slots kept for the rest of the scene are a limit. A scene whose other draws need more than 256 slots in one frame, for example many Graphics or sprites in filters, still makes Pixi throw. Where the runtime cannot read the room of the batch, every mesh of ours binds its own buffer, see below.
- A skeleton can grow its room, which rebuilds the instructions once. A clipped animation settles within its first turn.

The batched mode relies on these parts inside Pixi, checked against the source of 8.23.0:

- The `Batcher` base class and the fields of a batch element.
- `renderPipes.batch` and the protocol of a render pipe.
- `Container.onRender` and `ViewContainer`.
- The bind layout of the batch adaptors and `renderer.limits.maxBatchableTextures`.

The official runtime builds on the same parts.

The mesh mode on WebGPU reads private fields of Pixi, checked against the source of 8.23.0, see `render/mesh-uniforms.ts`:

| Field | What it gives | Where it is missing |
|---|---|---|
| `renderPipes.mesh._adaptor` | The adaptor that draws a mesh, which ours wraps | No wrap: past about 2000 meshes in a frame Pixi throws |
| `renderPipes.uniformBatch._batchBuffer.byteIndex` and `.data` | The room left in the batch of uniforms this frame | Every mesh of ours binds a buffer of its own, which uploads where it moves |
| `renderPipes.uniformBatch._batchBuffer._minUniformOffsetAlignment` | The bytes of one slot | 128, the value of 8.23 |

The runtime reports a missing field once with `console.warn`, and the warning names the version of pixi.js. The idle cache clears the instruction set of its render group after each capture: `renderGroup.instructionSet` with its `instructions` and `renderables`, and `renderGroup.childrenRenderablesToUpdate`. These are public fields that Pixi marks as internal.

GPU skinning. With `skinning: 'gpu'` the vertex shader of the mesh mode places the vertices from the bone matrices.

A layout holds an influence texture of 16 bytes per influence for all of its instances. It covers weighted meshes with any number of bones a vertex. Its vertex buffer `aSkin`, 8 bytes a vertex, is one GPU buffer for all views of the layout. The shared bytes of the report count both once. An instance holds a bone texture of 24 bytes a bone and a palette of 8 bytes a slot.

A moving skeleton uploads the bones whose stamp moved, and a color key writes the palette of its slot. The CPU still places a mesh with a deform and a region with a sequence, in the same draw call. Code that reads positions, such as the bounds, the debug overlays and the search for covered slots, makes the CPU place them on demand. A display object chooses its skinning once, at its creation. The code is in the chunk of the mesh mode.

Without instancing, `skinning: 'gpu'` uploads one bone texture and one palette per instance in each frame. One run on the bench machine had 200 instances of raptor-pro. There it cut the upload bytes by 61 to 64 percent, and it made the frame 16 percent longer on WebGL2. The repo holds no baseline of that run. Instancing, below, keeps those textures per layout and uploads each once a frame. `auto` stays `cpu` until the A/B on phones.

Instancing, on top of GPU skinning. With `skinning: 'gpu'` and `instancing: 'auto'` or `'on'`, the skeletons of the mesh mode that follow each other in Pixi's render order draw as one instanced draw. No preset sets `auto` or `on`.

`auto` leaves a layout alone whose union, below, has more than twice the vertices a pose shows with its skin. A pose shows the setup attachments, and the largest attachment of a slot that is empty in the setup pose. `on` draws it instanced anyway.

Of the 130 fixtures, `auto` leaves only speedy-ess alone, at 108 against 44, in 4.1, 4.2 and 4.3. The rule counts the largest attachment of a slot that is empty in the setup pose, because animations fill such slots. The perf report names both counts.

A render pipe of our own takes the bodies of these skeletons. It ends Pixi's batch before each one, so anything Pixi draws in between ends the run, as in the batched mode. The pipe installs itself into a renderer when that renderer first draws an instanced body.

At the draw the pipe walks the run in order. Members that share a layout, a draw order, a pool, pages, the dark tint and a blend mode are one draw. A member that differs starts the next one. So a change of draw order splits a run and builds no instructions.

- A layout keeps a pool of data textures that its instanced views share. A view takes a slot. A float texture holds its bones, then a texel x, y, u, v per vertex the CPU may place. A byte texture holds three texels per slot of the skeleton. They are the light color, the dark color, and the entry the slot shows with its page. `SkinPose` writes into the slot as it writes into the textures of a view that draws alone.
- A frame uploads each texture once. The upload is the stretch from the first texel written to the last. A pool grows by doubling, up to 2048 rows of 2048 texels, and the next pool starts after that. Once no view holds a slot, the runtime frees the pools of the layout and their shaders after the task that runs now. So a burst leaves no large textures. A destroyed pool releases its arrays, and a destroyed layout releases its template.
- The stats of a view that draws instanced count no uploads: its pool uploads at the draw, once for all its views. The pool counts that, and the row `uploads` of the report gives the count.
- Each fetch from a data texture computes its row and column from `textureSize` and a division. Nobody measured what that costs on a phone GPU.
- The index buffer of a draw order holds every entry of every slot in that order, the union of what any instance can show. The vertex shader drops a vertex whose slot shows another entry or none. That happens for a hidden slot, a slot at alpha 0, or a slot that a later slot covers. All vertices of such a triangle land on one point outside the clip volume.
- On the bench rigs the union has 1.00 to 2.45 times the visible vertices. Averaged over their animations, it is 193 of 193 for sack-pro, 679 of 646 for raptor-pro and 108 of 44 for speedy-ess. `auto` now draws speedy-ess alone.
- Per instance the draw has attributes with `instance: true`. They hold the transform of the view in its render group, its tint times its alpha and the place of its slot. The vertex shader runs the statements of the shader of a view that draws alone. It builds the matrix from three columns, as for a uniform.
- The pixel check allows no difference between the instanced draw and a view that draws alone, and found none. The only measurement was on the bench machine, an Apple M4 in headless Chrome. Another GPU or driver may round the two shaders apart.
- The CPU places a mesh with a deform and a region with a sequence, and copies them into the texels of the slot. A slot has texels for every entry that can need them. Those are a region with a sequence, and a mesh on a slot that a deform timeline keys. A deform the layout did not expect makes the view draw alone.
- A view draws alone while a clip cuts one of its visible slots, or while an attached container draws between its slots. It always draws alone when a slot of the layout multiplies or screens, or when the atlas has more than 8 pages. One instanced draw per range would draw the second range of the first instance after the first range of the second one. That changes the picture where they overlap. Of the bench rigs, tank-pro has a multiply slot and the clip of coin-pro cuts in every frame, so neither draws instanced.
- A view with a filter or a mask of its own draws instanced in a run of one. Pixi puts an instruction before and after it. The idle cache takes its image through the same pipe. The pixel check found both equal to the view drawn alone, on the bench machine.
- Pixi draws a run with `renderer.encoder.draw` and `instanceCount`, on WebGL2 and WebGPU, checked in the source of 8.23.0. A draw has its own buffer of instance data: WebGPU writes every buffer before the draws of a frame run. The geometries of a run release their shared buffers before they are destroyed.
- A pool can grow inside a render, when a view computes its layout again right before its draw. Draws earlier in that render bound its old textures, so the runtime destroys them once the render is over. To destroy them at once fails a frame on WebGPU.
- The pipe keeps the runs of an instruction set for the next build, and holds the set weakly. It frees the runs of a set that no longer exists when the next instruction set appears. A new build releases the views its old runs held.
- A layout that always draws alone gets no instanced draw at all. Its skin data keeps the reason.
- The reels of the site are a grid of different symbols. There a frame takes 21 to 26 draw calls with GPU skinning and 3 in the batched mode. Neighbors are other skeletons, so every one starts a draw.
- Three known issues stay. A view computes its layout again inside the build, against the target that the build sees and not one that a filter draws to. That matters for `tightMesh: 'on'` alone. A pool can upload more than once in a frame where an idle capture or a cover search writes a slot. The report row keeps the run of the last draw for a hidden view and for a view that shows an image.

Measured once with `pnpm bench:ab --instances=200 --skinning=gpu --instancing=compare --mesh=all` on the bench machine, on pixi.js 8.23.0. The repo holds no baseline of that run, so the numbers say what to expect and not more.

With 200 instances that play, the instanced frame took 0.34 to 0.75 of the frame of the same skeletons drawn alone on WebGL2. On WebGPU it took 0.48 to 0.87. Draw calls fell from 200 to 1. Against the batched default the instanced frame was 0.74 to 1.14. At rest an instanced run uploads nothing.

The numbers are from one desktop. They say nothing about phones, and `skinning` stays `cpu` by default until there are numbers for phones.

Both modes rely on two more parts for a lost context, see 8.7. The `prerender` runner of a renderer. `Container.isRenderable`, which Pixi's mesh pipe asks right before it draws a mesh.

### 7.3 Stable plan

The template holds a vertex range for every attachment that can appear in the active skins. Showing, hiding or reordering slots changes which ranges the index buffer points at. Vertex data does not move. A skin change extends or rebuilds the template.

Limit: a skin set with thousands of alternative attachments makes a large template. The template covers active skins only.

A view follows the stamps of the pose state (section 5.3):

- The version is the one the view saw: `update` returns at once. No vertex, no color, no pack, no upload, and the view does not tell Pixi that anything changed. That costs 13 nanoseconds per instance.
- The view places a slot again when it or one of its bones has a newer stamp. A weighted mesh keeps the list of its bones for that test. The view writes colors for newer slots only. It makes the visible list again for a newer draw order, another attachment or an alpha that reached or left zero.
- Uploads follow: only buffers that changed. In a batch that is each stretch of the slots that moved, on WebGL2 and on WebGPU. The mesh mode uploads one stretch per buffer, from the first change to the last. Pixi's own batcher uploads the whole buffer of a batch when one element changed.
- A move of the display object alone places no vertex again in skeleton space.
- In the batched mode the batch holds positions in the space of the render group. So a display object above the skeleton that moves makes the view place every vertex again, also for a pose at rest. A tint or an alpha above it that changes makes the view write its static data again. `stats.transformReplaces` and `stats.tintRewrites` count those frames. A parent with `isRenderGroup: true` moves and fades in the shader, and costs neither.

For 200 instances at rest the update takes 0.02 ms on the bench machine.

A draw range counts on zeros behind its last index, and those must reach the GPU. So each range knows how far the GPU copy can hold something other than zero.

### 7.4 Overdraw

1. Hidden slots: the runtime never draws a slot with alpha 0, no attachment or an inactive bone. Always on.
2. Invisible regions: the runtime does not draw a region attachment whose atlas region shows no pixel. Exact. On when the asset has outlines.
3. Covered slots: the runtime skips a slot fully inside the opaque rectangle of a later slot. Exact. On when the asset has outlines.
4. Tight meshes: a region quad becomes a convex polygon of at most 8 vertices around its visible pixels. Fewer shaded pixels, more vertices. Not exact to the bit, so it is an option: `tightMesh: 'on'`.

Outlines and opaque rectangles come from the atlas pixels, as `AtlasOutlines`. They have three sources:

- a sidecar file written by `pixi-marrow outlines`
- an object
- a scan of the page textures in idle time after the load

An asset has no outlines unless the load asks, through `MarrowAsset.load`, `MarrowAsset.fromData` and Pixi `Assets` alike. A display object that sets `tightMesh` or `occlusion` by name on an asset without outlines warns once per asset, because they do nothing then.

The scan draws a page into a canvas and reads 4 bytes for each pixel back. For a page of 2048 by 2048 that takes 32 MB for a moment, and a phone with little memory can fail there. The scan reads a premultiplied page through a WebGL context, because a 2D canvas loses color under alpha 0, and that color adds light. A page that the scan cannot read keeps its quads.

The work is kept per page image. Assets that draw from one image share one scan of it. The scans read one page at a time through one WebGL context, and free it when no page waits. The regions of a page are outlined in slices of 4 ms.

Measured once, on the 34 example rigs that the pixel check had then:

| Cut | Triangle area drawn | Picture against no cuts |
|---|---|---|
| Invisible regions and covered slots | 100.0 percent. Covered slots appear in one rig. | Equal, every pixel of 384 frames |
| Tight meshes | 90.5 percent, per rig 80.6 to 96.8 | At most 0.08 percent of pixels off by more than 1 of 255 levels |

Why tight meshes are not exact: a GPU interpolates texture coordinates per triangle, from corners that it moves to its subpixel grid. Other triangles give other last bits. The same quad split along its other diagonal already changes up to 12.5 percent of its pixels by one level. A pixel on the outer edge of a region can also fall to the other side of that edge. One or two pixels per frame do, by up to 53 levels measured. The pixel check bounds both effects for `tightMesh: 'on'`.

The example rigs are mostly meshes, which no outline touches, and their artists left little hidden art. Rigs made of large regions gain more: the regions of the dragon alone lose 78 percent of their area. The default stays exact until the benchmark shows on devices what the polygons buy.

When a cut is off:

- A page keeps its quads when its texture differs from the atlas page in pixel size or has mipmaps or anisotropic filtering. It also keeps them when its texture repeats where the page does not. A premultiplied image for a page that the atlas calls straight keeps them too. The one pixel margin of an outline holds for bilinear filtering at full size only.
- Sequences and meshes keep their geometry.
- An occluder is a region attachment with normal blending and alpha 255, outside every clip, among the 4 largest opaque rectangles.
- The runtime draws covered slots again in the frame in which any alpha from the object up to the stage is not 1. It checks that again at draw time, after all user callbacks finish.
- A view drawn with pixel rounding or to a multisampled target uses no cuts.

Cost: while the search for covered slots finds nothing, it runs less often, from every 4th to every 64th frame. It then costs under 3 percent of the view update. Building outlines takes 7 to 28 ms per megapixel of page. In Chrome a one-page atlas has its outlines 17 to 33 ms after the load.

### 7.5 Clipping

The mesh mode clips with a stencil mask. The slots a clip cuts draw inside a Pixi container whose mask is a mesh of the clip polygon. Each update the runtime places and shapes the polygon as the official `SkeletonClipping` of the file's version does it. A port of the official ear clipping triangulates it.

| | |
|---|---|
| Cost per clip that cuts a visible slot | Two mask draws, one small upload per update, and one draw range per blend or page stretch inside |
| Cost without a clip | None: the same meshes, buffers and draw calls |
| Picture | Clipped frames match the official runtime within 1 of 255 levels |
| Not exact | A clip polygon that crosses itself. The official clipper and a stencil mask disagree about such a shape. |
| Known limit | An inverse clip of 4.3 does not obey a stencil mask of a parent: the clipped slots draw outside that mask too. The cause is in the `StencilMaskPipe` of PixiJS. The batched mode and the canvas mode are not affected. |

In the batched mode the CPU cuts a clip, because a mask breaks every batch. The kernel in `src/geometry/clip-triangles.ts` is a port of the official `SkeletonClipping` of each version. Its output equals the official one to the bit, on every clipped fixture and on 9,000 random cases per version. It is 2.3 to 5 times as fast as the official clipper per triangle.

- A verdict per slot comes first: nothing remains, the slot is whole, or it needs a cut. A whole slot draws with its shared vertices. Only a cut slot runs the clipper. On spineboy-pro 214 of 216 slots inside a clip need no cut.
- Cut vertices go into a room behind the rooms of the slots. The room is a high-water mark per model, so vertex counts that change every frame rebuild nothing once the room settles.
- The runtime triangulates the clip polygon of a region without weights or deform once per attachment, not once per pose.
- The kernel loads on demand, with an asset that has a clipping attachment.
- The picture: clipped frames in batched mode equal the official runtime in every pixel. The stencil path is within 1 level.

The runtime ports every rule that differs between versions:

- 4.3 can use a convex polygon whole.
- 4.3 can replace a concave polygon by its hull.
- 4.3 can keep the outside (`inverse`).
- In 4.3 an end slot that shows a clip ends the active clip and starts the new one. In 4.2 the first clip then runs to the end of the draw order.

### 7.6 Objects attached to slots

For games that put their own Pixi objects into a rig.

- `hero.bone(name)` is the handle of a bone. `x`, `y`, `rotation`, `scaleX` and `scaleY` are the pose next to the parent bone, as the Spine editor shows it, and are writable. `worldX`, `worldY`, `worldRotation` and `worldMatrix()` say where the bone is in the space of the display object after the last update. A write takes effect with the next update and stays until an animation that keys the bone writes it again, as in the official runtime.
- `hero.follow(bone, container)`: the container gets the transform of the bone after every update, in the space of the display object, so it belongs inside it. It stays where it is in the display list. It costs no draw call.
- `hero.attach(slot, container)`: the container becomes a part of the skeleton. It draws at the place of the slot in the draw order, after the attachment of that slot. It moves with the bone of the slot and its alpha is that of the slot. `followAttachment` hides it while the slot is empty, `followColor` tints it.
- `attach` mirrors `addSlotObject` of the official runtime. A slot holds one container. A clip does not clip it.
- `attach` and `follow` throw for the display object itself and for a parent of it. They also throw for a container that follows a bone or is attached already, on this object or on another one. A container that the game gives another parent, or takes out, is let go of. `destroy({ children: true })` destroys the attached containers too.
- Cost of `attach`: each attached slot costs one more draw call of the skeleton, plus the draw calls of the container. That holds in both render modes, because a foreign object ends a batch. A draw order key that moves slots across an attached slot rewrites indices and rebuilds nothing.
- A skeleton at rest with containers still rests: a container moves only when the stamp of its bone is newer.
- The code that draws attached containers is a chunk that loads with the first `attach` of a web page. The container does not show for a frame or two until then.

### 7.7 The canvas mode

The Canvas renderer of Pixi has a 2D context and no GPU program. It draws images under an affine transform, clip paths and four blend modes that matter here. A skeleton draws there in a third mode, `canvas`. `DrawMode` is `mesh`, `batched` or `canvas`. The option `renderMode` keeps its three values, because no game asks for the canvas mode: the renderer decides.

Why a third mode and not another backend below the two modes:

- The batched mode writes into the buffer of a batch, and the mesh mode into buffers of meshes. A 2D context takes neither. The canvas mode reads the vertex ranges of the template, which the pose core fills in both other modes too.
- The view already changes its mode at run time, and what draws in a mode already loads on demand. The canvas mode uses both. Its code is one chunk, and a game on WebGL or WebGPU never loads it.

How a view gets there. The display object of each mode has `onRender`, which Pixi calls with the renderer before it collects the object. For a Canvas renderer it calls `DrawGate.useCanvas(true)`. The view then asks for the chunk, hides the body of the batched mode and draws nothing until the chunk is there. For a GPU renderer it calls `useCanvas(false)`, and the view goes back to the mode of its option. `ModeReason` has the value `canvas`, which comes before every other reason.

When the chunk does not load, the console warns once. The import is tried again after a pause that doubles from 1 to 64 seconds. A view waits for the arrival of the code and not for its own import. So a load by `preloadMarrowCode` during a pause draws every view that waits, also a view at rest.

`preloadMarrowCode` loads the chunk ahead, on the loading screen of a game. It also loads the other chunks that a display object asks for while the game runs. It rejects with `not-loaded` when a chunk does not load, and it does not warn. A loading screen can show that error and try again. A game on WebGL or WebGPU does not name the canvas mode, so it still never loads it.

How it draws, in `src/render/canvas-draw.ts`:

- A region is one `drawImage`. Three of its corners give the affine transform from the pixels of the page to the canvas. A region that the atlas holds rotated needs nothing more, because its texture coordinates are rotated.
- A mesh is tested first: do all its vertices lie within 0.1 pixels of the transform of its first triangle? Then no bone bends it, and one image draws it, clipped to the union of its triangles.
- A mesh that bends draws one image for each triangle, clipped to the triangle. A 2D context smooths the edge of a clip path, so two triangles that touch would show a seam. Each triangle is therefore drawn 0.5 pixels larger: its corners move away from its center. So two triangles overlap by about one pixel, and an opaque mesh shows no seam.
- A known limit follows from the overlap. A mesh that bends and is not opaque shows the edges of its triangles as lines. That is the case with an alpha below 1 of the slot or of the texture, and with an additive, multiply or screen blend.
- The alpha of a slot is `globalAlpha`. Additive is `lighter`, multiply and screen have their own names. An additive slot under a display object with a blend mode takes the mode of the display object, as the batch does.
- A clipping attachment is a clip path between `save` and `restore`. An inverse clip of 4.3 adds a large rectangle and uses the even-odd rule.
- A container that is attached between two slots splits the draw. The body draws up to the container, and a tail behind each container draws the next run.

Color. A 2D context has no color to multiply an image by. A tinted slot draws from a copy of its region, made with `getImageData` and kept in `src/render/canvas-tint.ts`. The copy holds the light color and the dark color at once. A channel `c` becomes `c * light + (1 - c) * dark`, which is the two color tint of the shaders.

A color is rounded to 65 steps for each channel, so a fade makes at most 65 copies of a region. The cache keeps at most 4,096 copies, and all copies hold at most 8 million pixels. The copy that waits longest for a draw goes first. The cache is emptied when a Canvas renderer is destroyed.

To read pixels back is the slow part of a copy. So the pixels of a tinted region are read once and kept, up to 2 million pixels. A new copy is then one pass over the kept pixels with a table of 256 values for each channel. The animation of the coin changes its colors in every frame. With the kept pixels the bench held 66 instances of it, and 25 without them.

A page of another origin without CORS gives no pixels. The 2D context then multiplies it, which has no dark color, and the console warns once.

Premultiplied pages. A 2D context takes straight alpha. A premultiplied page gets one copy with every color divided by its alpha, in `src/render/canvas-pages.ts`. The bytes come from a WebGL context of the page reader, because a 2D canvas rounds low alpha away. Without WebGL the copy is the one Pixi makes.

The arithmetic is in the headless core. `straightenPixels` and `tintPixels` of `src/geometry/straight-alpha.ts` change the pixels, and `src/geometry/canvas-map.ts` has the transforms. Both have unit tests.

What is off. Both cuts of overdraw are off for a view that a Canvas renderer drew, for good: a smoothed edge is not exact. The idle cache makes no image, instancing and `skinning: 'gpu'` do not apply, and skeletons share nothing.

The pixel check. `scripts/render/canvas-check.mjs` draws 20 cases with `preference: 'canvas'` and with `preference: 'webgl'` and compares the frames. The reference is pixi-marrow on WebGL, which the render check holds to the official runtime. The check proves that it can fail: a rig that stands 3 pixels off must be rejected.

The two pictures are never equal, so the check has two bounds. At most 2 percent of the pixels of a rig may differ by more than 48 of 255 in a channel. The mean difference of a channel, over blocks of 4 by 4 pixels, may be at most 2.5 levels. With the GPU, the largest values of a run were 0.30 percent and 1.09 levels. With Chrome in software they were 0.16 percent and 1.54 levels.

The cost. `pnpm bench:canvas` finds the most instances of a rig that hold 60 frames per second on a canvas of 1280 by 720 pixels. The run of 2026-12-08 is from an Apple M4 in headless Chrome 158, on PixiJS 8.23.0. It measures this one machine, not phones.

| Rig | Canvas: instances, triangles, images | Canvas without a GPU | WebGL: instances, triangles |
|---|---|---|---|
| dragon-ess, 31 regions | 480, 29,760, 14,880 | 168 instances, 5,208 images | 4,096 and more, 253,952 |
| coin-pro, 5 regions | 66, 660, 330 | 60 instances, 300 images | 4,096 and more, 61,440 |
| goblins-pro, small meshes | 66, 14,916, 11,814 | 21 instances, 3,612 images | 3,584, 809,984 |
| owl-pro, meshes with deforms | 52, 13,780, 10,660 | 20 instances, 4,640 images | 3,712, 983,680 |
| spineboy-pro, regions and meshes | 44, 15,092, 11,308 | 15 instances, 3,855 images | 2,368, 812,224 |
| celestial-circus-pro, large meshes | 16, 11,712, 11,040 | 5 instances, 3,440 images | 256, 187,392 |
| raptor-pro, large weighted meshes | 15, 11,640, 11,325 | 5 instances, 3,775 images | 1,120, 869,120 |

A frame of the canvas mode holds 11,000 to 15,000 images on that machine, and 3,400 to 5,200 without a GPU. The JavaScript of the render fills the frame: 12 to 15 ms of `renderer.render`. On WebGL the mesh rigs draw 16 to 75 times the triangles. The run stops at 4,096 instances, which the two rigs of regions reach on WebGL.

The coin is the worst case of the tint. Its animation changes the colors of its slots in every frame, and its regions are about 300 by 300 pixels. So each instance needs new copies in most frames, and 330 images fill the frame. With one tint on every instance, spineboy held 42 instances, and 46 with a tint that changes in every frame. Its regions are small, and the 65 steps of a channel bound its copies.

Rule MARROW027 names a skeleton that draws more than 256 images in a frame on the Canvas renderer.

## 8. Optimizations

### 8.1 Always on (exact, no option)

Render:

- Premultiplied pipeline with additive in the same batch
- Atlas pages in one draw
- UVs and weights uploaded once, and again only when a sequence shows another region
- No rebuild of Pixi's instructions for a change of draw order, visibility, attachment or color (7.3)
- Hidden slots skipped
- Dark tint only for skeletons that use it

Pose:

- The engines skip an apply that would repeat the one before
- The engines pose a bone again only when its own pose, its parent or the placement of the skeleton changed
- The engines skip a constraint and the bones it writes while nothing it reads changed
- Sleep when idle: a view whose pose version did not change places, colors and uploads nothing. The exception is a parent that moves or fades above a batched skeleton, see 7.3.
- No allocation in an update that reports no event, after warm-up
- One model shared by all instances

The pose state is public and must equal the official one in every number.

A check holds each item. Pose parity is exact, with the stamp check after every call. `tests/pose/heap.test.ts` measures that a playing update without events allocates nothing. The pixel check compares both render modes with the official runtime.

### 8.2 Automatic with override

`auto` is the default. The override forces one side.

| Option | Values | `auto` decides by | Exact |
|---|---|---|---|
| `renderMode` | `auto`, `mesh`, `batched` | Batch vertices of the skeleton: up to 1024 picks the batched mode | Within the pixel check. The modes differ in rare pixels, see 7.2. |
| `tightMesh` | `auto`, `on`, `off` | `auto` drops regions without a visible pixel. `on` is opt-in, see 8.3. | Yes for `auto` |
| `occlusion` | `auto`, `off` | Opaque rectangles present, the 4 largest occluders, world area of at least 1024 | Yes |
| `skinning` | `auto`, `cpu`, `gpu` | `auto` is `cpu` until there are numbers for phones. `gpu` works in the mesh mode, see 7.2. | Within the pixel check |
| `instancing` | `auto`, `on`, `off` | A view of the mesh mode with `skinning: 'gpu'` draws instanced with its neighbours of the same layout, see 7.2. `auto` leaves a layout alone whose union has more than twice the vertices of the setup pose, `on` does not. `off` in every preset, set by name. | The pixel check found no difference from the same view drawn alone, on the bench machine |
### 8.3 Opt-in (changes timing, memory or look)

Each is an option of its own and a setting of `perf`.

| Option | Values | Trade |
|---|---|---|
| `tightMesh: 'on'` | | Regions drawn as polygons around their visible pixels. Less fill, more vertices. Some pixels move by 1 of 255 levels, a few edge pixels by more (section 7.4). |
| `bake` | `off`, `auto`, list of animations | No pose cost. Loses long mixes and runtime bone control on baked clips. `auto` bakes only eligible animations, in idle time: no physics, no handle writes, no layered tracks. |
| `idleCache` | `off`, `auto` | Idle skeleton drawn as one quad. Uses texture memory. |
| `offscreen` | `update`, `throttle`, `pause` | Less work off screen. Under `throttle` events fire late. Under `pause` the time, the events and `finished` go on, and nothing is drawn. An animation that plays alone on track 0 is not posed then. |
| `updateRate` | `display` or a number of Hz | Fewer pose updates. Motion steps at low rates. |
| `lod` | `off`, `auto` | Drops physics and deform below 96 pixels on the screen. Visible on close inspection. |

`bake`. An update of one entry alone on track 0 at alpha 1 writes a baked frame, with no timeline and no constraint. The bake samples at 60 frames per second. The engine still runs the tracks and fires every event. At a sample time the pose equals the played one rounded to 32 bits.

Between samples the runtime shows the nearest frame. A tick of 60 Hz lands on a sample plus or minus its jitter. So the frame before would repeat a frame and skip the next in most updates.

A skin with a physics constraint or a slider bakes nothing. The local pose of a bone lags while frames play. A baked attachment change resets the deform and the sequence index as the engines do.

A clip holds 62 percent of the bones of the fixtures and costs 23 KB to 0.9 MB per animation, shared per asset and skin. The runtime frees the clips of a combined skin with the skin.

`pixi-marrow/bake` bakes at build time, and `addBakedClips` hands the clips to an asset. A clip holds 100,000 frames at most, and `bakeAnimation` throws for a rate that gives more. `addBakedClips` checks a clip before it plays, and refuses it in these cases:

- Its counts of bones and slots are not those of the model, or its hash is that of another export.
- Its rate, its number of frames and its duration do not fit each other or the arrays, or two of its arrays share bytes.
- Its duration differs from that of the animation by more than 0.0001 seconds.
- Its draw order holds a slot twice.

A JSON export can lack the editor hash, so the duration catches most stale clips of an edited animation. A big-endian host refuses the bytes of a file. Not handled: a handle write to a keyed value, then `clearTrack` before the next update, loses the write.

`auto` starts the bake of an animation the first time it can play baked. The skeleton plays live until the clip is there. An entry with another one queued after it never plays baked.

The bake runs in idle time on an engine of its own, one frame of the animation or more per slice. A slice comes from `requestIdleCallback` with a wait of at most 1 second, else from a timer. When there is no idle deadline, a slice works 4 ms. The clip equals the one that an immediate bake makes.

Two bakes keep no answer: the bake of a combined skin that the runtime freed meanwhile, and a bake that clips handed over made useless.

Clips from `addBakedClips` stay for the life of the asset. Clips that a game bakes while it plays hold at most 4 MB per skeleton. The clip that played longest ago goes first, and a clip in use never goes. A clip is in use while a live display object plays it. It also counts as in use while it is among the last 600 uses of the clips of its model. `setBakeBudget` of `pixi-marrow/bake` sets the limit.

The clips of a combined skin stay until the runtime frees the skin. The clips grow with the duration of the animations and the skins that play them.

`idleCache: 'auto'` waits 30 updates in which the pose version, the layout and the render mode did not change, then two renders at the same place. At most 4 images are drawn between two renders, over all display objects. It then draws the skeleton once into a render texture on the pixel grid of its target. A quad with that texture shows it in place of the view.

The quad is an element of the batches of the batched mode, so it shares a batch with the skeletons around it. A sprite of Pixi would draw in Pixi's own batch and split ours.

The runtime draws the image on the pixel grid, so each pixel samples the color the live skeleton put there. For its place and for moves by whole pixels it is close to the live picture, and not equal to it. It blends the layers of a pixel at 8 bits once. A pixel center on the edge of a triangle can also fall to the other side. The pixel check allows 8 pixels a frame over 1 level and 2 over 8. It found at most 5 and 1 over 392 frames per Pixi version and renderer, on the bench machine.

These draw the skeleton live again in the same frame:

- any other move
- a scale change
- an ancestor alpha or blend mode
- an attached container
- another renderer or a restored context
- a page texture that updates or takes another source
- a render after updates in which time passed and nothing was drawn

These keep it live:

- a visible multiply or screen slot
- an image over 2048 pixels
- a multisampled target
- a filter or a mask on the display object or above it. A filter draws at a resolution of its own, 1 unless it says otherwise.
- a tint above a skeleton with a dark color, because the shaders tint the light color alone
- a Canvas renderer
- a scale of 0, and a view that the game took out of the display object

All images together hold at most `IDLE_BUDGET`, 64 MB or four images of the largest size. A skeleton whose image would pass it draws live and asks again after the wait. The render group that a capture draws through releases the instructions and the batch elements of that capture. An image costs 4 bytes per pixel of its box on the target. A dropped image releases its color pixels.

Not handled, found in review: Pixi frees the stencil buffer of a dropped image of a clipped rig only when something uses the texture again. A capture runs a render, so a game that calls `update` from inside a render can disturb that render. The image is some pixels larger than the skeleton, which a layout that centers by `width` sees.

With 200 resting instances on the bench machine a frame takes 0.50 to 0.67 of the live time, and 0.93 for the small rig speedy-ess. No preset sets it.

On a Galaxy A05 with a Mali-G52, the scene was 120 Bzzz symbols at rest, one playing its win every 12 frames. A frame took 11.9 ms live and 13.5 ms with the cache. Draw calls rose from 1 to 8, because every image is a texture of its own and splits the batch. The update stayed at 2.3 ms, because a skeleton at rest already costs almost nothing.

`offscreen` counts a skeleton as off the screen in these cases:

- Its bounds lie outside the screen of the renderer.
- No render reached it for more than 2 updates and 0.1 seconds.
- It or a parent above it has `visible` or `renderable` false, or an alpha of 0.

An empty box counts as on the screen, so a skeleton that shows nothing for a while shows again. Pixi still calls `onRender` for a hidden skeleton, and its bounds are empty or ignore the parents. An empty child of the display object hears the renders, so `onRender` stays the game's.

`throttle` updates a skeleton off the screen 4 times a second with the time that passed. `pause` keeps the time moving: the tracks, the events and `Track.finished` go on, and nothing is drawn. An animation that plays alone on track 0 is not posed then, and a mix or a second track still poses the bones. `updateRate` gathers the time of the updates it skips. `play`, `queue` and `stop` pose the gathered time first, so the events of what the tracks held fire.

`lod: 'auto'` runs the engine with physics `none` and its deform timelines off below 96 pixels across. Every mesh then shows its setup vertices, and a baked frame writes no deform. Both return at 120 pixels. Physics returns with a reset, so that nothing jumps.

The switch is `PoseEngine.deform`. When off, it stores every deform and shows none. When on, the deforms return, and the next update applies the deform timelines again, even for a pose at rest. A slot that showed another attachment meanwhile loses its deform, as in the official runtime.

The deform timelines of an entry that mixes out still run while the switch is off, on the deforms it stores. They mix from the setup shape, so a deform that mixes out while small returns as the official runtime leaves it. A physics mode `none` or a deform switch that the game set stays as the game set it.

Two things differ from a skeleton that kept its deform:

- An additive track of 4.1 or 4.2 that accumulates a deform frame by frame misses the frames while the deform was off.
- A rig whose path constraint follows a deformed path poses live while the deform is off, because its baked bones followed the deform.

In one run in Node, the engine update of 200 instances took 0.64 to 0.95 of the time with the deform off. With `skinning: 'gpu'` the vertex shader places a mesh without a deform, so a small skeleton uploads no positions for its meshes either.

### 8.4 One knob

`perf: 'exact' | 'balanced' | 'fast'`, or a `PerfOptions` object that starts from a preset. An option given by name wins, then a setting of the `perf` object, then its preset, then `exact`. A preset or a value that does not exist throws a `MarrowError` with the closest name. `perfSettings` on the display object holds the result, and the first two rows of the report name it. A preset sets when a skeleton updates, and nothing else.

| Preset | Sets |
|---|---|
| `exact` (default) | Everything in 8.1 and 8.2. Nothing from 8.3. |
| `balanced` | `exact` plus `offscreen: 'throttle'` |
| `fast` | `exact` plus `offscreen: 'pause'`, `updateRate: 30` for batched skeletons |

### 8.5 The report

`await spine.perf.report()` returns every decision the runtime made for one instance, with its reason and the counters behind it:

```ts
[
  { feature: 'drawCalls', value: '3', reason: '3 draw ranges: a range ends where the blend state, the group of 8 pages or the clip changes' },
  { feature: 'blend', value: '2 extra ranges', reason: 'slots "glow", "fx" use screen' },
  { feature: 'tightMesh', value: 'off', reason: 'the option tightMesh is "auto": regions keep their quads' },
  { feature: 'occlusion', value: '1 covered slot', reason: 'slot "small" lies behind the opaque part of a later slot and adds no index. The layout has 2 opaque rectangles' },
  { feature: 'outlines', value: 'scanning', reason: 'the page images are being read in idle time' },
]
```

`PerfFeature` in `src/api/report-base.ts` lists the rows. `perf` and `pacing` come first and name the settings in effect and how often the skeleton updates now. `renderMode` names the mode and who places the vertices. `instancing` follows it. `motion` names a parent that moved or faded, and `links` the containers of `follow` and `attach`.

The other rows cover draw calls, blend ranges, pages, clipping, tight meshes, covered slots, outlines and dark tint. They also cover physics, baking, constraints by kind, bones, slots, vertices, uploads and the layout. `bake` counts the updates that played baked and says why the last one did or did not. `uploads` counts the uploads of the bones under `skinning: 'gpu'`. The report reads every reason from the state of the instance when the call resolves.

`instancing` says whether the instance draws instanced, in a run of how many and in how many draw calls, or why it draws alone. The run and its draws are those of the last frame Pixi drew. The row also gives the vertices the vertex shader runs per instance and the bytes of the slot.

The report and `spine.perf.memory()` are asynchronous. Most games never call their code, so it loads at the first call and not with the root import.

`createProbe(spine)` from `pixi-marrow/perf` times every update of one instance in three buckets: the pose, the geometry and the events. It also counts what the renderer did. Without a probe an update pays one check of a field.

This is the main tool for people and for agents: no guessing why something is slow.

### 8.6 Memory

Memory is a goal of the same weight as speed. These rules hold for all code.

| Rule | Effect |
|---|---|
| One model per asset | The model holds bones, slots, attachments, animations and names once, however many instances exist. |
| Static arrays per layout | The instances of a model, skin and set of cuts share the static arrays of a layout. With `skinning: 'gpu'` they also share the influence texture and the vertex buffer `aSkin` (section 7.2). An instance adds its positions and colors. |
| Per-instance state in typed arrays | No object per bone or slot. The byte size of an instance follows from its counts. |
| Narrow types | 16-bit indices and ids where counts allow, and 8-bit flags. Pose numbers are 64-bit, because parity is exact (section 15). |
| Allocate on first use | The deform pool exists only when an animation deforms. Physics state exists only with physics. The vertex colors hold a dark color only when the rig uses one. |
| No copies during import | The binary importer writes straight into the tables. Nothing keeps parsed JSON after import. |
| Templates follow the active skins | The runtime builds no geometry for skins that are not active. It frees the geometry of a skin when the game removes the skin. |
| Shared scratch buffers | Kernels use one set of scratch arrays, not one per instance. |
| Textures | The runtime keeps no CPU copy after upload. Compressed formats pass through. The last asset that uses a page releases it. |
| Baked clips | A clip stores only bones that move. |

Measured, not assumed:

- `await spine.perf.memory()` reports bytes shared per asset, bytes per instance and GPU bytes. It counts typed arrays, GPU buffers and page textures, not JavaScript objects.
- A memory baseline in `ci/` works like the size baseline. Growth of more than 10 percent in bytes per instance on the fixtures fails the build.
- The baseline counts `engine.bytes`: the pose state and what constraints add to an instance. A constrained bone costs 56 bytes more in 4.1 and 4.2 and 104 bytes more in 4.3. A skeleton without solved constraints pays nothing for them. Of the 104 bytes, 48 keep a world transform equal to the official one. That is the transform a bone shows between a skin change and the next update. Cutting it proved not exact: an active bone under an inactive parent reads the stale world transform of that parent.
- The baseline also counts physics and slider state. A physics constraint adds 144 bytes to an instance in 4.2 and 180 in 4.3. A skeleton without physics or sliders pays nothing.
- The runtime builds the lookup of attachments by skin, slot and name once per model.
- One view shader serves every view of the same pages. One mask shader serves every mask.
- The bench reads the heap on a fresh web page per reading, twice in opposite order. The two readings differ by 0.4 percent at most. `pnpm bench:ab` reports the heap per instance next to the frame time.

### 8.7 A WebGL context that is lost and restored

A browser can remove the WebGL context of a web page and then return it. Safari on iOS does that to tabs in the background. Pixi keeps its `Application` alive and makes its GPU resources again when the context is back. The runtime follows two rules.

- It does nothing for its buffers, and that is enough. After a restore Pixi gives every buffer a new GPU buffer, and a new one uploads its whole array at its first draw. The arrays in memory are complete at every moment. So the stretches that wait for an upload, the reach of an index range and the skip for an unchanged pose stay right. A skeleton at rest returns without an upload of its own.
- It draws no skeleton while the context is away. Pixi cannot compile a program that it first uses without a context. Version 8.23 of pixi.js logs the error, and it never sets the uniforms of that program again. What draws with it stays invisible after the restore.

  The runtime makes its shaders on demand, so a skeleton that first appears while the context is away brings such a program. The pipe of the batched mode runs no batch then, and the meshes of the mesh mode say that they are not renderable. The first draw with the new context compiles the programs.

Cost: a renderer asks its context once per render, not once per skeleton. `pnpm bench:ab --scene=rest` shows no difference from a build without the check.

A step of `pnpm check:render` measures the picture, see `scripts/render/restore-check.mjs`. Ten cases run in both modes, on WebGL2 and on WebGL1:

- Five cases rest or play. They are a skeleton at rest, one that plays, a clip at rest, a clip that plays, and eight instances of one asset.
- Two cases use attached containers, at rest and playing.
- Two cases have a skeleton that first draws without a context.
- One case is a skeleton at rest that the idle cache shows as an image.

Every pixel of five frames after the restore equals a run that kept its context. The case with the idle cache has the tolerance of the idle image. Without the second rule the two cases that first draw without a context fail.

Not covered: the loss of a WebGPU device, real phones, and Pixi's own display objects that first draw without a context. Those have the same trouble inside Pixi.

## 9. Public API

```ts
import { MarrowSpine } from 'pixi-marrow';

const hero = await MarrowSpine.load({ skeleton: 'hero.skel', atlas: 'hero.atlas' });
app.stage.addChild(hero);

hero.play('idle', { loop: true });
const shot = hero.play('shoot', { track: 1 });
await shot.finished;
hero.queue('run', { loop: true, mix: 0.2 });

hero.skins = ['base', 'armor'];
hero.on('event', (event, track) => console.log(event.name, track.animation));

const gun = hero.bone('gun');
gun.rotation += 10;
hero.follow('gun', muzzleFlash);

hero.physicsTranslate(dx, dy);
console.table(await hero.perf.report());
```

Rules the API follows:

- Options objects, no positional booleans. `play('run', { loop: true })`, not `setAnimation(0, 'run', true)`.
- The API keeps the Spine vocabulary: track, skin, slot, bone, event, mix. Agents and animators already know it.
- A wrong name throws `MarrowError` with the valid names and the closest match.
- The runtime ports every feature of the three versions. Data that it does not support throws `MarrowError` with the code `unsupported-feature`, for example a skeleton with more than 32,767 bones.
- The runtime checks the options of `play`, `queue` and `stop` before anything changes, the fields of `entry` included. A wrong type or an unknown key throws and the track stays as it was.
- Time does not run backward. A value below 0 throws for `mix`, `speed`, `timeScale`, `defaultMix`, `setMix` and `update`. `reverse` plays an animation backward, and a `delay` below 0 is valid.
- The common track options have plain names: `loop`, `mix`, `speed`, `alpha`, `reverse`, `additive`, `start`, `end`, `shortestRotation` and `eventThreshold`. The rest of the official `TrackEntry` is reachable by its official names through `entry` and `track.configure`.
- No required setup call. No import for side effects.
- `Track.finished` resolves with the reason: `complete`, `interrupted`, `stopped` or `destroyed`. It never rejects.
- After `destroy()` a display object throws a `MarrowError` with the code `destroyed` for a member that would change it. Those are `play`, `queue`, `stop`, `setMix`, `bone`, `slot`, the skins, `setupPose`, `follow`, `attach`, the physics members and `autoUpdate = true`. The setters of `timeScale`, `defaultMix` and `renderMode` throw it too. `update`, `destroy`, `unfollow` and `detach` do nothing. Two writes are not guarded: a write through a `Bone` or a `Slot` that the game kept, and a write of `updateProbe`. They change the last pose, and nothing draws it.
- `MarrowSpine.load` and `MarrowAsset.load` never throw from the call. The promise rejects with a `MarrowError`, also for a wrong option.
- `MarrowSpine.load` gives its hold on the asset to the display object, so `hero.destroy()` unloads the asset when no other holder is left.
- `hero.info` returns a JSON description: version, bones, slots, skins, animations with duration and flags, events, features used.

Typed names, optional:

```bash
npx pixi-marrow typegen hero.skel --out hero.names.ts
```

```ts
import type { HeroNames } from './hero.names';
const hero = await MarrowSpine.load<HeroNames>({ skeleton: 'hero.skel', atlas: 'hero.atlas' });
hero.play('idel'); // compile error
```

## 10. Version support

One model type for all versions. It is a faithful import, not a conversion. A 4.1 or 4.2 file keeps its own constraint fields, and the fields that exist for some versions only are optional. An older constraint does not run on the 4.3 solver: each engine has its own solvers.

| Feature | 4.1 | 4.2 | 4.3 |
|---|---|---|---|
| Bones, slots, skins, region and mesh attachments, deform, sequences | yes | yes | yes |
| Tracks, queue, mixing, events | yes | yes | yes |
| IK, transform and path constraints, clipping | yes | yes | yes |
| Generalized transform constraints | no | no | yes |
| Physics | no | yes | yes |
| Sliders | no | no | yes |
| Additive tracks and the remaining track options | yes | yes | yes |

There is one port of the solvers per engine, and no shared kernel with a mode per version. The official solvers differ in too many small places for one kernel. They differ in guards, in comparisons of squares against lengths and in rotation wrapping. They also differ in the inherit modes of the applied transform and in the sort of path bones. Exact parity is simpler to keep with one port per engine, where 4.1 and 4.2 differ by branches on the version.

The policy page of the site, `apps/site/src/pages/policy.mdx`, states what the package supports from 1.0.0 on. It has the ranges of pixi.js, TypeScript and Node, and the rule for a 4.3 format that moves. The version of the package and each floor come from `scripts/facts.json`, so no page states them by hand.

## 11. Package shape

One package. Few entry points. No runtime dependencies.

| Import | Holds |
|---|---|
| `pixi-marrow` | `MarrowSpine`, `MarrowAsset`, `Track`, `MarrowError`: load, play, render and the perf report |
| `pixi-marrow/core` | Model, importers, pose and geometry without Pixi. Runs in Node. Used by the tools, by spine-benchmark and by tests. |
| `pixi-marrow/bake` | `bakeAnimation` and `bakeAnimations`, the codec of clips, `addBakedClips` and `setBakeBudget` |
| `pixi-marrow/debug` | Bone, mesh, bounds and overdraw overlays. Optional peer: `pixi-silk`. |
| `pixi-marrow/perf` | `createProbe`: timers and counters of one instance, for benchmarks |
| `pixi-marrow/optimize` | Node API and the command line tool: outlines of an atlas, typed names, the rules, `diagnose` of a saved tree |
| `pixi-marrow/diagnose` | `diagnose`, `watch`, `inspect`, `serializeTree`, `diagnoseTree` and `installDevtools`: every skeleton of a scene as plain data, with a rule id for each cause of cost |
| `pixi-marrow/perf-rules.json` | The catalogue of the performance rules as data |

Peers: `pixi.js`, and `pixi-silk` as an optional peer for `pixi-marrow/debug`. Dev dependencies only: the three official cores and `spine-pixi-v8`, under npm aliases.

Importers are separate modules loaded by version, so a game that ships 4.3 binary files does not carry the JSON or 4.1 readers.

The sizes of today are in `scripts/facts.json`, and the limits in `scripts/size-limit.mjs`. `pnpm size:check` fails above a limit, and CI runs it. The root import, each reader, each pose engine, the mesh mode, the clip code, the canvas mode and the entry `diagnose` each have a limit.

The root import alone does not show a skeleton: a reader and a pose engine load before the first one. What must work at once is in the root import. That is the display object with its handles, `follow`, the presets with their checks, the pacing and the check for WebGL1. `registerMarrowAssets` adds the parsers of Pixi `Assets`, because the import registers nothing. Only that call reaches the code that reads `Assets`.

These parts load on demand:

- A reader and a pose engine load with the first skeleton of their format and version. The code that combines skins loads with the pose engines.
- The mesh mode, with GPU skinning and instancing, loads with an asset that `auto` draws with meshes or that asks for them. An instance that asks for the mesh mode before its chunk is there draws batched until it arrives.
- The clip code loads with an asset that has a clipping attachment.
- The cuts of overdraw load with the outlines.
- The canvas mode loads with the first render on a Canvas renderer.
- The idle cache, the baked playback, the code of `attach` and the report each load with their first use.

`preloadMarrowCode` loads the mesh mode, the canvas mode, the code of `attach`, the idle cache and the baked playback before their first use. A game calls it on its loading screen, so that no frame waits for a request.

## 12. Repo setup

| Topic | What the repo has |
|---|---|
| Tools | A pnpm workspace with Biome, tsdown, TypeScript 7, Vitest 5, changesets, commitlint and husky |
| Package checks | publint, arethetypeswrong, the size baseline, the publish contents check and the prose check |
| TypeScript strictness | `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` for all of `src` |
| File size | At most 500 lines per source file, checked by `pnpm check:source` |
| Layer rules | The imports between layers, checked by `pnpm check:source` |
| Public API | The snapshot `packages/pixi-marrow/api.md`. A change of the public surface shows in the diff of the pull request. |
| Dead code | `knip` |
| Coverage | Thresholds on all of `src`, and higher ones on `src/pose` and `src/formats`, which parity decides |
| Render checks | `pnpm check:render` compares the pixels with the official runtime on WebGL2, WebGL1 and WebGPU. It needs Google Chrome. The workflow `render.yml` runs it on a macOS runner with a GPU, which judges, and on Linux with software rendering, which only reports. |
| The package as a game gets it | `pnpm check:consumer` installs the packed package into a new project. It checks the types with TypeScript 5.4 and with the newest version, and it makes a bundle. It runs the imports in Node 24 and 26, and the command line tool on Linux and on Windows. |
| Damaged files | `pnpm fuzz` feeds damaged skeleton, atlas, clip and image files to the readers. A workflow runs it for each pull request and each night. |
| Newer pixi.js | The workflow `pixi-next.yml` runs the tests and the pixel check each week on the newest pixi.js and on its newest pre-release. |
| Entry points | The `exports` of `package.json`. The build config and the facts read them from there. |
| Shared facts | `scripts/gen-facts.mjs` writes blocks and numbers into `README.md`, `AGENTS.md`, the guide for agents and the skill, and writes `scripts/facts.json`. `pnpm check:facts` fails when a copy is stale. |
| Links | `pnpm check:links` checks every link and anchor of the built site, and each address of the site that the package prints |
| Bench | `pnpm bench:ab` runs on a developer machine. CI runs no bench. Numbers for phones wait for spine-benchmark. |

## 13. Docs

The docs guide and explain, and do not only list the API. `docs/EXPLAINING.md` is the standard for every page: an idea starts with a diagram that the reader sees move, then the words, then the call. The site is `apps/site`, in Astro and MDX. `PAGES` in `apps/site/src/lib/site.ts` lists its pages. It has these parts:

- **Basics**: pixels and frames, coordinates and transforms, triangles and textures, the GPU and draw calls, transparency and blending. Computer graphics from zero, for readers who never wrote any.
- **Guide**: start, assets, size, play, mix and queue, events, skins and slots, bones and attachments. Its examples use the Bzzz slot symbols, because most users come from slot games.
- **How it works**: a skeleton, an animation, the pose, vertices, draw order and batches, one frame, why it is fast. Each page has a live preview that shows the runtime part by part.
- **Reference**: performance with its rules and caveats, benchmarks, debug overlays, warnings and errors, and good to know. Then the comparison with the official runtime, migration, versions and support, the changelog and an example with reels.
- **API reference**: one page per entry point, made from the declarations of the package at each build. No hand-written API prose.

The top bar names the parts, the playground and the lab. The site has no search.

A code sample that a page shows with `<Snippet>` is a region of a file under `apps/site/src/snippets` or `apps/site/src/previews`. `pnpm site:typecheck` checks these files against the built package, so such a sample compiles. No check runs the snippets. A few pages also hold code blocks in the page itself, such as the calls of the official runtime on the migration page. No check compiles those.

The build writes the sitemap, `llms.txt`, `llms-full.txt` and a Markdown twin of each page. `pnpm check:links` checks every link and anchor of the result. The version of the package and each floor come from `scripts/facts.json`, so no page states them by hand.

## 14. AI experience

| Item | What it gives an agent |
|---|---|
| `llms.txt` and `llms-full.txt`, written by the build of the site | The index, and the whole manual in one read |
| A Markdown twin of each docs page | A page without its HTML |
| One skill and a guide for agents in the npm package: `skills/pixi-marrow` and `agent/AGENTS.md` | Works offline from `node_modules` |
| Small surface, one way per task | Fewer wrong guesses |
| `MarrowError` with code, fix and valid names | The agent can fix its own mistake in one step |
| `hero.info` and `await hero.perf.report()` as plain data | Inspect, do not guess |
| `pixi-marrow/diagnose` and `perf-rules.json` | Each cause of cost in a scene has a rule id, a fix and a docs address |
| `typegen` | Wrong names fail at compile time |
| `pixi-marrow/core` in Node: load, pose and geometry without a GPU | An agent can test its code without a browser |
| The mapping table of the migration page | Uses what models already know of the official API |
| The page of warnings and errors | Lookup by code |
| `AGENTS.md` of the repo, with generated blocks for the status and the entry points | Stays true as the repo changes |

## 15. Testing

The pose core is only as good as its proof. The parity suite came before the core.

| Test | Runs in | Proves |
|---|---|---|
| Model parity | Node | After import, counts, names, setup values, timelines and keys equal the official `SkeletonData` of the same file |
| Pose parity | Node | It steps every animation of every fixture. Bone world matrices, slot colors, attachment names, draw order, deform and events equal the official core of the file's version, to the bit |
| Mix parity | Node | The same for scripted mixes: A to B at several points, queues, multiple tracks, interruptions |
| Random play parity | Node | Seeded random sequences of play, queue, skin and time-scale calls on both engines. Any divergence prints the seed. |
| Skipping parity | Node | Each engine runs every script with its skipping on and off, and the poses are equal |
| Geometry parity | Node | Positions and UVs per slot equal the official `computeWorldVertices` output |
| Pixel parity | Headless Chrome, WebGL2, WebGL1 and WebGPU | Our frame matches the official `spine-pixi-v8` frame for 4.2 and 4.3, within the bounds of the check. Spine 4.1 has no official runtime for Pixi v8. There the check compares the JSON export with the binary export, and it checks that every animation draws something. |
| Cut parity | Headless Chrome | Our frame with the exact overdraw cuts equals our frame without them, in every pixel. With tight meshes it stays within stated bounds. At most 0.25 percent of pixels are off by more than 1 level, and 0.01 percent by more than 8. |
| Premultiplied parity | Headless Chrome | Straight and premultiplied exports of one rig match |
| Rebuilds | Headless Chrome | The pixel check counts how often Pixi rebuilds the instructions of the render group while the animations play. `--strict-rebuilds` fails a build of the batched mode that rebuilds. |
| Allocation | Node | A playing update that reports no event allocates nothing after warm-up: `tests/pose/heap.test.ts` |
| Docs examples | `tsc` | Every sample that a page shows with `<Snippet>` compiles against the built package |
| Mode parity | Headless Chrome | The batched mode equals the official frame under the rules of pixel parity. The two modes differ from each other by 6 levels at most, on 0.05 percent of pixels by more than 1. |
| Scenes | Headless Chrome | Scenes with many instances draw like the official runtime in both modes. They cover overlap, two rigs interleaved, a Pixi object in between, and parents with alpha, tint, mask, filter and render group. The scenes add, remove, move and destroy instances between frames. |
| Clip parity | Node | The CPU clip kernel writes the vertices and indices of the official `clipTriangles`, bit for bit, in all three versions |
| A/B bench | Headless Chrome | Not a test. `pnpm bench:ab` measures CPU time, frame time, draw calls and heap against the official Pixi runtime, and tight meshes on against off (section 16). |

No tolerance: pose values are 64-bit, like the numbers of the official JavaScript core, and the engines port its arithmetic in the same order. Pose parity is exact equality. The one bounded difference is in mesh UVs of JSON files, where the model stores `regionUVs` in 32-bit and the official reader keeps 64-bit. The largest difference seen is 5.96e-8, far below one texel.

The pose suite runs 23 families of scripts on every fixture: `SCRIPT_FAMILIES` in `tests/parity/pose-scripts.ts` lists them. The fixtures are the official examples, the Bzzz rigs and hand-written rigs. The reference is the played official skeleton with nothing disabled. A run of the official core against itself gives zero differences. The suite reports a change of one unit in the last place on either side.

Hand-written rigs cover what the official examples lack. Some exist for IK, transform and path constraints and for the order in which constraints feed each other. More exist for physics and sliders, because the official examples hold one slider in total. A separate test proves that the reference does solve physics and sliders. The pose differs from a run in mode `none` and from the same rig without its sliders.

Some families exist for one part of the engines:

- `physics` covers every mode, `physicsTranslate` and `physicsRotate`, wind and gravity directions, y down, mirrored scales, and steps of zero and of more than a second.
- `rest` plays an animation far past its end and wakes the skeleton in every way there is.
- `keys` sets times by hand, runs backwards and over many loops on the longest timelines.
- `still bones` keys few bones and then moves the skeleton, changes the skin and wakes a constraint.
- `bone writes` writes bones from outside the engine, as a bone handle does.
- `slots and skins` runs every call of the slot handle and of several skins at once.

After every call of every script the suite checks the stamps of the pose state: a value that changed needs a newer stamp. A self-check proves that a stamp held back fails, for a bone, a slot, the draw order and the version. Each engine also runs every script with its skipping on against off.

The pixel check, `pnpm check:render`, needs Google Chrome. The workflow `render.yml` runs it. A job on a macOS runner with a GPU judges, and a job on Linux with software rendering only reports. The gate `pixels` of `ci.yml` requires it for a pull request that changes the picture, and `release.yml` runs it before a publish. Every measured result of it in this document comes from a run on a developer machine.

The check draws a failing frame again, moved by a fraction of a pixel, and fails it only when it fails at both places. The two runtimes place vertices in different code, so a vertex on a subpixel boundary can round two ways. A defect does not pass: the check proves that on shifted, tinted and hidden slots.

Both sides run every constraint, physics and sliders included, from the same first update. The check draws every rig in both render modes. The batched mode places vertices on the CPU in 64-bit as the official runtime does. The check also compares the two modes with each other, and the cuts of overdraw on with off.

The check has scenes for sleeping and waking:

- A skeleton rests and plays again.
- Its parent moves while it rests.
- It rests next to one that plays in the same batch.
- The scene hides it while it would change.
- Its skin, tint or mode changes at rest.
- The scene destroys it at rest.

The check compares every frame in both modes. It rejects a side that skips one update. More scenes cover the chunks. They check that a web page that needs no mesh mode does not request it. They also check that an instance switched to meshes draws every frame until the chunk is there. Two scenes compare `attach` and `follow` with `addSlotObject` of the official runtime.

The symbol rigs of the slot game Bzzz are fixtures in the repository, with the leave of its owner. They are 16 skeletons of Spine 4.2 in the binary format, on one atlas with an AVIF page. They are the first rigs of a real game the runtime ran on. All of them pass model, pose, geometry and atlas parity, in every script family.

The pixel check ends with a game check. It draws cases from a bundle built the way a game builds one: `Application` and `MarrowSpine` imported by name, the tree shaken. Pixi registers a pipe when its module loads, and a renderer takes its pipes at its creation. The code of the mesh mode loads on demand. So in a game that imports no `Mesh` of its own, the mesh mode would find no mesh pipe. The mesh mode gives a renderer the pipe it lacks.

One failure stays unexplained. A frame of celestial-circus-pro on a multisampled target on WebGPU differed by 3 in one run, and by 1 in a later run. It did not show again in more than 40 runs of that case.

Fixtures: 57 official example rigs across 4.1, 4.2 and 4.3, each as JSON and binary. `fixtures/manifest.json` lists them at pinned commits with a hash per file. They are downloaded on demand and not committed, because the licence of the example assets is still unread. Your own rigs go into `fixtures/local/`, which is not committed either.

One finding from building the suite: the official binary readers ignore the offset of a typed array view (`new DataView(data.buffer)` in all three versions). They read a view into a larger buffer from the wrong place. Our readers honour the view, and `tests/formats/binary42.test.ts` proves it.

## 16. Milestones

Every milestone but the last is built. The table says what each one brought. The sections above describe the result, and section 18.2 has the plans that changed on the way.

| Milestone | What it brought | Built |
|---|---|---|
| M0 Scaffold and parity suite | The repo, its gates, the facts file and the parity suite on the three official cores | 2026-11-11 |
| M1 Model | `SkeletonModel`, the JSON and binary readers for 4.1 to 4.3, the atlas reader, `describeSkeleton`, `generateNames` and the command line tool | 2026-11-11 |
| M2 Pose and first frames | The two pose engines without constraints, the geometry kernel, the mesh mode, `MarrowSpine`, `MarrowAsset`, `Track` and the pixel check | 2026-11-11 |
| M3 Constraints and overdraw | IK, transform and path constraints, clipping, the exact cuts of overdraw, and tight meshes as an option | 2026-11-11 |
| M4 Complete | Physics, sliders, additive tracks, the report, the probe and the A/B bench | 2026-11-11 |
| M5 Batched mode | Batchers of our own, CPU clipping, layouts shared per asset and `renderMode: 'auto'` | 2026-11-12 |
| M6 Pose skipping | Stamps in the pose state, engines and views that work only on what changed, and chunks on demand | 2026-11-12 |
| Handles, slots and skins | `bone`, `slot`, `follow`, `attach`, several skins at once, the first docs site and the Bzzz rigs as fixtures | 2026-11-13 |
| Debug overlays | `pixi-marrow/debug` | 2026-11-13 |
| M7 GPU | `skinning: 'gpu'` in the mesh mode | 2026-11-13 |
| M8 Baked | `pixi-marrow/bake`, baked playback and instancing | 2026-11-13 |
| Canvas mode | The third mode, for the Canvas renderer of Pixi | 2026-12-08 |
| M9 Release 1.0 | The presets, `offscreen`, `updateRate`, `lod`, the idle cache, the docs site and the migration guide are built. The rest is the exit checklist of section 16.4. | Partly |

### 16.1 The first bench, and why the batched mode exists

`pnpm bench:ab` runs pixi-marrow against the official Pixi runtime in headless Chrome with the real GPU. The runs of sections 16.1 to 16.3 were on one machine, an Apple M4 with 10 cores. They used pixi.js 8.23.0 and 200 instances of one rig. This is one desktop. It says nothing about phones.

CPU per frame is the update plus the CPU part of the render. The official runtime computes vertices while it renders and pixi-marrow in its update, so the update alone does not compare. Frame is the CPU time plus the wait for the GPU.

The first bench measured the mesh mode, which was the only mode then:

- pixi-marrow needed less CPU time on every rig measured.
- It did not join instances into one draw call, and the official runtime does. On small rigs that cancelled the CPU gain: the frame took as long or longer.

So the batched mode was built. With it, 200 instances of a rig without a blend break draw in 1 call. What stays: a Pixi object between two skeletons ends our batch and not the batch of the official runtime.

The bench reads the heap of an instance on a fresh web page for each reading, twice in opposite order. A destroyed instance stays reachable through the instruction set of Pixi's render group. So a reading after another block on the same web page is wrong.

A bench on battery is not valid. On low battery the typed array code of pixi-marrow ran 2.2 times slower and the official runtime 1.3 times.

### 16.2 Tight meshes, and the limit of the batched mode

`pnpm bench:ab --mode=overdraw` compares `tightMesh: 'on'` with `off`. Its scene is 24 instances scaled to cover a canvas of 1920 by 1080 several times. On five rigs on WebGL2 the render took 2.7 to 12 percent less time, with 13 to 94 percent more vertices. The exact cuts cost nothing: `auto` was within 0.3 percent of `off`.

So tight meshes pay in a fill-bound scene on this GPU. They are not exact to the bit and they add vertices. They stay an option until there are numbers for a phone GPU.

`renderMode: 'auto'` picks the batched mode up to 1024 batch vertices. One rig of the bench is slower batched: raptor-pro took 4 to 5 percent more time per frame than in the mesh mode on WebGL2. The limit stays. It trades those percent on a desktop for 1 draw call in place of 200, which weighs more on a phone. That is a judgement and not a measurement: nobody measured a phone.

Against the mesh mode a batched instance holds more heap where a rig is large. It keeps its positions in skeleton space next to the copy in the batch. The cover test, the clipper and a move without an update read them.

### 16.3 Rest, and the scenes of the bench

`--scene` of the bench names what the instances do:

- `play` plays one animation.
- `rest` is an animation that ended.
- `moved` is the same with a parent that moves each frame.
- `little` plays an animation that moves few bones.
- `mixed` is what a slot game looks like: most instances rest, and one starts a short animation every 12 frames.

The run after the skipping work, on WebGL2:

- At rest the update of 200 instances took 0.02 to 0.04 ms, and uploaded nothing. The official runtime uploaded 0.2 to 3.4 MB per frame at rest.
- While playing, the update alone is above the official one on some rigs. The official runtime places vertices while it renders, so the CPU time per frame is the fair column. There ours was lower in every row.
- A skeleton with physics rests only when its physics was never disturbed.
- The stamps and the state of the skipping cost 1.3 to 3.4 KB of heap per instance.

### 16.4 Exit checklist for 1.0.0

This section is the list of what version 1.0.0 needs. Version 1.0.0 is ready when each row says "Done". Change a row when its state changes, and write the date.

An audit read version 0.4.0 on 2026-12-14. It found 4 blockers, 15 high findings, 34 medium findings and 48 low findings. Its verdict was that the package was not ready for 1.0.0. The branch `fix/audit-1.0` holds the fixes.

A row is "Done" only when the work is on `main` and its check passes there. A row is "Fixed" when the work and its check pass on the branch.

| Item | State on 2026-12-14 | Done when |
|---|---|---|
| The blockers | Fixed. A hidden slot showed a stale tint after a fade. An idle image at scale 0 froze the app. Two kinds of damaged file hung a reader or the first update. Each fix has a test that failed first. The pixel check has two scenes for the stale tint. | The branch is on `main`. |
| The high findings | Fixed. Each fix has a test that failed first. | The branch is on `main`. |
| The medium and low findings | Fixed, or stated as a limit on the page "Good to know". Two stay open. On the Canvas renderer, a bent mesh that is not opaque shows the edges of its triangles. An inverse clip under a mask of a parent draws wrong, because of a fault in the stencil pipe of Pixi. | The branch is on `main`. |
| The security promise and the fuzz gate | Fixed. The readers throw a `MarrowError` for each damaged file that the fuzz found. `SECURITY.md` promises no hang, bounded memory and no read outside the data. The workflow `fuzz.yml` runs `pnpm fuzz` for each pull request and each night. It did not run on a runner yet. | The fuzz job passes on `main`. |
| The newest official runtimes | Fixed. The parity suite compares with the newest official `spine-core` of each version, and the pixel check with the newest official `spine-pixi-v8`. Version 4.3.14 changed the slider and the clipping of 4.3, and the runtime follows both. | The branch is on `main`. |
| The API freeze | Decided, not confirmed. `MarrowAsset.from` is gone. `TrackFields`, `BakeMode` and the type of the skeleton data are strict. Members outside the promise carry the tag `@experimental`, and the policy page names them. The page "Good to know" lists the capabilities that games ask for and that the runtime does not have. | The owner confirms the experimental members and the list of capabilities. |
| The policies | Written, not confirmed. The page `apps/site/src/pages/policy.mdx` states the rules. It sets what a version number means and how an API goes away. It also sets the supported ranges, the rule for Spine 4.3 data and the end of fixes for 0.x. `SECURITY.md` states the same supported versions. | The owner confirms each rule of the page. |
| Browsers and devices | Open. Each check runs in Chrome on a desktop. No check runs on Safari, on Firefox or on a phone. | The pixel check or a smoke test ran on Safari for macOS and for iOS, on Firefox and on Chrome for Android. The docs name the results. |
| Numbers for phones | Open. No numbers and no budgets. They wait for spine-benchmark. The only phone measured is a Galaxy A05, for the idle cache. | At least two phones gave numbers. Or the notes of 1.0.0 and the docs state this limit in plain words. |
| Fixtures of a final Spine 4.3 | Open. All fixtures of 4.3 come from one beta export, 4.3.75-beta. The rule for a format that moves is on the policy page. | Fixtures from a final 4.3 editor pass the parity suite. |
| The PixiJS range | Open. Each run of CI tests pixi.js 8.23.0, which is the floor and the newest version. The workflow `pixi-next.yml` runs the tests and the pixel check each week on the newest pixi.js and on its newest pre-release. The runtime reads private fields of Pixi. | That job ran on a runner and passed. |
| A lost WebGPU device | Open. The runtime does not watch for it, and the docs say so. A lost WebGL context has code and a check. | The runtime handles it and a check proves it. Or the limit stays, and the notes of 1.0.0 state it. |
| The floors of TypeScript and Node | Fixed. The manifest states `engines` with Node 24. `pnpm check:consumer` installs the packed package into a new project. It compiles with TypeScript 5.4 and with the newest version. CI runs it on Node 24 and 26. | The jobs of the consumer check pass on `main`. |
| Licence notices | Open. The build writes a licence notice into each entry file of `dist`. A bundler can drop it from the bundle of a game. | A legal reading says what is needed, and the build does it. `docs/OWNER-CHECKLIST.md` has the question. |
| The holes in the gates | Fixed. Each fix brought its test. The pixel check has scenes for a fade with an attachment switch, with and without a clip. It draws the symbol rigs of `fixtures/bzzz` against the official runtime, as it draws the official examples. The heap test allows 64 bytes of noise in a window, down from 2,048. Its cases now include physics on bones that inherit in part and a skeleton that the game moves before each update. Those two found allocation in the Maglev tier of V8, and the source check now refuses its cause. | The branch is on `main`. |
| The pixel check on a runner | Open. The workflow `render.yml` runs the check. A macOS runner with a GPU judges, and a Linux runner with software rendering only reports. `ci.yml` requires it for a pull request that changes the picture, and `release.yml` runs it before a publish. | The job passes on `main`, and a release ran it for its commit. |
| A release through the workflow, with provenance | Open. `release.yml` publishes through npm trusted publishing, with provenance. On 2026-12-14 a run with `trust-only` showed that npm trusts the workflow. No version went through it yet: all versions up to 0.4.0 went to npm by hand. The ruleset of `main` is the file `.github/rulesets/main.json`, and only the owner can import it. `docs/OWNER-CHECKLIST.md` has each step. | One pre-release goes through the workflow from start to end, with provenance. `main` has the ruleset. |
| A release candidate in a real game | Open. The first publish was on 2026-11-13, and four releases followed in four weeks. The canvas mode was six days old on the day of the audit. No issue came from outside. | A version `1.0.0-rc` ran in one real game or more, for a period that the owner sets, before the final tag. |
| The docs | Fixed. The docs take the version, the floors, the counts and the versions of the official runtimes from `scripts/facts.json`. `pnpm check:links` checks every link and anchor of the built site, and found none dead. The pages and this document were read against the code of the branch. | The pages are read again against `main` when the branch is there. |
| The words "before 1.0" | Partly done. The site, the README, the skill and the guide for agents take these words from the facts `version.stage` and `version.promise`. So they change when the version becomes 1.0.0. Two files hold them by hand: section 8 of `AGENTS.md`, and the part "Supported versions" of `SECURITY.md`. | The pull request of the release of 1.0.0 gives those two files the words for 1.0. |

What is left, in this order:

1. Merge the branch into `main` when its CI passes. That is the first run of the new workflows on a runner.
2. Do the steps of the owner in `docs/OWNER-CHECKLIST.md`: the lock of the environment `npm`, the ruleset of `main` and the private reports of vulnerabilities.
3. Publish `1.0.0-rc.0` through the workflow.
4. Widen the tests to other browsers, to final 4.3 exports and to the next PixiJS. State the numbers for phones and a lost WebGPU device as limits when they stay open.
5. Keep the candidate in a real game for the period that the owner sets. Then tag 1.0.0.

## 17. Risks

| Risk | Mitigation |
|---|---|
| Mixing and hold logic have many edge cases | Mix parity and random play parity. The official implementation is the specification. |
| Physics drifts from the official result | It does not: the port keeps the order of the official arithmetic, and physics parity is exact equality like the rest. |
| A new Spine release changes the solver | The parity suite shows exactly which frames diverge. Port, then extend the model. The policy page has the rule for a 4.3 format that moves. |
| Pixi internals that the pipes and the batchers use change between minor versions | Section 7.2 lists the parts used, with the private fields of the mesh mode on WebGPU. The runtime reports a missing private field once in the console. The floor is the version that the project develops on, so the tests of CI run on the lowest pixi.js that the package allows. A workflow runs the tests and the pixel check each week on the newest pixi.js. |
| WebGPU and WebGL differ on stencil or data textures | The pixel check runs on WebGL2, WebGL1 and WebGPU |
| Tight outlines cost load time | A file from the command line tool. The scan at load runs only in idle time. |
| More than 65,535 vertices in one template | 32-bit indices when needed |
| Licence | Settled before the first publish: the Spine Runtimes License ships in `LICENSE` with its notice, as the official runtimes do. Each user needs their own Spine Editor licence, and the README says so. |

## 18. Decisions

### 18.1 Settled

1. Name `pixi-marrow`, in a repository of its own.
2. Scope: Spine 4.1, 4.2, 4.3.
3. Own pose core. No `spine-core` at run time.
4. Must-haves: less overdraw, fewer batch breaks, premultiplied pipeline with additive in the batch.
5. Licence: the Spine Runtimes License, chosen on 2026-11-12. The pose core is a port of the official source, so it is a derivative work of the Spine Runtimes.
6. The Canvas renderer draws skeletons in a third mode, the canvas mode, decided on 2026-12-08. Section 7.7 has the reasons and the limits.
7. The floor of pixi.js is 8.23, since 2026-11-15.
8. WebGPU from the first frames, not added later.
9. Name of the display object class: `MarrowSpine`, in line with `SilkGraphics`.
10. Default preset: `exact`.
11. Pose values are 64-bit on the CPU, so parity with the official core is exact. Copies for the GPU are 32-bit. `ci/memory-baseline.json` has the bytes of an instance of each fixture.
12. Data that the runtime does not support fails with a typed error. No silent fallback.
13. The Bzzz rigs are in the repository, with the leave of their owner. Other rigs of a user go into `fixtures/local/`, which is not committed.

### 18.2 Decisions that changed

Each entry is a plan or a decision that the code no longer follows. It stays here because it explains why the code is as it is.

- **The pose core.** The first draft shipped `spine-core` and wrapped it. Since the second draft the pose core is ours, and only the tests use the official cores.
- **The render path.** The design named a custom render pipe. The first frames used Pixi meshes with our geometry and shader, which gave the same picture with less reliance on Pixi internals. That is the mesh mode of today. The first bench then showed what a draw call per instance costs (section 16.1). So the batched mode came, with a pipe and batchers of our own.
- **Parity.** The plan was parity within a tolerance. Pose numbers are 64-bit, as in the official JavaScript core, so parity is exact (section 15).
- **One engine.** The plan was one engine, and one kernel per constraint with a mode per version. There are two engines, because the official runtimes mix animations differently (sections 5.3 and 10).
- **Constraints ignored.** Until the engines solved every constraint, an option played a rig with its constraints ignored. It left with the last solver.
- **Tight meshes.** They were planned as a default. They proved not exact to the bit, so they are an option (section 7.4).
- **Outlines.** They were on by default, with a scan in idle time. They are off unless the load names a file or asks for the scan (section 7.4). The scan costs load time and memory, and a game must choose that.
- **The presets.** The plan was one knob that turns optimizations on. The presets set when a skeleton updates, and nothing else. Baking, tight meshes, the idle cache, `lod` and instancing each cost memory, vertices or draw calls. What they cost depends on the device and the scene, so the game sets each by its own name (section 8.3).
- **Skipping that was not built.** Keyframe cursors and a pose shared between instances were planned and measured, and section 2 has the result of each. Constant timelines folded at load and a set of needed bones and timelines were planned too. The engines skip an apply that would repeat the one before. The pose state is public and must equal the official one in every number, so the engines skip nothing because nobody reads it.
- **`pause` off the screen.** At first the time stood still under `offscreen: 'pause'`. Then `await hero.play('win').finished` could wait for ever, so the time goes on (section 8.3).
- **The Canvas renderer.** It was a non-goal until 2026-12-08 (section 7.7).
- **The floor of pixi.js.** It was 8.16, the floor of the official 4.3 runtime, then 8.21. The versions before 8.23 needed a second upload path, with its own tests and a CI job. The pixel check passed on 8.16.0 and on 8.21.0 while the package allowed them.
- **A depth pass, a worker and a WASM kernel.** They were ideas of the first design. No measurement asks for them, so no plan holds them.
- **The docs.** The plan was 10 pages with a word budget, and two skills. The owner asked for docs that guide and explain, so the site has the parts of section 13, and the package ships one skill.
