<div align="center">

# pixi-marrow

**A fast Spine runtime for [PixiJS v8](https://pixijs.com/).**
Spine 4.1, 4.2 and 4.3 in one package, on WebGL2, WebGPU, WebGL1 and Canvas. Its own pose core matches
the official runtimes to the bit. Many skeletons share one draw call, and a skeleton at rest
costs close to nothing.

[![npm version](https://img.shields.io/npm/v/pixi-marrow?color=cb3837&logo=npm)](https://www.npmjs.com/package/pixi-marrow)
[![npm downloads](https://img.shields.io/npm/dm/pixi-marrow?color=cb3837&logo=npm)](https://www.npmjs.com/package/pixi-marrow)
[![CI](https://github.com/schmooky/pixi-marrow/actions/workflows/ci.yml/badge.svg)](https://github.com/schmooky/pixi-marrow/actions/workflows/ci.yml)
[![Spine 4.1 to 4.3](https://img.shields.io/badge/Spine-4.1%20%7C%204.2%20%7C%204.3-f06529)](https://esotericsoftware.com/spine-versioning)
[![PixiJS v8](https://img.shields.io/badge/PixiJS-v8-e91e63)](https://pixijs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Licence: Spine Runtimes License](https://img.shields.io/badge/licence-Spine%20Runtimes%20License-blue)](LICENSE)

[Docs](https://pixi-marrow.schmooky.dev) |
[Getting started](https://pixi-marrow.schmooky.dev/start/) |
[Playground](https://pixi-marrow.schmooky.dev/playground/) |
[Lab](https://pixi-marrow.schmooky.dev/lab/) |
[Benchmarks](https://pixi-marrow.schmooky.dev/benchmarks/) |
[API](https://pixi-marrow.schmooky.dev/api/) |
[FAQ](https://pixi-marrow.schmooky.dev/faq/) |
[llms.txt](https://pixi-marrow.schmooky.dev/llms.txt)

<img src=".github/media/hero.webp" alt="Five reels of the slot game Bzzz spin, land and show a line win. Every symbol is a Spine skeleton drawn by pixi-marrow" width="720">

<sub>The reels of the slot game Bzzz. <a href="https://pixi-reels.schmooky.dev">pixi-reels</a> spins them, and pixi-marrow draws every symbol.</sub>

</div>

---

<!-- facts:status -->
Version 1.0.0-rc.1, published as `pixi-marrow`. Before 1.0, a minor version can change an API. Skeletons of Spine 4.1, 4.2 and 4.3 load, play and draw in PixiJS v8 with every constraint solved: IK, transform, path, physics and sliders. The poses equal the official cores to the bit, and the picture matches the official Pixi runtime. Small skeletons share draw calls, and a skeleton at rest costs close to nothing.
<!-- /facts:status -->

## Contents

- [Why pixi-marrow](#why-pixi-marrow)
- [Install](#install)
- [AI agent skill](#ai-agent-skill)
- [Quick start](#quick-start)
- [Gallery](#gallery)
- [Benchmarks](#benchmarks)
- [The API on one screen](#the-api-on-one-screen)
- [Recipes](#recipes)
- [Many skeletons, few draw calls](#many-skeletons-few-draw-calls)
- [Why is it slow](#why-is-it-slow)
- [With pixi-reels](#with-pixi-reels)
- [Coming from spine-pixi-v8](#coming-from-spine-pixi-v8)
- [Entry points](#entry-points)
- [What pixi-marrow does not do](#what-pixi-marrow-does-not-do)
- [Contributors](#contributors)
- [Work on it](#work-on-it)
- [Licence](#licence)

## Why pixi-marrow

- **One runtime for three Spine versions.** Exports of Spine 4.1, 4.2 and 4.3 load from one package, also mixed in one scene. The loader reads the version of each file.
- **Poses equal to the official cores, to the bit.** A parity suite runs scripts of calls on every official example rig. After each update, the pose must equal that of the `spine-core` of the file's own version.
- **Fewer draw calls.** 200 instances of a small rig draw in one call. A slot that adds its color stays in the batch of the normal slots.
- **Less CPU time in a frame.** 200 playing instances took 0.23 to 0.77 times the CPU time of `spine-pixi-v8` on one Apple M4.
- **Rest costs close to nothing.** A skeleton whose animation ended runs no timeline, places no vertex and uploads nothing to the GPU. In the run of [Benchmarks](#benchmarks), 200 skeletons at rest took 0.03 to 0.09 ms of CPU time a frame.
- **A small API.** `hero.play('run', { loop: true })`, `await track.finished`, and the names of your rig as a type from `pixi-marrow typegen`.
- **It tells you why a frame is slow.** `perf.report()`, debug overlays and <!-- fact:rules.count -->26<!-- /fact --> performance rules with stable ids, as plain data for people and for agents.
- **Each cost is opt-in.** Baking, GPU skinning, instancing, tight meshes, level of detail and the idle cache are off by default. The docs name the cost of each.

## Install

```bash
npm install pixi-marrow pixi.js
# or
pnpm add pixi-marrow pixi.js
```

It needs pixi.js <!-- fact:floor.pixiShort -->8.23<!-- /fact --> or later. The package is ESM only, and it loads some of its code on demand, so a game needs a bundler. Its types need TypeScript <!-- fact:floor.typescript -->5.4<!-- /fact --> or later.

[Versions and support](https://pixi-marrow.schmooky.dev/policy/) says what a version number promises, and which versions of pixi.js, Spine, TypeScript and Node the package supports.

The debug overlays draw with [pixi-silk](https://pixi-silk.schmooky.dev), an optional peer. Install it only where you import `pixi-marrow/debug`:

```bash
pnpm add -D pixi-silk
```

## AI agent skill

[`packages/pixi-marrow/skills/pixi-marrow`](packages/pixi-marrow/skills/pixi-marrow/SKILL.md) is an agent skill. It teaches a coding agent to load, play and free skeletons, and maps 46 everyday asks to the API. It also shows the agent how to find why a scene with skeletons is slow, and how to move code from the official runtime. When pixi-marrow lacks something, the agent says so and offers to open an issue or a pull request here.

| Reference | What the agent reads there |
|---|---|
| [`api.md`](packages/pixi-marrow/skills/pixi-marrow/references/api.md) | Play, queue, mix, tracks, events, skins, slots, bones, follow, attach, physics and destroy |
| [`assets.md`](packages/pixi-marrow/skills/pixi-marrow/references/assets.md) | The ways to load, who owns an asset, Pixi Assets, AssetPack, outlines, `typegen` |
| [`performance.md`](packages/pixi-marrow/skills/pixi-marrow/references/performance.md) | What ends a batch, render groups, presets and their costs, the diagnose hook, all <!-- fact:rules.count -->26<!-- /fact --> rules |
| [`debug-and-errors.md`](packages/pixi-marrow/skills/pixi-marrow/references/debug-and-errors.md) | `MarrowError` codes, console warnings, `MarrowDebug` layers, tests in Node |
| [`migrate.md`](packages/pixi-marrow/skills/pixi-marrow/references/migrate.md) | Every call of spine-pixi-v8 and pixi-spine, and what is not there |
| [`reels.md`](packages/pixi-marrow/skills/pixi-marrow/references/reels.md) | Spine symbols in pixi-reels, and what a spin costs |
| [`contributing-upstream.md`](packages/pixi-marrow/skills/pixi-marrow/references/contributing-upstream.md) | A bug report, a feature request or a pull request for this repo |

The skill is plain Markdown in the open [Agent Skills](https://agentskills.io) format. Claude Code, Codex, Cursor, Gemini CLI, Copilot and other agents that read `SKILL.md` files can use it. Install it with the [skills](https://skills.sh) CLI, which finds your agents and puts the skill where each one looks:

```bash
npx skills add schmooky/pixi-marrow              # this project, pick your agents
npx skills add schmooky/pixi-marrow -g           # every project on this machine
npx skills add schmooky/pixi-marrow -a claude-code -y
npx skills update                                # the latest version, later
```

The skill also ships inside the npm package, in the same version as the code. After `npm install pixi-marrow` it is in `node_modules/pixi-marrow/skills/`, next to `node_modules/pixi-marrow/AGENTS.md`, the guide for agents that use the package.

Agents without skill support can read the docs as text. [llms.txt](https://pixi-marrow.schmooky.dev/llms.txt) lists the pages, and [llms-full.txt](https://pixi-marrow.schmooky.dev/llms-full.txt) holds all of them in one file. Each docs page also has a Markdown twin: `/guide/play.md` for `/guide/play/`.

## Quick start

```ts
import { Application } from 'pixi.js';
import { MarrowSpine } from 'pixi-marrow';

const app = new Application();

await app.init({ resizeTo: window });
document.body.append(app.canvas);

const hero = await MarrowSpine.load({ skeleton: 'hero.skel', atlas: 'hero.atlas' });

app.stage.addChild(hero);
hero.play('run', { loop: true });
```

`MarrowSpine.load` loads the skeleton, the atlas and the page images. The skeleton then updates itself from the Pixi ticker. [Getting started](https://pixi-marrow.schmooky.dev/start/) goes further, and the [Playground](https://pixi-marrow.schmooky.dev/playground/) plays your own Spine files in the browser.

## Gallery

Each clip is a live preview of the docs site, recorded in Chrome. Open a page to change its controls and read the code that draws it.

<table>
  <tr>
    <td width="50%" align="center">
      <a href="https://pixi-marrow.schmooky.dev/how/anatomy/"><img src=".github/media/anatomy.webp" alt="The outline of each region and the triangles of each mesh over the playing bee, then its bones" width="100%"></a><br>
      <b><a href="https://pixi-marrow.schmooky.dev/how/anatomy/">Anatomy of a skeleton</a></b><br>
      <sub>The regions and meshes of the bee while it plays, then the bones that move them.</sub>
    </td>
    <td width="50%" align="center">
      <a href="https://pixi-marrow.schmooky.dev/how/vertices/"><img src=".github/media/vertices.webp" alt="The triangles and weighted vertices of the head and a wing of the bee, next to their place on the atlas page" width="100%"></a><br>
      <b><a href="https://pixi-marrow.schmooky.dev/how/vertices/">Vertices and weights</a></b><br>
      <sub>The triangles of one attachment, the bones a vertex follows, and its pixels on the atlas page.</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://pixi-marrow.schmooky.dev/how/animation/"><img src=".github/media/timeline.webp" alt="A dope sheet of the win animation of the bee with a moving time line" width="100%"></a><br>
      <b><a href="https://pixi-marrow.schmooky.dev/how/animation/">Animation as a dope sheet</a></b><br>
      <sub>Each key of an animation, colored by what it changes, while the bee plays it.</sub>
    </td>
    <td align="center">
      <a href="https://pixi-marrow.schmooky.dev/how/pose/"><img src=".github/media/pose.webp" alt="One bone of the bee turns, and the bones below it turn with it" width="100%"></a><br>
      <b><a href="https://pixi-marrow.schmooky.dev/how/pose/">Local and world transforms</a></b><br>
      <sub>One bone turns, and every bone below it follows.</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://pixi-marrow.schmooky.dev/debug/"><img src=".github/media/debug.webp" alt="Bones, region boxes and mesh triangles over the bee, then the overdraw layer" width="100%"></a><br>
      <b><a href="https://pixi-marrow.schmooky.dev/debug/">Debug overlays</a></b><br>
      <sub>Bones, regions, mesh triangles and overdraw from <code>pixi-marrow/debug</code>.</sub>
    </td>
    <td align="center">
      <a href="https://pixi-marrow.schmooky.dev/bones-and-placeholders/"><img src=".github/media/placeholders.webp" alt="A gradient ring drawn with pixi-silk sits inside the bee and moves with it" width="100%"></a><br>
      <b><a href="https://pixi-marrow.schmooky.dev/bones-and-placeholders/">Bones and placeholders</a></b><br>
      <sub>Any Pixi container inside the draw order of a skeleton, carried by a bone.</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://pixi-marrow.schmooky.dev/how/fast/"><img src=".github/media/rest.webp" alt="A grid of 60 slot symbols at rest, a few of them play a win animation" width="100%"></a><br>
      <b><a href="https://pixi-marrow.schmooky.dev/how/fast/">Skeletons at rest</a></b><br>
      <sub>60 symbols, five wins a second. A symbol at rest places no vertex and uploads nothing.</sub>
    </td>
    <td align="center">
      <a href="https://pixi-marrow.schmooky.dev/guide/play/"><img src=".github/media/play.webp" alt="The bee mixes from idle into win, then into landing and back to idle" width="100%"></a><br>
      <b><a href="https://pixi-marrow.schmooky.dev/guide/play/">Play and mix</a></b><br>
      <sub>The runtime mixes from one animation into the next.</sub>
    </td>
  </tr>
</table>

The symbols are the rigs of the slot game Bzzz, in this repository with the leave of the owner of the game. They are not under the licence of the code. See [their notes](fixtures/bzzz/README.md).

## Benchmarks

200 instances of five official Spine example rigs, on one Apple M4 in Chrome 157, PixiJS 8.23.0, WebGL2. The run is from 15 November 2026, on pixi-marrow 0.1.0-next.1.

| | pixi-marrow | spine-pixi-v8 |
|---|---|---|
| CPU time of a frame, skeletons that play | 0.65 to 6.13 ms | 1.24 to 19.4 ms |
| CPU time of a frame, skeletons at rest | 0.03 to 0.09 ms | 0.61 to 19.3 ms |
| Upload of a frame, skeletons at rest | 0 KB | 206 to 3,385 KB |
| Draw calls, 200 instances of coin-pro | 1 | 400 |
| Draw calls, 200 instances of tank-pro | 401 | 485 to 491 |
| Draw calls, 200 instances of a rig without a clip | 1 | 1 |

The `update` call of pixi-marrow alone is slower on four of the five rigs, because pixi-marrow places its vertices there. The CPU time of the whole frame is the fair comparison. No phone ran this bench. [Benchmarks](https://pixi-marrow.schmooky.dev/benchmarks/) has the method and every row, also the rows where pixi-marrow is slower. [Compare runtimes](https://pixi-marrow.schmooky.dev/compare/spine-pixi-v8/) puts pixi-marrow, spine-pixi-v8 and pixi-spine side by side. The [Lab](https://pixi-marrow.schmooky.dev/lab/) measures pixi-marrow on the device that opens it.

## The API on one screen

```ts
const hero = await MarrowSpine.load({ skeleton, atlas });  // load files and make a display object
const track = hero.play('win', { track: 0, speed: 1.5 });  // play on a track, mix from what played
hero.queue('idle', { loop: true, delay: 0.5 });            // play after what the track holds
const end = await track.finished;                          // why it ended, such as 'complete'
hero.on('event', (event, track) => {});                    // the events that the animation keys
hero.setMix('idle', 'win', 0.3);                           // mix times, also hero.defaultMix
hero.skins = ['skin-base', 'hair/pink'];                   // several skins active as one
hero.slot('weapon').attachment = 'axe';                    // attachment, tint, alpha and dark tint
hero.bone('head').rotation += 15;                          // read and write a bone
hero.follow('gun', flash);                                 // a container that moves with a bone
hero.attach('placeholder', symbol);                        // a container inside the draw order
hero.physics = 'pose';                                     // the official physics modes
hero.stop();                                               // end every track
hero.setupPose();                                          // back to the setup pose
console.table(await hero.perf.report());                   // what the runtime decided, and why
hero.destroy();                                            // also unloads the asset with its last user
```

The [API reference](https://pixi-marrow.schmooky.dev/api/) lists every export. A `MarrowError` has a `code`, a `fix` and the valid names, so a typo in an animation name tells you the names the rig has.

## Recipes

### Wait for an animation

```ts
const reason = await hero.play('win').finished;

if (reason === 'complete') hero.play('idle', { loop: true });
```

`finished` resolves with the reason: `complete`, `interrupted`, `stopped` or `destroyed`. It never rejects.

### Pixi Assets and AssetPack

```ts
import { Assets } from 'pixi.js';
import { MarrowSpine, registerMarrowAssets } from 'pixi-marrow';

registerMarrowAssets();
await Assets.load(['hero.skel', 'hero.atlas']);

const hero = MarrowSpine.from({ skeleton: 'hero.skel', atlas: 'hero.atlas' });
```

`registerMarrowAssets` teaches Pixi `Assets` to load `.skel`, Spine `.json` and `.atlas` files. Call it once, before the first load. Aliases, manifests and bundles then load them too, as AssetPack writes them. An atlas named like `hero@0.5x.webp.atlas` counts as resolution 0.5 in WebP. Do not register another Spine runtime in the same game: both claim the same file extensions.

`MarrowSpine.load` and `MarrowAsset.load` reject with a `MarrowError`, also for a wrong option. Pixi wraps what fails inside `Assets.load`: that promise rejects with a plain `Error`. Its message holds the text of the `MarrowError`, and it has no `code`.

### Typed names

```bash
npx pixi-marrow typegen hero.skel --out hero.names.ts
```

```ts
import type { HeroNames } from './hero.names';

const hero = await MarrowSpine.load<HeroNames>({ skeleton: 'hero.skel', atlas: 'hero.atlas' });

hero.play('rnu'); // does not compile: the rig has no animation of that name
```

### Bones and placeholders

```ts
const head = hero.bone('head');

head.rotation += 15;
hero.follow('gun', flash);
hero.attach('placeholder', symbol);
```

`bone` gives a handle to the pose of a bone. `follow` moves a container with a bone. `attach` draws a container at the place of a slot in the draw order, between the parts of the skeleton. Each attached slot costs one more draw call, plus the draw calls of the container.

### Skins and slots

```ts
hero.skins = ['skin-base', 'hair/pink', 'clothes/hoodie-orange'];

const weapon = hero.slot('weapon');

weapon.attachment = 'axe';
weapon.tint = 0xff8080;
```

`skins` makes a list of skins active as one. Where two skins hold an attachment under one slot and name, the later one wins. A write of other skins also puts the slots into their setup pose, which the official `setSkin` does not do.

### Tracks, physics and the ticker

```ts
hero.play('aim', { track: 1, additive: true, alpha: 0.5 });
hero.physics = 'pose';
hero.physicsTranslate(dx, dy);

const boss = await MarrowSpine.load({ skeleton: 'boss.skel', atlas: 'boss.atlas', ticker: app.ticker });
```

`entry` and `track.configure` take any field of the official `TrackEntry` by its official name. Physics does not follow the Pixi position by itself: tell it with `physicsTranslate` and `physicsRotate`. Pass `app.ticker`, so that its `speed`, `maxFPS` and `stop()` reach the skeleton.

### Destroy and unload

`MarrowSpine.load` gives its hold on the asset to the display object. So `hero.destroy()` also unloads the skeleton and its page images when no other holder is left. Each `MarrowAsset.load` is one owner, and `asset.destroy()` ends it. The runtime never unloads an image that the game loaded through Pixi `Assets` itself. [Assets](https://pixi-marrow.schmooky.dev/guide/assets/) explains who owns what.

## Many skeletons, few draw calls

Skeletons of up to <!-- fact:batch.autoVertices -->1024<!-- /fact --> vertices share draw calls: 200 instances of a small rig draw in one call. It needs no option. A Pixi object between two skeletons in draw order ends a batch, so keep skeletons next to each other in the display list.

A batch samples up to <!-- fact:batch.pages -->16<!-- /fact --> atlas pages, and fewer on a device that samples fewer textures. A slot that adds stays in the batch of the normal slots. A slot that multiplies or screens ends a batch.

```ts
import { Container } from 'pixi.js';

const reel = new Container({ isRenderGroup: true });

reel.addChild(hero);
reel.y += 12;
```

A parent that moves or fades makes the runtime place and upload the vertices of every batched skeleton below it again. A parent with `isRenderGroup: true` moves and fades on the GPU, so the skeletons below it rest. [Rule MARROW001](https://pixi-marrow.schmooky.dev/performance/rules/#marrow001) is the parent that moves, and [MARROW002](https://pixi-marrow.schmooky.dev/performance/rules/#marrow002) is the parent that fades.

```ts
const coin = await MarrowSpine.load({ skeleton: 'coin.skel', atlas: 'coin.atlas', perf: 'balanced' });
const fan = await MarrowSpine.load({ skeleton: 'fan.skel', atlas: 'fan.atlas', perf: 'fast', updateRate: 24 });
```

`perf` is `exact` by default. The presets `balanced` and `fast` set when a skeleton off the screen updates. `fast` also updates a batched skeleton <!-- fact:presets.fast.updateRate -->30<!-- /fact --> times a second. What costs memory, vertices or draw calls is in no preset: `bake`, `tightMesh`, `idleCache`, `lod`, `instancing` and `skinning: 'gpu'`. Set each by name where it is worth its cost. [Performance](https://pixi-marrow.schmooky.dev/performance/) says what each one costs, and on which devices.

## Why is it slow

```ts
console.table(await hero.perf.report());
console.log(hero.stats.transformReplaces, hero.stats.tintRewrites, hero.stats.frameBytes);
```

The report lists what the runtime decided for this instance and why: draw calls, blend ranges, tight meshes, covered slots, clipping, physics and more. `stats` counts what the view did. `createProbe(hero)` from `pixi-marrow/perf` times the pose, geometry and event work of every update.

For a whole scene, `pixi-marrow/diagnose` reads every skeleton of a Pixi tree as plain data. It names each cause of cost with a rule id and a docs address:

```ts
import { installDevtools } from 'pixi-marrow/diagnose';

installDevtools({ root: app.stage, renderer: app.renderer });
// in the console: const watching = __PIXI_MARROW__.watch(), then watching.report() after two seconds
// when the watch is done: watching.stop()
```

The [performance rules](https://pixi-marrow.schmooky.dev/performance/rules/) have one anchor for each rule id, such as `#marrow001`, and `pixi-marrow/perf-rules.json` holds them as data. Without code in the page, `npx pixi-marrow diagnose tree.json` reads a saved tree.

### Debug overlays

```ts
import { MarrowDebug } from 'pixi-marrow/debug';

const debug = new MarrowDebug(hero, { layers: { meshTriangles: true, overdraw: true } });
```

`MarrowDebug` draws bones, region and mesh shapes, bounding boxes, clipping, paths, points, event names and overdraw over a skeleton. The `overdraw` layer adds a color for every triangle, so the bright parts are where the GPU paints a pixel many times.

### Less overdraw

```bash
npx pixi-marrow outlines hero.atlas
```

The command writes the outlines of the atlas regions to `hero.outlines.json` at build time. Pass that file as `outlines` in the load options. A skeleton then draws no region without a visible pixel, and skips a slot behind the opaque part of a later slot. The picture stays the same, bit for bit. The command line tool needs Node <!-- fact:floor.node -->24<!-- /fact --> or later.

## With pixi-reels

From its version 5, [pixi-reels](https://pixi-reels.schmooky.dev) draws its Spine symbols with pixi-marrow, on its `pixi-reels/spine` subpath. The reels at the top of this page are the [reels example](https://pixi-marrow.schmooky.dev/reels/) of the docs. A symbol plays `blur_in` while its reel spins, `landing` when it stops and `win` on a line win.

pixi-reels places each symbol of a spinning reel again in every frame. In the batched mode, each skeleton on a spinning reel then places and uploads its vertices in every frame, also at rest. A render group on the reel container does not change that, because the symbols move inside it. `StaticSpinSymbol` of pixi-reels shows a snapshot of a symbol while its reel spins, and the skeleton waits. The [agent skill](packages/pixi-marrow/skills/pixi-marrow/references/reels.md) has the setup.

## Coming from spine-pixi-v8

pixi-marrow is not a drop-in replacement for `@esotericsoftware/spine-pixi-v8`. The Spine files stay as they are. The import, the load and the calls on `spine.state` and `spine.skeleton` change.

| spine-pixi-v8 | pixi-marrow |
|---|---|
| `Spine.from({ skeleton, atlas })` | `registerMarrowAssets()` once, then `MarrowSpine.from({ skeleton, atlas })` |
| `state.setAnimation(0, 'idle', true)` | `hero.play('idle', { loop: true })` |
| `state.addAnimation(0, 'win', false, 0)` | `hero.queue('win')` |
| `state.addListener({ complete })` | `hero.on('complete', (track) => {})` or `await track.finished` |
| `skeleton.setSkinByName('gold')` | `hero.skin = 'gold'` |
| `skeleton.findBone('head')` | `hero.bone('head')` |
| `spine.addSlotObject(slot, container)` | `hero.attach(slot, container)` |
| `entry.timeScale = 1.5` | `hero.play('win', { speed: 1.5 })` |

[Migrate](https://pixi-marrow.schmooky.dev/migrate/) maps every call, from spine-pixi-v8 and from pixi-spine, and lists what is not there.

## Entry points

<!-- facts:entry-points -->
| Import | Holds |
|---|---|
| `pixi-marrow` | `MarrowSpine`, the display object, with `MarrowAsset`, `Track` and `MarrowError`. Needs `pixi.js`. |
| `pixi-marrow/core` | `importSkeleton`, `importAtlas`, `createPoseEngine`, the geometry functions, `describeSkeleton` and the model types. No Pixi. Runs in Node. |
| `pixi-marrow/optimize` | `generateNames`, `buildAtlasOutlines`, `decodePng` and the `pixi-marrow` command line tool (`info`, `typegen`, `outlines`, `rules`, `diagnose`). Runs in Node. |
| `pixi-marrow/debug` | `MarrowDebug`: overlays of bones, attachment shapes, bounding boxes, clipping, paths, points, events and overdraw over a `MarrowSpine`. Draws with the optional peer `pixi-silk`. |
| `pixi-marrow/bake` | `bakeAnimation` and `bakeAnimations`: animations sampled at a fixed rate, at build time in Node or in a game. `encodeBakedClips`, `decodeBakedClips` and `addBakedClips` hand the clips to an asset. No Pixi. |
| `pixi-marrow/diagnose` | `diagnose`, `watch`, `inspect`, `serializeTree`, `diagnoseTree` and `installDevtools`. They read every skeleton of a Pixi scene tree as plain data. They name each cause of cost with a rule id and a docs address. For coding agents and PixiJS DevTools. |
| `pixi-marrow/perf-rules.json` | The catalogue of the performance rules as JSON: id, pattern, cost, fix and docs address of each. |
| `pixi-marrow/perf` | `createProbe`: times the pose, geometry and event work of every update of one `MarrowSpine` and counts what the renderer did. For benchmarks and profiling. |
<!-- /facts:entry-points -->

Peer dependencies:

- `pixi.js` ^<!-- fact:floor.pixi -->8.23.0<!-- /fact -->
- `pixi-silk` ^<!-- fact:floor.pixiSilk -->1.0.1<!-- /fact --> (optional, only for `pixi-marrow/debug`)

## What pixi-marrow does not do

pixi-marrow plays and draws Spine skeletons. These stay with the official runtime, or with your game:

- `spine.skeleton`, `spine.state` and the other `spine-core` objects. The API is its own.
- Skins that the game builds from single attachments. `skins` combines whole skins of the file.
- Constraints that the game reads or changes at run time, and hit tests against bounding boxes.
- On WebGL1, `skinning: 'gpu'` and instancing draw no skeleton. On the Canvas renderer, skeletons share no draw call.
- Spine 4.0 and earlier. Export such a project again from a newer Spine editor.
- A single-file build. The package is ES modules that load on demand.
- Alpha from an additive slot on a transparent target. The colors equal those of the official runtime, and the alpha channel does not. [Migrate](https://pixi-marrow.schmooky.dev/migrate/#additive-slots-on-a-transparent-target) shows where that matters.
- Checks on Safari, on Firefox and on phones. Every check of the project runs in Chrome on a desktop.

[Migrate](https://pixi-marrow.schmooky.dev/migrate/#what-is-not-there) has the full list.

## Contributors

Thanks to everyone who has written code, docs and fixes for pixi-marrow.

<table>
  <tr>
    <td align="center" valign="top" width="120"><a href="https://github.com/schmooky"><img src="https://avatars.githubusercontent.com/u/39442692?v=4" width="72" alt="schmooky"><br><sub><b>schmooky</b></sub></a><br><sub>code, design, docs, maintenance</sub></td>
    <td align="center" valign="top" width="120"><a href="https://github.com/igaming-bulochka"><img src="https://avatars.githubusercontent.com/u/279965791?v=4" width="72" alt="igaming-bulochka"><br><sub><b>igaming-bulochka</b></sub></a><br><sub>code, docs</sub></td>
  </tr>
</table>

## Work on it

Work on the repo needs Node <!-- fact:floor.nodeRepo -->24<!-- /fact --> or later and pnpm 10. A game that uses the package needs no pnpm: the command line tool runs on Node <!-- fact:floor.node -->24<!-- /fact --> or later.

```bash
pnpm install
pnpm check        # every gate that needs no browser
pnpm test         # unit tests and the parity suite
pnpm site:dev     # the docs site, with its live previews
pnpm parity:ref   # one line per fixture: the poses the official cores give
```

The parity suite runs on the official Spine example exports. `pnpm fixtures` downloads them into `fixtures/.cache`, and the repo does not hold them. Your own rigs go into `fixtures/local/`: a `.json` or `.skel` file with its `.atlas` next to it. The suite includes them.

[CONTRIBUTING.md](CONTRIBUTING.md) says how to set up and what a pull request must pass. [AGENTS.md](AGENTS.md) explains the layout and the rules for people and agents who work on the repo. The design and its history are in [docs/DESIGN.md](docs/DESIGN.md). [docs/OWNER-CHECKLIST.md](docs/OWNER-CHECKLIST.md) lists the steps of a release that only the owner can do. The clips in this README come from the live previews of the docs, recorded by [tools/readme-media](tools/readme-media/README.md).

## Licence

The Spine Runtimes License, in [LICENSE](LICENSE). The pose core of pixi-marrow is a port of the official Spine Runtimes, so pixi-marrow is a derivative work of them.

Each user of pixi-marrow needs their own Spine Editor licence, as for the official runtimes. A copy of pixi-marrow in any form must include the licence and its copyright notice.

The licence does not cover the rigs in `fixtures/bzzz`. See [their notes](fixtures/bzzz/README.md).
