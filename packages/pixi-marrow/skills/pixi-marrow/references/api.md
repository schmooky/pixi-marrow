# MarrowSpine API

The display object and its handles. The full reference is https://pixi-marrow.schmooky.dev/api/pixi-marrow/, and its Markdown twin is `/api/pixi-marrow.md`. In an installed package, `node_modules/pixi-marrow/dist/index.d.ts` holds every signature.

`MarrowSpine` is a Pixi `Container`. Move it, scale it, add it and remove it as any other display object. Its `isMarrowSpine` field is `true`, for code that walks a scene tree.

## Make one

| Call | Notes |
|---|---|
| `await MarrowSpine.load(options)` | Loads the skeleton, the atlas and the page images from URLs, and makes an instance. The instance holds the asset. |
| `MarrowSpine.from(options)` | Synchronous. Takes the aliases of files that Pixi `Assets` loaded after `registerMarrowAssets()`. |
| `new MarrowSpine(asset, options?)` | One more instance of a loaded `MarrowAsset`. |

All three take a type of names: `MarrowSpine.load<HeroNames>(...)`, `MarrowSpine.from<HeroNames>(...)`, `new MarrowSpine<HeroNames>(asset)`. Write that type with `npx pixi-marrow typegen`, see [assets.md](assets.md).

## Options of an instance

`MarrowSpineOptions`. `MarrowSpine.load` and `MarrowSpine.from` take them next to the load options of [assets.md](assets.md). A key that is no option throws `invalid-option`, and `closest` names the nearest option.

| Option | Values and default | What it does |
|---|---|---|
| `ticker` | A Pixi `Ticker`. Default `Ticker.shared` | Pass `app.ticker`, so that its `speed`, `maxFPS` and `stop()` reach the skeleton. |
| `autoUpdate` | `true` or `false`. Default `true` | With `false` the game calls `update(seconds)` itself. Use it in Node and with a clock of your own. |
| `label` | A string. Default `MarrowSpine:<asset name>` | The Pixi label. The paths of the diagnose hook show it, also in a minified build. |
| `renderMode` | `auto`, `batched`, `mesh`. Default `auto` | How the skeleton reaches the GPU. See [performance.md](performance.md). |
| `perf` | `exact`, `balanced`, `fast`, or `{ preset, ...settings }`. Default `exact` | A preset of the settings below. A setting given by name wins. |
| `offscreen`, `updateRate`, `lod` | See [performance.md](performance.md) | When the skeleton updates. |
| `bake`, `idleCache`, `tightMesh`, `occlusion`, `skinning`, `instancing` | See [performance.md](performance.md) | Each one trades memory, vertices or exactness for time. |

## Play

```ts
const win = hero.play('win', { mix: 0.2, speed: 1.5 });
hero.queue('idle', { loop: true });
const reason = await win.finished; // 'complete', 'interrupted', 'stopped' or 'destroyed'
hero.play('aim', { track: 1, additive: true, alpha: 0.5 });
hero.stop({ track: 1, mix: 0.2 });
```

`play(name, options?)` starts an animation now, in place of what the track holds. `queue(name, options?)` plays it after what the track holds, and at once on an empty track. Both return a `Track`. A name that the skeleton lacks throws `unknown-name` with `closest` and `validNames`.

| Option of `play` and `queue` | Default | Meaning |
|---|---|---|
| `track` | `0` | The track, a whole number from 0 to 1023. A higher track applies over the lower ones. |
| `loop` | `false` | Repeat until something else plays. |
| `mix` | The mix of the pair, else `defaultMix` | Seconds to blend from what played before. |
| `speed` | `1` | The official `timeScale` of the entry. A value below 0 throws: use `reverse`. |
| `alpha` | `1` | How much the track applies over the tracks below. |
| `additive` | `false` | The track adds its change from the setup pose. On 4.1 and 4.2, track 0 never adds. |
| `start`, `end` | The whole animation | Play only a part. A loop repeats that part. |
| `reverse` | `false` | Move the playhead backwards. |
| `shortestRotation` | `false` | The official field of the same name. |
| `eventThreshold` | `0` | How far into a mix out the event keys still fire. |
| `entry` | None | Any other field of the official `TrackEntry`, by its official name. |
| `delay` (only `queue`) | `0` | Above 0, seconds after the start of the animation before. At 0 or below, counts from its end, less the mix. |

The mix of a change comes from three places, and the most specific wins. `mix` of the call holds for that call. `hero.setMix(from, to, seconds)` holds for one pair. `hero.defaultMix` holds for every other pair, and it is 0 unless you set it.

`hero.stop(options?)` with no options clears every track. `{ track }` clears one. Without `mix`, the pose stays where the track left it. With `mix`, the track fades out to what the tracks below give, or to the setup pose.

`hero.timeScale` sets the speed of every track at once. A value that is no finite number, or is below 0, throws `invalid-option`.

`play`, `queue` and `stop` check each option before they change a track. So a call that throws leaves the tracks as they were. A `mix` below 0 throws, and a `delay` below 0 is valid.

## Track

| Member | Meaning |
|---|---|
| `animation` | The name of the animation. Read-only. |
| `track` | The index of the track. Read-only. |
| `loop`, `speed`, `alpha` | Read and write, as the options of `play`. |
| `additive` | Read-only. |
| `time` | The time of the playhead, the official `trackTime`. Read-only. |
| `finished` | A `Promise` of `'complete'`, `'interrupted'`, `'stopped'` or `'destroyed'`. It never rejects. |
| `stop({ mix? })` | Stops the whole track, with what is queued there. Does nothing once another animation took the place of this one. |
| `configure(fields)` | Sets fields of the official `TrackEntry` by their official names. |

`finished` resolves when an animation that does not loop reaches its end, or when it leaves the track for another reason. A loop resolves only when something else ends it. A replaced animation that reaches its end during its mix out resolves with `'complete'`.

The names of `entry` and `configure` depend on the Spine version. A 4.1 skeleton takes `attachmentThreshold` and `drawOrderThreshold`. A 4.2 or 4.3 skeleton takes `mixAttachmentThreshold` and `mixDrawOrderThreshold`. A name of another version throws `unsupported-feature` with the names of this one.

There is no `getCurrent(track)`, no `Track.duration` and no listener on one track. Keep the `Track` that `play` returned. `hero.info.animations` has the duration of each animation.

## Events

```ts
hero.on('event', (event, track) => {
    if (event.name === 'footstep') playSound(event.string, event.volume);
});
hero.on('complete', (track) => console.log(track.animation, 'reached its end'));
hero.once('start', (track) => console.log(track.animation, 'started'));
hero.off('complete');
```

| Event | Arguments | When |
|---|---|---|
| `start` | `(track)` | The animation starts to play. |
| `complete` | `(track)` | It reaches its end. A loop completes once per loop. |
| `interrupt` | `(track)` | Another animation replaces it, or `stop` with a mix fades it out. |
| `end` | `(track)` | It leaves the track, after its mix out. |
| `dispose` | `(track)` | The runtime drops it, after `end`. |
| `event` | `(event, track)` | The playhead passes an event key of the animator. |

The event comes first and the track second. The official runtime has the order the other way round. A `MarrowEvent` has `name`, `int`, `float`, `string`, `audioPath`, `volume`, `balance` and `time`. `audioPath` is `null` for an event without an audio file.

`stop()` without a mix reports `end` with no `interrupt`. `destroy()` reports nothing, and `finished` resolves with `'destroyed'`. An animation that mixes out fires no event key, unless its `eventThreshold` allows it.

The runtime emits the reports of an update after the update, so a listener can call `play`. An update that reports nothing allocates nothing. With the type of names, a listener gets the event names of the skeleton, and a wrong event name of the object does not compile.

## Names and facts

`hero.info` is a `SkeletonInfo`: `version`, `editorVersion`, `bones`, `slots`, `skins`, `events`, `constraints`, `animations`, `counts` and `features`. Each entry of `animations` has `name`, `duration`, `timelines`, `features` and `events`. `events` lists the event keys of the animation, each with `name` and `time` in seconds. `hero.asset.info` is the same object.

## Bones

`hero.bone(name)` returns a `Bone`, the same object at every call.

| Member | Meaning |
|---|---|
| `x`, `y`, `rotation`, `scaleX`, `scaleY` | The pose next to the parent bone, as the Spine editor shows it. Read and write. Rotation is in degrees. |
| `worldX`, `worldY`, `worldRotation` | The place in the skeleton at the current time of the tracks. Read-only. Y points down, as in Pixi. |
| `active` | False while no active skin lists the bone. Such a bone is not posed, and its world values are old. |
| `worldMatrix(out?)` | The world transform as a Pixi `Matrix`. |
| `localToWorld(point)`, `worldToLocal(point)` | A point next to the bone to the space of the skeleton, and back. |

A write takes effect with the next update, or now with `hero.update(0)`. It stays until an animation that keys the bone writes it again. A read of a hidden skeleton gives the pose at the current time of the tracks. The handle poses first when the ticker left the pose behind. The values are in skeleton units, in the space of the display object. `hero.toGlobal(...)` turns them into stage points.

## Slots

`hero.slot(name)` returns a `Slot`, the same object at every call. It has `name` and `bone`.

| Member | Meaning |
|---|---|
| `attachment` | The name of the attachment it shows, or `null`. A name that the skins lack throws with the names they have. |
| `tint` | The color as a Pixi tint, such as `0xff8080`. |
| `alpha` | From 0 to 1. |
| `darkTint` | The dark color, which the Spine editor calls Tint black. `null` for a slot without one. |

A write stays until an animation that keys the slot writes it again, or the slots return to their setup pose. The attachment name looks in the active skins first, then in the default skin.

## Skins

```ts
hero.skin = 'gold';
hero.skins = ['skin-base', 'hair/pink', 'clothes/hoodie-orange'];
hero.skins = []; // no skin
```

- `skins` takes a list, active as one skin. Where two skins hold an attachment under one slot and name, the later one wins.
- `skin` reads the one active skin, and `null` while several are active.
- A write of other skins also puts the slots into their setup pose. That resets the tints and attachments that slot handles wrote. The official `setSkin` leaves the slots as they are.
- A write of the skins that are active, in the same order, changes nothing.
- All instances of an asset share the combined skin of a list. Each new combination builds a new vertex layout, so set skins once and not in every frame.

## The setup pose

`hero.setupPose()` puts the bones and the slots into their setup pose. `setupPose('bones')` and `setupPose('slots')` reset one half. The tracks keep playing, so call `hero.stop()` first to hold the pose.

## Follow and attach

```ts
hero.addChild(flash);
hero.follow('gun', flash); // moves with the bone, draws where it is in the display list
hero.attach('placeholder', badge, { followAttachment: true, followColor: true });
hero.unfollow(flash);
hero.detach(badge);
```

| | `follow(bone, container)` | `attach(slot, container, options?)` |
|---|---|---|
| Where it draws | Where it is in the display list, so over or under the whole skeleton | At the place of the slot in the draw order, between the slots |
| What it takes | Position, rotation, scale and skew of the bone | The transform of the bone of the slot, and the alpha of the slot |
| Cost | No draw call | One more draw call per attached slot, plus the draw calls of the container |
| Ends with | `unfollow(container)` | `detach(container)` |

- Add a followed container with `hero.addChild` first. A container that is no child gets a warning, once.
- A slot holds one container. It shows on an empty slot too, which is what a placeholder slot is for.
- `followAttachment: true` hides the container while the slot shows no attachment. `followColor: true` tints it with the color of the slot.
- A clipping attachment does not clip an attached container. An attached container also stops instancing for its skeleton. See rule MARROW012.
- A container that follows a bone or sits on a slot already throws `invalid-option`, also when another skeleton holds it. Call `unfollow` or `detach` first.
- The skeleton itself and a parent of it throw `invalid-option` in `follow` and `attach`.
- An attached container that the game gives another parent, or removes, is detached. `hero.destroy({ children: true })` destroys the attached containers too.
- `hero.removeChildren()` removes what the game added. The children that draw the skeleton stay. Their labels start with `marrow-`.

## Physics

| Member | Meaning |
|---|---|
| `physics` | The official mode: `update` (default), `pose`, `reset` or `none`. |
| `resetPhysics()` | The next update starts the physics again from the pose of the animations. Call it after a jump. |
| `physicsTranslate(x, y)` | Tells physics that the skeleton moved, in skeleton units. |
| `physicsRotate(x, y, degrees)` | Tells physics that the skeleton turned around a point. |

Physics does not follow the Pixi position by itself. A skeleton moved 20 pixels on the stage moved `20 / scale` skeleton units. An update of more than 10 seconds resets the physics. A skeleton with physics constraints simulates until a step changes nothing, so it does not rest before that.

## Updates and the ticker

- By default a skeleton updates from `Ticker.shared` in every frame. `ticker` names another one, and `hero.ticker` reads it.
- `hero.autoUpdate = false` takes it off the ticker. Then `hero.update(seconds)` moves it. A value that is no finite number, or is below 0, throws.
- `hero.update(0)` poses and draws at once. Use it after `setupPose()`, after a bone write, or before you read the bounds.
- The ticker places no vertex for a skeleton that Pixi does not draw. That is one with no parent, with `visible` or `renderable` false, or an alpha of 0 up the chain. Its tracks, events and `finished` go on.
- An `update` that the game calls itself poses and draws a hidden skeleton too. Only `offscreen: 'pause'`, `offscreen: 'throttle'` and a number as `updateRate` hold it back. `update(0)` always poses and draws.

## What it costs

`hero.stats`, `await hero.perf.report()`, `await hero.perf.memory()`, `hero.perfSettings` and `hero.pacingStatus()`. `hero.renderMode` can change at run time and takes effect with the next update. See [performance.md](performance.md).

## Destroy

`hero.destroy()` frees the instance. After it, `play`, `queue`, `stop`, `bone`, `slot` and the other calls that change it throw `destroyed`. So do the setters of `timeScale`, `defaultMix`, `physics` and `renderMode`. `update`, `unfollow`, `detach` and a second `destroy` do nothing. A `Bone` or a `Slot` that the game kept reads and writes the last pose, and nothing draws it. Who unloads the asset is in [assets.md](assets.md).

## Errors

The package throws one type, `MarrowError`. [debug-and-errors.md](debug-and-errors.md) lists the codes and the console warnings.
