# Migrate from spine-pixi-v8 or pixi-spine

Docs: https://pixi-marrow.schmooky.dev/migrate/ and `/compare/spine-pixi-v8/`.

pixi-marrow is not a drop-in replacement for `@esotericsoftware/spine-pixi-v8` or for pixi-spine. The Spine files stay as they are. The import, the load and each call on `spine.state` and `spine.skeleton` change.

## Before you start

1. **The Spine version of the files.** pixi-marrow plays exports of Spine 4.1, 4.2 and 4.3. Export older projects again from a newer editor.
2. **The PixiJS version.** pixi-marrow needs PixiJS <!-- fact:floor.pixiShort -->8.23<!-- /fact --> or later. A game on pixi-spine is on PixiJS v7 or older, so it moves to v8 first.
3. **The renderer.** pixi-marrow draws on WebGL2, WebGPU, WebGL1 and Canvas. On the Canvas renderer skeletons share no draw call, and `stats.renderMode` is `canvas`.
4. **What the code uses.** Read [What is not there](#what-is-not-there). When the game needs one of those, stay with the official runtime, or ask the user.

Find the calls that change:

```bash
grep -rnE "spine-pixi-v8|pixi-spine|\.state\.|\.skeleton\.|addSlotObject|removeSlotObject|SpineDebugRenderer|boundsProvider|darkTint|scale:" src
```

## Install

```bash
npm uninstall @esotericsoftware/spine-pixi-v8
npm install pixi-marrow pixi.js
```

Register one Spine runtime per game. Both claim the same file extensions in Pixi `Assets`. The official runtime registers its loaders when a file imports it. pixi-marrow registers nothing at import: `registerMarrowAssets()` does it, once.

## Load

Before:

```ts
import { Assets } from 'pixi.js';
import { Spine } from '@esotericsoftware/spine-pixi-v8';

await Assets.load(['coin.skel', 'coin.atlas']);
const coin = Spine.from({ skeleton: 'coin.skel', atlas: 'coin.atlas', scale: 0.5 });
```

After:

```ts
import { Assets } from 'pixi.js';
import { MarrowSpine, registerMarrowAssets } from 'pixi-marrow';

registerMarrowAssets(); // once, before the first Spine file loads through Assets
await Assets.load(['coin.skel', 'coin.atlas']);
const coin = MarrowSpine.from({ skeleton: 'coin.skel', atlas: 'coin.atlas' });
coin.scale.set(0.5); // the size is that of a Pixi object, not a load option
```

Manifests, bundles and the files of AssetPack load as before. Without Pixi `Assets`, `await MarrowSpine.load({ skeleton, atlas })` takes URLs and needs no registration.

## Play and events

```ts
// state.setAnimation(0, 'idle', true)
hero.play('idle', { loop: true });
// state.setAnimation(1, 'blink', false)
hero.play('blink', { track: 1 });
// state.addAnimation(0, 'idle', true, 0.5)
hero.queue('idle', { loop: true, delay: 0.5 });
// state.setEmptyAnimation(1, 0.2)
hero.stop({ track: 1, mix: 0.2 });

// entry.timeScale, entry.mixDuration, entry.animationStart, entry.animationEnd
const win = hero.play('win', { speed: 1.5, mix: 0.1, start: 0.2, end: 1.1 });
win.configure({ trackEnd: 2 }); // any other field of TrackEntry, by its official name

// state.addListener({ complete: (entry) => ..., event: (entry, event) => ... })
hero.on('complete', (track) => console.log(track.animation, track.track));
hero.on('event', (event, track) => console.log(event.name, event.string, track.animation));
```

- `play` takes the name first. The track and the loop are options. The default track is 0, and the default is no loop.
- In the `event` listener the event comes first and the track second. The official order is `(entry, event)`. Swap the arguments.
- The event fields are `name`, `int`, `float`, `string`, `volume`, `balance` and `time`. The official `event.data.name` and `event.stringValue` are `event.name` and `event.string`.
- To know the time of an event key before it fires, read `hero.info.animations`. Each animation has `events`, with the `name` and `time` of each key. The official runtime gives the same times in the `EventTimeline` of the animation.
- There is no listener on one entry. Compare `track` in the listener, or `await win.finished`.

## The mapping table

| spine-pixi-v8 or pixi-spine | pixi-marrow |
|---|---|
| `Spine.from({ skeleton, atlas })` | `MarrowSpine.from({ skeleton, atlas })`, after `registerMarrowAssets()` |
| `scale` in `Spine.from` | `hero.scale.set(...)` |
| `darkTint` in `Spine.from` | No option. A slot with a dark color draws with it |
| `state.setAnimation(track, name, loop)` | `hero.play(name, { track, loop })` |
| `state.addAnimation(track, name, loop, delay)` | `hero.queue(name, { track, loop, delay })` |
| `state.setEmptyAnimation(track, mix)` | `hero.stop({ track, mix })` |
| `state.clearTrack(track)` | `hero.stop({ track })` |
| `state.clearTracks()` | `hero.stop()` |
| `state.addListener({ complete })` | `hero.on('complete', (track) => ...)` |
| `state.addListener({ event })` | `hero.on('event', (event, track) => ...)` |
| `state.timeScale` | `hero.timeScale` |
| `state.data.defaultMix` | `hero.defaultMix` |
| `state.data.setMix(from, to, seconds)` | `hero.setMix(from, to, seconds)` |
| `entry.timeScale` | `speed` in the options, and `track.speed` |
| `entry.mixDuration` | `mix` in the options |
| `entry.animationStart`, `entry.animationEnd` | `start` and `end` in the options |
| `entry.alpha`, `entry.loop`, `entry.reverse` | `alpha`, `loop` and `reverse` in the options |
| `entry.trackTime` | `track.time` |
| Other fields of `TrackEntry` | `entry: { ... }` in the options, or `track.configure({ ... })` |
| `skeleton.setSkinByName(name)` in 4.2, `skeleton.setSkin(name)` in 4.3 | `hero.skin = name` |
| A `Skin` with `addSkin` | `hero.skins = [...]` |
| `skeleton.setToSetupPose()` in 4.2, `skeleton.setupPose()` in 4.3 | `hero.setupPose()` |
| `skeleton.setSlotsToSetupPose()`, `skeleton.setBonesToSetupPose()` | `hero.setupPose('slots')`, `hero.setupPose('bones')` |
| `skeleton.findBone(name)` | `hero.bone(name)` |
| `skeleton.findSlot(name)` | `hero.slot(name)` |
| `skeleton.setAttachment(slot, name)` | `hero.slot(slot).attachment = name` |
| `skeleton.physicsTranslate`, `skeleton.physicsRotate` | `hero.physicsTranslate`, `hero.physicsRotate` |
| `spine.addSlotObject(slot, container)` | `hero.attach(slot, container)` |
| `followAttachmentTimeline`, `followSlotColor` | `followAttachment`, `followColor` |
| `spine.removeSlotObject(container)` | `hero.detach(container)` |
| `spine.autoUpdate`, `spine.ticker`, `spine.update(seconds)` | The same names. `hero.ticker` has no setter: pass `ticker` in the options |
| `spine.debug = new SpineDebugRenderer()` | `new MarrowDebug(hero)` from `pixi-marrow/debug` |
| `spine.destroy()` | `hero.destroy()` |

The 4.3 names `setSkin`, `setupPoseSlots` and `setupPose` map to the same calls as their 4.2 names.

## What behaves differently

- **Each option goes through a check.** A key that is no option throws `invalid-option` with the closest name. A `scale`, `darkTint` or `boundsProvider` left in the code fails at once, with the fix in the message.
- **Each name goes through a check.** An animation, skin, bone or slot that the skeleton lacks throws `unknown-name` with the closest name.
- **A new skin resets the slots.** `hero.skin` and `hero.skins` put the slots into their setup pose. Write the skins first, then the slots.
- **`bone` and `slot` return handles**, not `spine-core` objects. A bone handle reads and writes the pose next to its parent, and reads the place in the skeleton.
- **`finished` tells why.** `await track.finished` gives `'complete'`, `'interrupted'`, `'stopped'` or `'destroyed'`. It never rejects.
- **After `destroy()`, calls throw** `destroyed`.
- **A hidden skeleton is not posed on the ticker.** Its time, events and `finished` go on. A render that shows it poses it first. A call of `update` poses, unless `offscreen` or a number as `updateRate` holds it back. `update(0)` always poses.
- **Physics does not follow the Pixi position.** Tell it with `physicsTranslate` and `physicsRotate`.
- **Assets have owners.** The last `destroy()` of an instance from `MarrowSpine.load` unloads the asset. See [assets.md](assets.md).
- **`getBounds()` measures what the skeleton draws.** There are no bounds providers.
- **An additive slot adds no alpha.** On an opaque target the picture equals the official one. On a transparent target the alpha differs: a canvas with `backgroundAlpha: 0`, a filter, `cacheAsTexture`, a `RenderTexture` or pixels read back. The docs page `/migrate/#additive-slots-on-a-transparent-target` shows each case. `hero.info.features` holds `'additiveBlend'` for a skeleton with such slots.

## What is not there

pixi-marrow has no call for these. Say so to the user, and use the stand-in when one fits.

| Official feature | Stand-in |
|---|---|
| `spine.skeleton`, `spine.state` and other `spine-core` objects | The calls of the table above |
| A `Skin` built from single attachments | `hero.skins` combines whole skins of the file. Ask the animator for a skin per part, or `attach` a Pixi object to a slot |
| Constraints that the game reads or changes at run time | `hero.info.constraints` lists their names and types. No write |
| A listener on one entry | Compare `track` in the listener, or `await track.finished` |
| `getCurrent(track)` | Keep the `Track` that `play` returned |
| The duration on a track | `hero.info.animations` holds the duration of each animation |
| A setter on the time of a track | `track.configure({ trackTime: seconds })`. `track.time` reads it |
| A read of a point attachment | `hero.bone(name).localToWorld(point)`, with the data of the attachment from `hero.asset.model` |
| Progress of a load, or a way to stop it | `MarrowSpine.load` has neither. `Assets.load` of Pixi takes a progress callback |
| A change of `updateRate`, `offscreen`, `idleCache` or another performance option after the constructor | A new instance. Only `renderMode` and `autoUpdate` have setters |
| Alpha from an additive slot on a transparent target | None. An opaque background below the skeleton makes the pictures equal |
| Bounds providers | `getBounds()`. For a stable box, measure the setup pose once. See [assets.md](assets.md) |
| `skeletonBounds` for hit tests on bounding box attachments | A Pixi `hitArea`, or a container on a bone with `follow` |
| `allowMissingRegions` | Fix the atlas. A missing region throws `invalid-data` |
| `beforeUpdateWorldTransforms`, `afterUpdateWorldTransforms` | None inside an update. A write through `hero.bone(name)` takes effect with the next update, until an animation that keys the bone writes it again |
| Spine 4.0 and older | Export again from Spine 4.1 or newer |
| A single-file build | None. The package is ES modules that load on demand |
| PixiJS before <!-- fact:floor.pixiShort -->8.23<!-- /fact --> | Update Pixi to <!-- fact:floor.pixiShort -->8.23<!-- /fact --> or later |

When the gap blocks the game, follow the ladder in [SKILL.md](../SKILL.md#when-the-library-lacks-something).

## From pixi-spine

pixi-spine is for PixiJS v5 to v7 and Spine 3.7 to 4.1. So the move is three moves at once:

1. Move the game to PixiJS v8, with the migration guide of PixiJS.
2. Export the Spine projects again as 4.1, 4.2 or 4.3, when they are older than 4.1.
3. Change the calls. pixi-spine also plays through `spine.state.setAnimation(...)`, so the table above holds.

## Check the result

1. Run the game with the browser console open. An option or a name that did not migrate throws a `MarrowError` with its fix.
2. Run `npx tsc --noEmit`. With `typegen` types, a wrong name is a compile error.
3. Read `hero.stats.drawCalls` and `await hero.perf.report()` in the scene.
4. Compare the picture with the old build. The pixel check of the repo compares pixi-marrow with the official runtime on its example rigs.
