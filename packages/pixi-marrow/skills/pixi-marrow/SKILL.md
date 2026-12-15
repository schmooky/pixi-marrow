---
name: pixi-marrow
description: "Load, play and tune Spine 4.1, 4.2 and 4.3 skeletons in PixiJS v8 with pixi-marrow (MarrowSpine, MarrowAsset, Track), and find why a scene with skeletons is slow. Covers loading with Pixi Assets and AssetPack, play, queue, mix, tracks, events, skins, slots, bones, follow and attach, physics, typed names, render modes, batching, render groups, perf presets, outlines, baking, the diagnose hook and the performance rules with their MARROW ids, migration from spine-pixi-v8 and pixi-spine, and Spine symbols in pixi-reels. Triggers on: Spine, skeleton, .skel, .atlas, Spine .json export, MarrowSpine, MarrowAsset, registerMarrowAssets, pixi-marrow, spine-pixi-v8, @esotericsoftware/spine-pixi-v8, pixi-spine, spine.state, setAnimation, addAnimation, skin, slot, bone, attachment, placeholder, Spine physics, draw calls, batching, isRenderGroup, overdraw, AssetPack, __PIXI_MARROW__, MARROW001, a slow scene with Spine, Spine slot symbols."
metadata:
  homepage: https://pixi-marrow.schmooky.dev
  repository: https://github.com/schmooky/pixi-marrow
---

# pixi-marrow

pixi-marrow is a Spine runtime for PixiJS v8 with its own pose core. It plays exports of Spine 4.1, 4.2 and 4.3 on WebGL2, WebGPU and WebGL1.
**The defaults are exact. A skeleton looks and moves as in the official runtime, and every option with a cost is opt-in.**

Your job with this skill: ship Spine code that plays what the animator made, at the lowest cost the scene allows. Use the documented API, the house rules below, and a number from the runtime as proof.

## When to use this skill

- The code imports `pixi-marrow`, or a PixiJS v8 game must show a Spine skeleton.
- The task names `MarrowSpine`, `MarrowAsset`, `registerMarrowAssets`, or a `.skel`, `.json` or `.atlas` export.
- A scene with skeletons has too many draw calls, drops frames or takes too much memory.
- A game moves from `@esotericsoftware/spine-pixi-v8` or from `pixi-spine`.
- A slot game draws Spine symbols with `pixi-reels/spine`.

pixi-marrow does not cover the Spine editor, exports of Spine 4.0 or older or PixiJS v7. Say so when a task needs one of them. On the Canvas renderer of Pixi a skeleton draws in the canvas mode. It shares no draw call there, and a mesh that bends costs one image for each triangle. Its code loads on demand, so load it on the loading screen with `preloadMarrowCode(['canvas'])`, or the first frames show no skeleton.

## Workflow for any pixi-marrow task

1. **Check the version.** Run `npm ls pixi-marrow pixi.js`. This skill is for pixi-marrow <!-- fact:version.short -->1.0.0-rc.0<!-- /fact --> on pixi.js <!-- fact:floor.pixiShort -->8.23<!-- /fact --> or later. <!-- fact:version.promise -->Before 1.0, a minor version can change an API.<!-- /fact --> Read the `CHANGELOG.md` of a package with another version.
2. **Find the ask in the [goal map](#goal-map).** It names the call and the docs page. Read the page, or its Markdown twin, before you write code.
3. **Check every signature.** Grep the installed types: `node_modules/pixi-marrow/dist/index.d.ts`, and `dist/diagnose.d.ts`, `dist/bake.d.ts`, `dist/debug.d.ts`, `dist/core.d.ts`. `node_modules/pixi-marrow/AGENTS.md` is the short guide of the package. Inside the pixi-marrow repo, read `packages/pixi-marrow/src/` and `packages/pixi-marrow/api.md`. Never write an API from memory.
4. **Write it to the [house rules](#house-rules).**
5. **Prove it.** Read `hero.stats`, `await hero.perf.report()` or the hits of the diagnose hook. A canvas is opaque to you, and these numbers are how you see it. If you could not run the code, say so.
6. **If the library cannot do it,** follow [When the library lacks something](#when-the-library-lacks-something). Never hide a workaround.

Docs for agents, all under https://pixi-marrow.schmooky.dev:

- Each docs page has a Markdown twin: `/guide/play.md` is the twin of `/guide/play/`.
- `/llms.txt` lists the pages, and `/llms-full.txt` holds all of them in one file.
- `/api/pixi-marrow/` is the API reference of the root import. Each entry point has a page, such as `/api/diagnose/`, and a `.md` twin.
- `/performance/rules/` has one anchor per rule id, such as `#marrow001`. `/perf-rules.json` holds the rules as data.

## Mental model

```
MarrowAsset              loaded once per skeleton file: model, atlas, page textures, pose code
  new MarrowSpine(asset) one per copy on the screen: a Pixi Container with its own pose and tracks
    play / queue / stop  return a Track: speed, alpha, finished
    bone(name)           a handle on one bone: local pose to write, place in the skeleton to read
    slot(name)           a handle on one slot: attachment, tint, alpha, darkTint
    skin / skins         the active skins, combined in order
    stats, perf          what this instance costs, and why
render: batched (the default for small skeletons, which share draw calls) or mesh (large rigs)
```

| Import | Holds |
|---|---|
| `pixi-marrow` | `MarrowSpine`, `MarrowAsset`, `Track`, `MarrowError`, `registerMarrowAssets` |
| `pixi-marrow/diagnose` | `installDevtools`, `diagnose`, `watch`, `inspect`, `serializeTree`, `diagnoseTree` |
| `pixi-marrow/debug` | `MarrowDebug`, the overlays. Needs the optional peer `pixi-silk` |
| `pixi-marrow/bake` | `bakeAnimations`, `encodeBakedClips`, `decodeBakedClips`, `addBakedClips`, `setBakeBudget` |
| `pixi-marrow/perf` | `createProbe`, which times the updates of one skeleton |
| `pixi-marrow/core` | `importSkeleton`, `importAtlas`, `describeSkeleton` and the pose engines. No Pixi, runs in Node |
| `pixi-marrow/optimize` | `generateNames`, `buildAtlasOutlines` and the `pixi-marrow` command line tool |
| `pixi-marrow/perf-rules.json` | The performance rules as data |

## Setup

```bash
npm install pixi-marrow pixi.js
```

The package is ESM only and loads code on demand. So a game needs a bundler with code splitting on, such as Vite. The command line tool needs Node <!-- fact:floor.node -->24<!-- /fact --> or later. The types need TypeScript <!-- fact:floor.typescript -->5.4<!-- /fact --> or later.

```ts
import { Application } from 'pixi.js';
import { MarrowSpine } from 'pixi-marrow';

const app = new Application();
await app.init({ resizeTo: window });
document.body.append(app.canvas);

// the page images load from next to the atlas
const hero = await MarrowSpine.load({ skeleton: 'hero.skel', atlas: 'hero.atlas', ticker: app.ticker });
app.stage.addChild(hero);
hero.position.set(app.screen.width / 2, app.screen.height * 0.8);
hero.play('idle', { loop: true });
```

With Pixi `Assets`, a manifest or AssetPack:

```ts
import { Assets } from 'pixi.js';
import { MarrowSpine, registerMarrowAssets } from 'pixi-marrow';

registerMarrowAssets(); // once, before the first Spine file loads through Assets
await Assets.load(['hero.skel', 'hero.atlas']);
const hero = MarrowSpine.from({ skeleton: 'hero.skel', atlas: 'hero.atlas', ticker: app.ticker });
```

Names that TypeScript checks:

```bash
npx pixi-marrow typegen hero.skel --out hero.names.ts --name HeroNames
```

```ts
import type { HeroNames } from './hero.names';

const hero = await MarrowSpine.load<HeroNames>({ skeleton: 'hero.skel', atlas: 'hero.atlas' });
hero.play('wim'); // a compile error: the skeleton has no animation "wim"
```

## Goal map

A docs page is at `https://pixi-marrow.schmooky.dev/<page>/`, and its Markdown at `https://pixi-marrow.schmooky.dev/<page>.md`.

### Load and place

| Ask | Call | Page |
|---|---|---|
| Show a skeleton | `await MarrowSpine.load({ skeleton, atlas })`, then `app.stage.addChild(hero)` | `start` |
| Many copies of one skeleton | `MarrowAsset.load` once, `new MarrowSpine(asset)` per copy | `guide/assets` |
| Load with a manifest, a bundle or AssetPack | `registerMarrowAssets()`, `Assets.load`, `MarrowSpine.from({ skeleton, atlas })` | `guide/assets` |
| Free what a scene loaded | `hero.destroy()`, `asset.destroy()` per `MarrowAsset.load`, `Assets.unload` | `guide/assets` |
| Reuse instances in a pool | `removeFromParent()`, `stop()`, `setupPose()` before reuse | `guide/assets` |
| Fit a skeleton into a box | Measure the setup pose once with `update(0)` and `getLocalBounds()`, then `scale.set` | `guide/size` |
| List the animations and their lengths | `hero.info.animations`, or `npx pixi-marrow info hero.skel` | `guide/play` |
| Names that compile | `npx pixi-marrow typegen`, then `MarrowSpine.load<HeroNames>` | `guide/play` |
| Use WebGPU | `preference: 'webgpu'` in `app.init` | `webgpu` |

### Play

| Ask | Call | Page |
|---|---|---|
| Loop an animation | `hero.play('idle', { loop: true })` | `guide/play` |
| Play once, then go on | `if ((await hero.play('win').finished) === 'complete') ...` | `guide/play` |
| Hold a pose | A 0-second animation, or one that does not loop: it holds its last frame | `guide/play` |
| Faster, slower, a part, backwards | `speed`, `start`, `end`, `reverse` in the options, `track.speed`, `hero.timeScale` | `guide/play` |
| Pause one skeleton | `hero.autoUpdate = false`, or `hero.timeScale = 0` | `guide/play` |
| Stop, or fade a track out | `hero.stop()`, `hero.stop({ track: 1, mix: 0.2 })` | `guide/play` |
| Play B after A | `hero.play('landing')`, then `hero.queue('idle', { loop: true })` | `guide/mix` |
| Blend into the next animation | `mix` in the options, `hero.setMix(from, to, seconds)`, `hero.defaultMix` | `guide/mix` |
| An overlay over the base animation | `hero.play('aim', { track: 1, alpha: 0.5 })` or `additive: true` | `guide/mix` |
| Set any official `TrackEntry` field | `entry: { mixDrawOrderThreshold: 0.5 }` in the options, or `track.configure(...)` | `guide/mix`, and `migrate` for the calls |
| React to a key of the animator | `hero.on('event', (event, track) => ...)` | `guide/events` |
| Know when a track starts, loops or ends | `hero.on('start')`, `'complete'`, `'interrupt'`, `'end'`, `'dispose'` | `guide/events` |
| Pose now, not at the next frame | `hero.update(0)` | `performance` |

### Skins, slots and bones

| Ask | Call | Page |
|---|---|---|
| Change the skin | `hero.skin = 'gold'` | `skins-and-slots` |
| Combine skins | `hero.skins = ['body', 'hair/pink', 'hat']` | `skins-and-slots` |
| Swap or hide one attachment | `hero.slot('weapon').attachment = 'axe'`, or `null` | `skins-and-slots` |
| Tint or fade one slot | `slot.tint`, `slot.alpha`, `slot.darkTint` | `skins-and-slots` |
| Back to the setup pose | `hero.stop()`, then `hero.setupPose()`, `'bones'` or `'slots'` | `skins-and-slots` |
| Where a bone is on the stage | `hero.toGlobal({ x: bone.worldX, y: bone.worldY })` | `guide/size` |
| A point on a bone, such as a muzzle | `hero.bone('gun').localToWorld({ x: 120, y: 0 })` | `skins-and-slots` |
| Turn a bone from code | `hero.bone('head').rotation += 15` | `bones-and-placeholders` |
| A Pixi object that moves with a bone | `hero.addChild(flash)`, then `hero.follow('gun', flash)` | `bones-and-placeholders` |
| A Pixi object between two slots | `hero.attach('placeholder', badge, { followAttachment: true })` | `bones-and-placeholders` |
| Physics that follows a move | `hero.physicsTranslate(dx / hero.scale.x, dy / hero.scale.y)` | `guide/size` |
| Physics off, or a reset | `hero.physics = 'none'`, `hero.resetPhysics()` | `good-to-know` |

### Cost and debugging

| Ask | Call | Page |
|---|---|---|
| Find why a scene is slow | `installDevtools(...)`, then `__PIXI_MARROW__.watch()` and `report()` | `performance/rules` |
| What one skeleton costs | `hero.stats`, `await hero.perf.report()`, `await hero.perf.memory()` | `performance` |
| Move or fade many skeletons cheaply | Put them in `new Container({ isRenderGroup: true })` and move that | `performance/caveats` |
| Fewer draw calls | Skeletons next to each other, no sprite between them, few atlas pages | `performance/caveats` |
| Skeletons off the screen cost less | `perf: 'balanced'` or `'fast'`, or `offscreen` and `updateRate` | `performance` |
| Many copies of a large rig | `renderMode: 'mesh'`, `skinning: 'gpu'`, `instancing: 'auto'` | `performance` |
| Less overdraw | `npx pixi-marrow outlines hero.atlas`, the `outlines` option, `tightMesh: 'on'` | `performance` |
| Bake animations at build time | `bakeAnimations`, `encodeBakedClips`, then `addBakedClips` in the game | `performance` |
| See bones, shapes and overdraw | `new MarrowDebug(hero, { layers: { overdraw: true } })` | `debug` |
| Handle an error | `error instanceof MarrowError`, then `code`, `fix`, `closest` | `warnings` |
| Spine symbols on slot reels | `SpineReelSymbol` and `SpinePool` from `pixi-reels/spine` | `references/reels.md`, and the page `reels` |
| Port code from spine-pixi-v8 or pixi-spine | The mapping table of the page | `migrate` |

## House rules

Good pixi-marrow code:

- **Loads once and shows many times.** One asset per skeleton file, one `new MarrowSpine(asset)` per copy. Loads of the same files share one asset.
- **Waits on `finished` and on events, never on timers.** A `setTimeout` of the length of an animation breaks with a mix, a speed, a `timeScale` or a hidden skeleton.
- **Reads the value of `finished`.** It is `'complete'`, `'interrupted'`, `'stopped'` or `'destroyed'`. A sequence goes on after `'complete'` only. The promise never rejects.
- **Adds no performance option without a measurement.** Every option with a cost is off by default. Add one when a rule hit or a number asks for it.
- **Keeps skeletons together.** Skeletons go into one container, and texts, frames and effects into a layer above or below it.
- **Moves and fades groups of skeletons through a render group.** Give the container that moves or fades `isRenderGroup: true`. Do not make each skeleton a render group.
- **Tears down.** `hero.destroy()` on unmount. `asset.destroy()` once for each `MarrowAsset.load`. `Assets.unload` for files that Pixi `Assets` loaded.
- **Has types.** Names from `typegen`, and `Track`, `TrackEnd`, `MarrowEvent`, `MarrowSpineOptions` from `pixi-marrow`. No `any`.
- **Uses the public handles.** `bone`, `slot`, `skins`, `follow` and `attach`. Not `hero.engine`, which is not stable, and no private field.
- **Reads errors by their fields.** `error.code`, `error.fix`, `error.closest`, `error.validNames` and `error.docs`. Never parse the message.

## Common mistakes

| Mistake | What happens | Do this |
|---|---|---|
| `MarrowSpine.from` before `registerMarrowAssets()` | It throws `not-registered` | Call `registerMarrowAssets()` once, before the first Spine load through `Assets` |
| Two Spine runtimes in one game | Both claim `.skel`, `.json` and `.atlas` in `Assets` | Remove every import of the official runtime: it registers its loaders at import |
| `scale`, `darkTint` or `boundsProvider` as load options | It throws `invalid-option` with the fix | Scale the display object. Leave `darkTint` out |
| `spine.state.setAnimation(...)`, `spine.skeleton` | There are no such objects | `hero.play`, `hero.queue`, `hero.bone`, `hero.slot`, see `references/migrate.md` |
| A slot write, then a skin write | The skin write puts the slots into their setup pose | Set the skins first, then write the slots |
| A pooled instance shows its old pose | An instance keeps its last pose | `stop()` and `setupPose()` when it goes back into the pool |
| `stop()` to go back to the setup pose | Without a mix the pose stays as the track left it | `stop({ mix: 0.2 })` fades out, or `stop()` and then `setupPose()` |
| Moving a skeleton with physics | Physics does not follow the Pixi position | `physicsTranslate` with the move in skeleton units |
| A fade tween on the parent of many skeletons | Each frame rewrites every vertex color: rule MARROW002 | Fade a render group, or tint it, or fade slots |
| A sprite or a text between two skeletons | The batch ends there: rule MARROW004 | Move the other objects into a layer of their own |
| `skinning: 'gpu'` on a small skeleton | No effect in the batched mode, and a warning | Add `renderMode: 'mesh'`, or leave it out |
| `skinning: 'gpu'` or `instancing` on WebGL1 | The skeleton draws nothing | Set `skinning: 'cpu'` when `app.renderer.context.webGLVersion` is 1 |
| `follow` on a container that is no child | A warning, and the container stands elsewhere | `hero.addChild(container)` first |
| A layout that measures bounds in every frame | The animation shrinks away or jitters | Measure the setup pose once per asset |
| An additive animation on track 0 of a 4.1 or 4.2 rig | Track 0 never adds there | Play it on track 1 or higher |
| A 4.3 track changed faster than its mix, again and again | Each update costs more: rule MARROW025 | Let the mix end first, or change with `mix: 0` |
| The default ticker while the app caps `app.ticker` | The cap does not reach the skeleton | `ticker: app.ticker` in the options |

## When the library lacks something

Work down this ladder, and tell the user which rung you landed on.

1. **It probably exists.** Search the docs, the FAQ, the `.d.ts` files and `references/api.md` first. Often missed: `track.configure`, the `entry` option, `hero.info`, `setupPose('slots')`, `slot.darkTint`, `bone.localToWorld`, `attach` with `followAttachment`, `update(0)`, `pacingStatus()`, `MarrowAsset.fromData` and `pixi-marrow/core`.
2. **Use what Pixi and pixi-marrow give.** Many gaps have a plain stand-in:
   - No `getCurrent(track)`: keep the `Track` that `play` returned.
   - No `Track.duration`: read `hero.info.animations`.
   - No setter on `track.time`: `track.configure({ trackTime: seconds })`.
   - No listener on one track entry: compare `track` in the listener, or await `finished`.
   - No bounds provider: `getBounds()`, or the box of the setup pose measured once.
   - No hit test on bounding box attachments: a `hitArea` on the container.
   - No skin built from single attachments in code: `attach` a Pixi object to a slot.
3. **A workaround, labelled as one.** The last resort is `hero.engine`, a private field, or a patch of a prototype. Put it in one small module, with a comment that says what it works around and why. Tell the user that it can break in a minor version or in a patch. `hero.engine` is experimental, and a private field has no promise. The docs page `/policy/` says what that means.
4. **A real gap: take it upstream.** Say plainly what the library lacks and why the workaround is fragile. Then offer the user both of these:
   - **A feature request**, which you can draft: https://github.com/schmooky/pixi-marrow/issues/new?template=feature.yml
   - **A bug report** when the runtime differs from the official one: https://github.com/schmooky/pixi-marrow/issues/new?template=bug.yml
   - **A pull request** with the change, prepared in a fork as [references/contributing-upstream.md](references/contributing-upstream.md) says.

   Open an issue or a pull request only after the user says yes. Both are public and speak for the user. Meanwhile ship the cleanest workaround from rung 3, so that the user is not blocked.

## Verify, do not guess

- **An error:** read `code`, `fix`, `closest` and `validNames` of the `MarrowError`. See [references/debug-and-errors.md](references/debug-and-errors.md).
- **One skeleton:** `hero.stats` costs nothing to read. `await hero.perf.report()` gives each decision of the runtime with its reason.
- **A scene:** `installDevtools({ root: app.stage, renderer: app.renderer })` from `pixi-marrow/diagnose`, then `__PIXI_MARROW__.watch()` and `report().hits` in the page. See [references/performance.md](references/performance.md).
- **The picture:** `MarrowDebug` from `pixi-marrow/debug` draws bones, shapes and overdraw over a skeleton.
- **Logic, without a browser:** `new MarrowSpine(asset, { autoUpdate: false })` runs in Node, and `update(seconds)` moves it.

## References

Read only what the task needs:

- [references/api.md](references/api.md): the display object, its options, play, queue, mix, tracks, events, bones, slots, skins, follow, attach, physics, the ticker and destroy
- [references/assets.md](references/assets.md): the ways to load, ownership and unload, Pixi `Assets`, AssetPack, atlas resolutions, outlines, `typegen` and the command line tool
- [references/performance.md](references/performance.md): batching, render groups, presets, every setting with its cost, stats, the perf report, the diagnose workflow and the 26 rules
- [references/debug-and-errors.md](references/debug-and-errors.md): `MarrowError` codes, console warnings, debug overlays, a symptom table and tests in Node
- [references/migrate.md](references/migrate.md): from `@esotericsoftware/spine-pixi-v8` and `pixi-spine`, call by call, and what is not there
- [references/reels.md](references/reels.md): pixi-marrow inside pixi-reels, and what a spin costs
- [references/contributing-upstream.md](references/contributing-upstream.md): report a gap, or open a pull request at github.com/schmooky/pixi-marrow
