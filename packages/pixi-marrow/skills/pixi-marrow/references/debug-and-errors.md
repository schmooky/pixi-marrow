# Errors, warnings, overlays and tests

Docs: https://pixi-marrow.schmooky.dev/warnings/ and `/debug/`.

pixi-marrow never fails without a word. It throws a `MarrowError` when a call cannot do its work. It writes a console warning when a call works, but something is probably not what you want.

## MarrowError

```ts
import { MarrowError } from 'pixi-marrow';

try {
    hero.play('wim');
} catch (error) {
    if (!(error instanceof MarrowError)) throw error;
    console.log(error.code); // 'unknown-name'
    console.log(error.closest); // 'win'
    console.log(error.validNames); // every animation of the skeleton
    console.log(error.fix); // what to change
}
```

The message has the form `[pixi-marrow:<code>] <cause> <fix>`. Branch on `code` and show `fix`. Never parse the message.

| Field | What it holds |
|---|---|
| `code` | Why the call threw. The codes are stable. |
| `fix` | What to change so that the call works. |
| `validNames` | The values that the call takes, when the error is about a name. Empty otherwise. |
| `closest` | The accepted value closest to the one that the call got. |
| `docs` | The address of a docs page about the error, when it has one. |

## The codes

| Code | Thrown for | Usual fix |
|---|---|---|
| `invalid-data` | A damaged file, or an HTML page in place of a file. An atlas without a region that the skeleton uses. Outlines of another atlas. Two-color keys on a slot without Tint black | Export again, check the URL, or run `pixi-marrow outlines` again |
| `unsupported-version` | An export that is not of Spine 4.1, 4.2 or 4.3 | Export it again from Spine 4.1, 4.2 or 4.3 |
| `unsupported-feature` | An entry field of another Spine version, more bones or slots than the model holds, a skin that cannot bake | Use the field of that version, split the rig, or play without baking |
| `unknown-name` | No animation, skin, bone, slot or attachment of that name, or no atlas page of a name in `textures` | Take `closest`, or one of `validNames`. `typegen` makes it a compile error |
| `invalid-option` | A key that is no option, or a value that a setting lacks. A number that is not finite. A slot that holds a container already, or a container that follows or sits on a slot already | Read `closest` and `fix` |
| `not-found` | A skeleton, an atlas, an outlines file or a page image that did not load | Check the URL, or pass the page in `textures` |
| `not-registered` | `MarrowSpine.from` or `MarrowAsset.get` before `registerMarrowAssets()` | Call `registerMarrowAssets()` before the first load through `Assets` |
| `not-loaded` | An alias that Pixi `Assets` holds no pixi-marrow file under | Load it with `Assets.load` after `registerMarrowAssets()` |
| `destroyed` | A call on a destroyed instance, `new MarrowSpine` with an asset that ended, or `diagnose` with a destroyed root | Make a new instance, or load the asset again |

More details that the codes cover:

- `invalid-option` also covers `MarrowAsset.fromData` with a texture count that differs from the page count.
- `invalid-option` names the fix for the spine-pixi-v8 options `scale`, `darkTint` and `boundsProvider`.
- `invalid-data` covers a batch that samples fewer textures than one skeleton needs at once. The fix is `renderMode: 'mesh'`.
- `invalid-option` covers `attach` and `follow` with the skeleton itself, with a parent of it, or with a container that another skeleton holds.
- `invalid-option` covers a bake of more than 100000 frames. Bake at a lower rate.
- `invalid-data` covers an image that is larger than `decodePng` reads: 8192 by 8192 pixels, or its `maxPixels`.
- `unsupported-feature` covers a skeleton of more than 32,767 bones or slots.

A file that did not load throws `not-found`. A call before `registerMarrowAssets()` throws `not-registered`. An alias that Pixi `Assets` does not hold throws `not-loaded`. The docs page `/warnings/` lists the message of each.

## Console warnings

A warning starts with `pixi-marrow:`. Each one shows once: per renderer, per page load, per asset, per container or per image. Most end with the address of a docs page. Match a part of the text, not the whole.

| The warning says | Cause | Fix |
|---|---|---|
| `the Canvas renderer cannot read the pixels of an atlas page of another origin` | The Canvas renderer, a slot with a dark color, and a page without CORS. The slot shows its light color alone | Load the page with CORS |
| `skinning: 'gpu' and instancing need WebGL2` | `skinning: 'gpu'` on WebGL1. It draws nothing there | `skinning: 'cpu'` when `'gl' in app.renderer` holds and `app.renderer.context.webGLVersion` is 1 |
| `this WebGL1 device has no 32-bit indices` | A batch or a mesh of more than 65535 vertices draws nothing there | Fewer skeletons in one batch, or `renderMode: 'mesh'` for a large rig |
| `no effect, because the asset has no outlines` | `tightMesh` or `occlusion: 'auto'` by name on an asset without outlines | Load with an outlines file, or `outlines: 'auto'` |
| `no effect, because it acts on the mesh mode` | `instancing` without `skinning: 'gpu'` | Set `skinning: 'gpu'` with it |
| `no effect, because renderMode` | `skinning: 'gpu'` or `instancing` on a skeleton that draws in a batch | Add `renderMode: 'mesh'` |
| `got a container that is not a child` | `follow` with a container that stands elsewhere | `hero.addChild(container)` first |
| `could not scan the page` | `outlines: 'auto'` could not read the pixels of a page, such as an image of another origin | Write the outlines at build time |
| `the outlines were not read` | The code of the scan did not load, or the outlines that the call got are damaged. Every region keeps its quad | Write the outlines again with `pixi-marrow outlines` |
| `the code of the canvas mode did not load` | The Canvas renderer, and a chunk of the bundle that the server did not give. No skeleton draws. The runtime tries again after 1 to 64 seconds | Check that the server has each chunk of the bundle |
| `was loaded before with the alpha mode` | The game loaded a page image first, in another alpha mode. Edges look too dark or too bright | Let pixi-marrow load the image first, or load it with `data: { alphaMode }` |
| `was not unloaded` | Pixi `Assets` could not unload a page image | Read the cause in the text. The game goes on |
| `pixi.js <version> has no <part>` | A private part of Pixi that the mesh mode reads on WebGPU is missing | Report it upstream with the version of pixi.js |

A scene that works and is slow gets no warning. For that, use the diagnose hook of [performance.md](performance.md).

## Debug overlays

```bash
npm install pixi-silk
```

```ts
import { MarrowDebug } from 'pixi-marrow/debug';

const debug = new MarrowDebug(hero, {
    layers: { meshTriangles: true, overdraw: true, events: true },
    colors: { bones: 0xffffff },
    lineWidth: 1.5,
});
debug.layers.regions = false;
debug.destroy();
```

- The overlays draw with `pixi-silk`, an optional peer. A game that does not import `pixi-marrow/debug` needs neither.
- `MarrowDebug` adds itself to the skeleton, on top of what it draws, in its space. Lines keep their width on the screen.
- The layers are `bones`, `origin`, `regions`, `meshHulls`, `meshTriangles`, `boundingBoxes`, `clipping`, `paths`, `points`, `events` and `overdraw`.
- All layers start on but `meshTriangles`, `events` and `overdraw`. `DEBUG_LAYERS` and `DEBUG_COLORS` hold the defaults.
- A change to `layers`, `colors` or `lineWidth` shows with the next render. A skeleton at rest costs one check per render.
- An overlay that is not visible does no work. The bounds of the skeleton leave the overlay out. The `events` layer shows 16 labels at most.
- The `overdraw` layer fills each triangle with a color that adds up. A bright area means many paints of one pixel. It shows the triangles after the overdraw cuts, without clipping.

## Symptoms

| Symptom | Usual cause | Fix |
|---|---|---|
| The first frames on the Canvas renderer show no skeleton | The code of the canvas mode loads on demand | Wait. The skeleton draws when the code is there, and `stats.renderMode` is then `canvas` |
| The frame rate is low on the Canvas renderer | One image for each triangle of a mesh that bends. Rule MARROW027 | Fewer skeletons with meshes at a time, or rigs of regions |
| A skeleton draws on one device and not on another | `skinning: 'gpu'` or `instancing` on WebGL1 | `skinning: 'cpu'` on WebGL1 |
| The skeleton does not move | `autoUpdate: false` with no `update` calls, or no `play` | Call `update(seconds)`, or leave `autoUpdate` on |
| The animation freezes on its last frame | It does not loop, and holds its last frame by design | `loop: true`, or `queue` what comes next |
| After `stop()` the pose stays mid-animation | `stop()` without a mix leaves the pose | `stop({ mix })`, or `setupPose()` after it |
| Slot tints and attachments reset | A write of other skins resets the slots | Write the skins first, then the slots |
| A pooled instance shows its old pose | Instances keep their last pose | `stop()` and `setupPose()` when it goes back |
| `finished` never resolves | The animation loops | It resolves when the track ends: by `play`, `stop` or `destroy`. Await an animation that does not loop |
| Event keys go missing at a change | An animation that mixes out fires no event | Raise `eventThreshold` of that animation |
| The event listener reads the wrong argument | The official order is `(entry, event)` | pixi-marrow passes `(event, track)` |
| Physics swings after a jump | The simulation still thinks of the old place | `resetPhysics()` after the jump, `physicsTranslate` for a move |
| A followed container is in the wrong place | It is no child of the skeleton | `hero.addChild(container)` |
| Edges of the art are too dark or too bright | A page image loaded first in another alpha mode | See the alpha mode warning |
| The first skeleton of a kind shows late | Its reader and pose engine load on demand | Load the skeletons of a scene before it shows |
| An update of a 4.3 rig costs more and more | The track changes faster than its mix | Rule MARROW025 |
| CPU time while nothing plays | A parent moves, physics runs, or a hidden skeleton updates | Rules MARROW001, MARROW022, MARROW015 |

## Tests in Node

`MarrowSpine` runs in Node with no renderer. Turn the ticker off and move time yourself. The tests of pixi-marrow and of pixi-reels do it this way.

```ts
import { readFileSync } from 'node:fs';
import { Texture } from 'pixi.js';
import { expect, it } from 'vitest';
import { MarrowAsset, MarrowSpine } from 'pixi-marrow';
import { importAtlas, importSkeleton } from 'pixi-marrow/core';

it('plays the win to its end', async () => {
    const model = await importSkeleton(readFileSync('hero.skel')); // bytes, or parsed JSON
    const atlas = importAtlas(readFileSync('hero.atlas', 'utf8'));
    const asset = await MarrowAsset.fromData({ model, atlas, textures: atlas.pages.map(() => Texture.WHITE) });
    const hero = new MarrowSpine(asset, { autoUpdate: false });

    const win = hero.play('win');
    for (let i = 0; i < 120; i++) hero.update(1 / 60);
    expect(await win.finished).toBe('complete');
    hero.destroy();
});
```

- `fromData` takes one texture per atlas page, in page order. `Texture.WHITE` does for a test.
- The default ticker, `Ticker.shared`, asks for animation frames that Node lacks. `autoUpdate: false` takes the skeleton off it.
- Where a class makes its own instances, as pixi-reels does, pass a ticker that never ticks: `{ add: () => undefined, remove: () => undefined }`.
- Pixi may ask for a canvas or for `navigator` in Node. The test setups of both repos give it a canvas without a context through `DOMAdapter.set`, and pixi-reels adds a `navigator` stub.
- `hero.bone(name).worldX`, `hero.slot(name).attachment` and `hero.info` read the result.
- `pixi-marrow/core` alone runs with no Pixi at all: `importSkeleton`, `importAtlas`, `describeSkeleton`, `createPoseEngine`.
