# Performance

Docs: https://pixi-marrow.schmooky.dev/performance/, `/performance/caveats/` and `/performance/rules/`.

A scene with skeletons is slow for one of five reasons: draw calls, CPU work, uploads, overdraw or memory. The defaults are exact and cost nothing extra. Measure first, then change the one thing that a number or a rule names.

## What is automatic

- **Skeletons share draw calls.** In the batched mode, skeletons of up to <!-- fact:batch.autoVertices -->1024<!-- /fact --> vertices that follow each other in the display list draw together. 200 instances of a small rig drew in one call in the bench.
- **A skeleton at rest is not posed again.** When its animation ended, or it never played one, no timeline runs and nothing uploads. It wakes with the next `play`.
- **Slots that add stay in the batch.** Normal and additive slots share one blend state, because the runtime draws with premultiplied alpha.

Three things end the rest of a skeleton. A skeleton with physics constraints simulates until a step changes nothing. In the batched mode, a parent that moves or fades makes the runtime write its vertices again. So does a skeleton that moves or fades itself.

## What ends a batch

- A Pixi object, such as a sprite, a text or a graphic, between two skeletons in the draw order. A skeleton in the mesh mode also counts.
- A `zIndex` of another object between those of two skeletons in a sorted container.
- A slot that multiplies or screens, or a `blendMode` on the skeleton or a parent.
- More atlas pages than one draw samples: up to <!-- fact:batch.pages -->16<!-- /fact --> in a batch and <!-- fact:mesh.pages -->8<!-- /fact --> in a draw of the mesh mode. A device can sample fewer.
- A skeleton with a dark tint after one without. Keep the two kinds apart in the display list.
- A container that `attach` put into a skeleton, and a mask or a filter.
- A skeleton of more than <!-- fact:batch.autoVertices -->1024<!-- /fact --> vertices, which `auto` draws in the mesh mode.

`hero.stats.drawCalls` counts the calls of one skeleton. In the batched mode they are the batches it draws in, which it shares.

## Render groups

```ts
import { Container } from 'pixi.js';

const reel = new Container({ isRenderGroup: true }); // moves on the GPU as one matrix
reel.addChild(...symbols);
app.ticker.add(() => {
    reel.y += 4; // no skeleton below places a vertex again
});

const losers = new Container({ isRenderGroup: true });
losers.tint = 0x666666; // a dim through a tint keeps the overdraw cuts, an alpha below 1 does not
```

In the batched mode, the vertices of a skeleton live in the space of its render group. A parent below that group that moves makes the runtime place every vertex again and upload it, also at rest. A parent whose alpha or tint changes makes it write every vertex color again. A container with `isRenderGroup: true` moves, fades and tints on the GPU.

- Make the container that moves or fades a render group, not each skeleton. Each render group draws with calls of its own.
- The render group must be the object that moves. An object that moves below the group still costs.
- `renderMode: 'mesh'` is the other fix. Such a skeleton keeps its vertices in its own space, and takes a draw call of its own.
- To fade one part of a skeleton, write `hero.slot(name).alpha`.

Detect it with `hero.stats.transformReplaces` and `hero.stats.tintRewrites`, which grow by 1 per frame that paid. `hero.stats.frameBytes` is 0 after a frame in which the skeleton uploaded nothing. Rules MARROW001 and MARROW002.

## Presets

`perf` takes `'exact'` (the default), `'balanced'` or `'fast'`, or an object `{ preset, ...settings }`. A setting given by its own name wins over both.

| Setting | `exact` | `balanced` | `fast` |
|---|---|---|---|
| `offscreen` | `update` | `throttle` | `pause` |
| `updateRate` | `display` | `display` | <!-- fact:presets.fast.updateRate -->30<!-- /fact -->, for batched skeletons only |
| `tightMesh`, `skinning` | `auto` | `auto` | `auto` |
| `bake`, `idleCache`, `lod`, `instancing` | `off` | `off` | `off` |

The presets change when a skeleton updates, and nothing else. Every setting that costs memory, vertices or draw calls is in no preset. Set it by name where a measurement says it pays. `hero.perfSettings` reads the values in effect.

```ts
const fan = await MarrowSpine.load({
    skeleton: 'fan.skel',
    atlas: 'fan.atlas',
    perf: { preset: 'fast', offscreen: 'throttle' },
    updateRate: 24,
});
```

## The settings

Each one is an option of `MarrowSpine.load`, `MarrowSpine.from` and `new MarrowSpine`. A value that does not exist throws `invalid-option` with the closest name.

| Setting | Values, default first | What it does | What it costs |
|---|---|---|---|
| `offscreen` | `update`, `throttle`, `pause` | Off the screen, `throttle` poses <!-- fact:offscreen.throttleRate -->4<!-- /fact --> times a second. `pause` draws nothing and does not pose an animation that plays alone on track 0. Tracks, events and `finished` go on. | It reads the bounds in each render. |
| `updateRate` | `display`, or poses per second | Poses at that rate in an even rhythm, with the time that passed. | Motion steps. No memory. |
| `lod` | `off`, `auto` | Skips physics and deform while the skeleton is smaller than <!-- fact:lod.below -->96<!-- /fact --> pixels on the stage. Both return at <!-- fact:lod.back -->120<!-- /fact --> pixels. | Meshes of a small skeleton show their setup shape. |
| `idleCache` | `off`, `auto` | Draws a skeleton that rested for <!-- fact:idleCache.waitUpdates -->30<!-- /fact --> updates as one image, until it changes. | 4 bytes per pixel of its box. Two instruction builds per image. Often slower for small symbols. |
| `tightMesh` | `auto`, `on`, `off` | With outlines, `on` draws each region as a polygon around its visible pixels. | 13 to 94 percent more vertices on the bench rigs. Some pixels move by 1 of 255 levels. |
| `occlusion` | `auto`, `off` | With outlines, skips a slot behind the opaque part of a later slot. Exact. | A search once in 4 to 64 updates. It is no setting of `perf`. |
| `bake` | `off`, `auto`, a list of names | Plays an animation that plays alone on track 0 from frames baked at <!-- fact:bake.fps -->60<!-- /fact --> per second. | 23 KB to 0.9 MB per animation and skin. At most 4 MB per skeleton by default. |
| `skinning` | `auto`, `cpu`, `gpu` | `gpu` places the vertices of the mesh mode in the vertex shader. `auto` is `cpu`. | Two small textures per skeleton. Not on WebGL1. No effect in the batched mode. |
| `instancing` | `off`, `auto`, `on` | With the mesh mode and `skinning: 'gpu'`, draws instances of one rig that follow each other in one call. | The GPU runs the vertices of every attachment of every slot. |
| `renderMode` | `auto`, `batched`, `mesh` | `auto` batches up to <!-- fact:batch.autoVertices -->1024<!-- /fact --> vertices and gives a larger skeleton meshes of its own. | `mesh` takes one draw call or more per instance. |

When each one pays:

- `offscreen` and `updateRate`: many playing skeletons outside the screen, or small ones in the background.
- `lod`: many small skeletons with physics or deform keys.
- `idleCache`: large skeletons that rest for seconds with much overdraw. Leave it off for reel symbols. On a Galaxy A05, 120 small resting symbols took 13.5 ms a frame with it and 11.9 ms without.
- `tightMesh: 'on'`: a scene that the GPU limits, with regions that have large transparent corners.
- `bake`: long loops with many bones and constraints that play alone, on many instances. A skin with physics or a slider never bakes.
- `skinning: 'gpu'` with `instancing: 'auto'`: many instances of one large rig. Not a grid of different symbols, which the batched mode draws in fewer calls.

`skinning: 'gpu'` or `instancing` on a skeleton that they cannot act on warns once and does nothing. On WebGL1 they draw nothing: set `skinning: 'cpu'` when `app.renderer.context.webGLVersion` is 1.

## Overdraw and outlines

Outlines are off by default. Build them with `npx pixi-marrow outlines hero.atlas` and pass the file as `outlines` of the load, see [assets.md](assets.md). Without outlines, `tightMesh` and `occlusion` do nothing, and a setting given by name warns once.

The runtime turns the cuts off where they would not be exact:

- `antialias: true` or a multisampled render target.
- `roundPixels`.
- An alpha below 1 or a blend mode above the skeleton. Dim with a tint instead.
- A page texture with mipmaps, anisotropic filtering, a repeat mode, another size than the atlas states, or a premultiplied image for a straight page.

`stats.tightRanges` and `stats.coveredSlots` count what the cuts do now. The overdraw layer of `MarrowDebug` shows them. Rules MARROW003, MARROW016, MARROW020 and MARROW021.

## Bake at build time

```ts
// build script, in Node
import { readFileSync, writeFileSync } from 'node:fs';
import { importSkeleton } from 'pixi-marrow/core';
import { bakeAnimations, encodeBakedClips } from 'pixi-marrow/bake';

const model = await importSkeleton(readFileSync('hero.skel'));
writeFileSync('hero.bake', encodeBakedClips(await bakeAnimations(model)));
```

```ts
// game
import { addBakedClips, decodeBakedClips } from 'pixi-marrow/bake';

const asset = await MarrowAsset.load({ skeleton: 'hero.skel', atlas: 'hero.atlas' });
addBakedClips(asset, decodeBakedClips(new Uint8Array(await (await fetch('hero.bake')).arrayBuffer())));
const hero = new MarrowSpine(asset, { bake: 'auto' });
```

An instance plays a clip from `addBakedClips` when its `bake` is `auto` or lists the animation. Clips from a file do not count against the budget. `setBakeBudget(asset, bytes)` changes the budget of clips that the game bakes while it plays. `bakeAnimations` throws `unsupported-feature` for a skin with physics or a slider. Pass `skins` that leave the constraint out.

## Read one skeleton

`hero.stats` is a plain object that the runtime keeps up to date. A read costs nothing. The fields to watch:

| Field | Healthy value |
|---|---|
| `renderMode` | `batched` for small skeletons, `mesh` for large ones. |
| `drawCalls` | 1 or a shared batch. More means a blend mode, pages, a clip or an attached container. |
| `frameBytes` | 0 after a frame in which the skeleton rests. |
| `transformReplaces`, `tintRewrites` | Do not grow while the skeleton rests. |
| `instructionBuilds` | Grows once per change of the structure, not in every frame. |
| `templateBuilds` | Grows once, and again with each new skin list. |
| `skips` | Grows while the skeleton rests. |
| `clips`, `maskDraws` | 0 unless the rig clips. |
| `coveredSlots`, `tightRanges` | Above 0 once outlines work. |

`await hero.perf.report()` returns one row per decision of the runtime, each with `feature`, `value` and `reason`. The first rows are `perf`, `pacing`, `renderMode`, `instancing`, `motion`, `links`, `drawCalls`, `blend`, `pages` and `clipping`. Then come `tightMesh`, `occlusion`, `outlines`, `darkTint`, `physics`, `bake`, `constraints`, `bones`, `slots`, `vertices`, `uploads` and `layout`. A row about a rule also has `rule` and `docs`.

The report reads one instance. Its `motion` row names a parent that moved or faded, which is rule MARROW001 or MARROW002. It does not show what other parents cost. Read `transformReplaces`, `tintRewrites` and `frameBytes` for that.

`await hero.perf.memory()` returns `shared`, `baked`, `bakeBudget`, `instance`, `gpu`, `gpuBuffers` and `gpuTextures` in bytes. `gpuTextures` counts the page textures of the atlas: 4 bytes per pixel for every mip level. All instances of the asset share them, so count it once for each asset.

`hero.pacingStatus()` returns `rate`, `offscreen`, `hidden`, `size` and `reduced`: how often the skeleton updates now, and why.

`createProbe(hero)` of `pixi-marrow/perf` times the pose, geometry and event work of every update. `probe.read()` gives the totals, means and worst times, and `probe.stop()` ends it.

## Diagnose a scene

The entry `pixi-marrow/diagnose` reads every skeleton below a root as plain data. It names each cause of cost with a rule id, the path of the skeleton, the path of the cause, the numbers and the fix.

1. Add one line to the development build. The package registers nothing until this call.

   ```ts
   import { installDevtools } from 'pixi-marrow/diagnose';

   if (import.meta.env.DEV) installDevtools({ root: app.stage, renderer: app.renderer });
   ```

2. In the page, through the console or a browser tool, run `__PIXI_MARROW__.diagnose().hits`. That gives the causes that one look finds.
3. Run `const watching = __PIXI_MARROW__.watch()`. Let the scene play for about two seconds in the state that is slow, such as a spin.
4. Run `watching.report().hits`. It adds the causes that show over time, such as a parent that moves. Read the `warn` hits first.
5. Apply each `fix` to the display object that `cause` names. Open `docs` when the fix is not clear.
6. Run `watching.report()` again after some frames. Each report starts from the one before, so a fixed hit no longer shows.
7. Run `watching.stop()` when the watch is done. It removes the listeners of the watch.

| Member of a hit | Meaning |
|---|---|
| `id`, `slug`, `severity` | The rule, such as `MARROW001`, its short name, and `warn` or `info`. |
| `node`, `nodes` | The path of the skeleton, such as `stage/reels[2]/MarrowSpine`, and every skeleton that the hit covers. |
| `cause` | The path of the display object to change. |
| `cost`, `measured` | What grows, and the numbers behind the hit. |
| `message`, `fix`, `docs` | What the hook saw, what to change, and the address of the rule. |

More of the hook: `__PIXI_MARROW__.inspect()` returns each skeleton as plain data, and `instances()` lists their paths. `rules` holds the catalogue. `installDevtools({ warn: true, ticker: app.ticker })` prints each new hit once, every 120 ticks. Without `root`, the hook walks `globalThis.__PIXI_APP__.stage`, which a game sets for PixiJS DevTools.

When no code can run in the page, ask the user to save the value of `JSON.stringify(__PIXI_MARROW__.tree())` as `tree.json`. Then run `npx pixi-marrow diagnose tree.json`. That finds the causes of one look only.

The same work as functions, for a test or a tool:

```ts
import { diagnose, diagnoseTree, formatHit, inspect, serializeTree, watch } from 'pixi-marrow/diagnose';

const { skeletons, hits, scene } = diagnose(app.stage, { renderer: app.renderer });
const watching = watch(app.stage, { renderer: app.renderer }); // report() after some frames
const one = inspect(hero); // one skeleton as plain data: counts, render, cuts, frame, totals and more
const dump = serializeTree(app.stage, { renderer: app.renderer }); // JSON for diagnoseTree
for (const hit of diagnoseTree(dump).hits) console.log(formatHit(hit));
```

`watching.sample()` once per frame lets rule MARROW019 see the idle cache. `watching.stop()` removes its listeners.

## The rules

The ids are stable. `node_modules/pixi-marrow/perf-rules.json` holds them as data. When it differs from this table, the file wins. Each rule has an anchor: https://pixi-marrow.schmooky.dev/performance/rules/#marrow001.

| Id | Level | Found by | Cause | Fix |
|---|---|---|---|---|
| MARROW001 | warn | two looks | A display object above a batched skeleton moves | `isRenderGroup: true` on the container that moves, or `renderMode: 'mesh'` |
| MARROW002 | warn | two looks | The alpha or the tint above a batched skeleton changes | Fade a render group, fade slots, or `renderMode: 'mesh'` |
| MARROW003 | info | one look | An alpha or a blend mode above the skeleton stops occlusion and the idle image | Keep alpha 1 and blend mode `normal` while it rests |
| MARROW004 | warn | one look | Another display object draws between two batched skeletons | Skeletons in one container, other objects in a layer above or below |
| MARROW005 | warn | one look | A sorted container mixes skeletons with other display objects | One `zIndex` range for the skeletons, or a layer of their own |
| MARROW006 | info | one look | A blend mode splits the draws of a skeleton | Additive slots where the art allows, same blend modes next to each other |
| MARROW007 | warn | one look | More atlas pages than one draw can sample | Fewer pages, or one atlas for the skeletons of a layer |
| MARROW008 | warn | one look | The device samples fewer textures than the skeleton needs in a batch | Fewer pages than the device samples in one batch |
| MARROW009 | warn | one look | Many copies of a skeleton that is too large to batch | `skinning: 'gpu'` with `instancing: 'auto'`, or fewer vertices |
| MARROW010 | info | one look | A clipping attachment in the batched mode | Remove the clip in the editor, or keep the clipped slots few and small |
| MARROW011 | warn | one look | A clipping attachment in the mesh mode | Remove the clip, or `renderMode: 'batched'` for a small skeleton |
| MARROW012 | info | one look | A container attached to a slot | `follow` where the container can draw over or under the whole skeleton |
| MARROW013 | info | one look | A skeleton without dark colors draws before one with dark colors | Dark-tinted skeletons first in the layer, or in a layer of their own |
| MARROW014 | warn | two looks | Pixi builds the instructions of the render group again and again | Pool display objects and move them off the screen, or a render group per busy layer |
| MARROW015 | warn | one look or two | A skeleton that nobody sees still updates | `perf: 'balanced'` or `offscreen: 'pause'`, or no `update()` while hidden |
| MARROW016 | info | one look | The renderer turns the cuts of overdraw off | `roundPixels` and `antialias` off, or accept the overdraw |
| MARROW017 | warn | one look | A filter or a mask above the skeleton | On the smallest container that needs it, and removed when its effect ends |
| MARROW018 | warn | one look | A playing skeleton below a container with `cacheAsTexture` | Cache only containers at rest, or `idleCache: 'auto'` for one resting skeleton |
| MARROW019 | warn | two looks | The idle cache draws and drops its image again and again | `idleCache: 'off'` for a skeleton that does not rest for seconds |
| MARROW020 | info | one look | The asset has no outlines | `pixi-marrow outlines <atlas>` at build time, passed as `outlines` |
| MARROW021 | info | one look | A page texture blocks the cuts of overdraw | Pages at the size of the atlas, no mipmaps, no anisotropy, no repeat |
| MARROW022 | info | one look | Physics constraints run in every update | `hero.physics = 'none'` for small or far skeletons, or `lod: 'auto'` |
| MARROW023 | warn | two looks | The runtime builds the vertex layout again and again | Set skins once, and change one attachment with `hero.slot(name).attachment` |
| MARROW024 | info | one look | More mesh draws on WebGPU than the shared uniform buffer of Pixi holds | The batched mode for small skeletons, instancing for large ones |
| MARROW025 | warn | two looks | A Spine 4.3 track changes its animation faster than the mix | Let a mix end before the next change, or change with `mix: 0` |
| MARROW027 | warn | one look | A skeleton draws more than 256 images in a frame on the Canvas renderer | WebGL or WebGPU where the device has one. On Canvas, fewer skeletons with meshes at a time, or rigs of regions |

The catalogue has <!-- fact:rules.count -->26<!-- /fact --> rules, from <!-- fact:rules.first -->MARROW001<!-- /fact --> to <!-- fact:rules.last -->MARROW027<!-- /fact -->. Version 0.2.0 retired the id MARROW026, and it stays reserved.

## Other causes without a rule

- **The ticker.** A skeleton updates from `Ticker.shared` by default. Pass `ticker: app.ticker` so that a cap of the app reaches it.
- **Resolution.** At a `resolution` of 3 the GPU fills 9 times the pixels of resolution 1. Cap it, for example at 2, and use the `@0.5x` atlas variants on small screens.
- **Page memory.** A page takes width times height times 4 bytes on the GPU, and mipmaps add a third. WebP and AVIF make the download smaller, not the texture.
- **Context loss.** No skeleton draws while the browser holds the WebGL context back, and all draw again when it returns. The runtime does not watch a lost WebGPU device.

## Checklist before release

1. Skeletons are in containers of their own, with no text or sprite between them.
2. Each container that moves or fades with skeletons in it is a render group.
3. `stats.frameBytes` is 0 for a skeleton that rests, in each state of the game.
4. `stats.instructionBuilds` does not grow in every frame.
5. The skeletons of a scene use few atlas pages.
6. The build writes the outlines file, the game loads it, and the overdraw layer shows the cuts.
7. The renderer has no `antialias` and no `roundPixels`, unless the look needs them.
8. The resolution has a cap.
9. Skeletons that leave the screen stop, or the preset is `balanced` or `fast`.
10. A scene that ends destroys its instances and unloads its assets.
11. `diagnose(app.stage)` returns no rule that you did not accept.
12. The game ran on the weakest device that it supports.

## Not measured

The speed numbers of pixi-marrow come from one desktop machine, an Apple M4 in Chrome 157. The only phone measured is a Galaxy A05, for the idle cache. GPU skinning and instancing have no numbers for phones, and there is no budget per device class. Measure on the user's devices. The lab test at https://pixi-marrow.schmooky.dev/lab/how-many/ adds symbols until a device drops frames.
