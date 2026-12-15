# Spine symbols on slot reels

Docs: https://pixi-marrow.schmooky.dev/reels/ and https://pixi-reels.schmooky.dev.

pixi-reels spins the reels. From version 5, its Spine symbols draw with pixi-marrow. This page covers the pixi-marrow side: the load, the instances, the settings and the cost. For the reel side, use the pixi-reels skill (`npx skills add schmooky/pixi-reels`), or read `node_modules/pixi-reels/dist/spine/`.

The example on the page `/reels/` of the pixi-marrow docs has a symbol class of its own, for the beats of one game. For new code, take `SpineReelSymbol` from `pixi-reels/spine`. The names on this page are those of pixi-reels 6.1.

## Setup

```bash
npm install pixi-reels gsap pixi-marrow pixi.js
```

pixi-reels needs `gsap` as a peer. It takes `pixi-marrow` as an optional peer, with a range of versions. Read the range of your pixi-reels first: `npm info pixi-reels peerDependencies`. This skill came with pixi-marrow <!-- fact:version.full -->1.0.0-rc.1<!-- /fact -->. When the range does not hold the installed pixi-marrow, take a pixi-marrow version inside the range or a newer pixi-reels. Tell the user which one you took.

Import the Spine classes from `pixi-reels/spine`, so that a game without Spine leaves pixi-marrow out of its bundle.

```ts
import { Assets } from 'pixi.js';
import { registerMarrowAssets } from 'pixi-marrow';
import { SpinePool, SpineReelSymbol } from 'pixi-reels/spine';

registerMarrowAssets(); // once, before the first Spine file loads through Assets
await Assets.load([
    { alias: 'wild', src: '/symbols/wild.skel' },
    { alias: 'lows', src: '/symbols/lows.skel' },
    { alias: 'symbols', src: '/symbols/symbols.atlas' },
]);

const pool = new SpinePool({ spine: { ticker: app.ticker, perf: 'balanced' } });
const spineMap = {
    wild: { skeleton: 'wild', atlas: 'symbols' },
    low1: { skeleton: 'lows', atlas: 'symbols', skin: 'low1' }, // one skeleton, a skin per symbol
    low2: { skeleton: 'lows', atlas: 'symbols', skin: 'low2' },
};

builder.symbols((r) => {
    for (const id of Object.keys(spineMap)) {
        r.register(id, SpineReelSymbol, { spineMap, pool, autoPlayLanding: true });
    }
});
```

- Serve the page images next to the `.atlas` file. pixi-marrow loads them from there.
- Pass `app.ticker` as `ticker`, so that its `speed` and `stop()` reach the skeletons.
- The game owns the pool. Call `pool.destroy()` when the reel sets that use it end.

## The classes

| Class | From | What it does |
|---|---|---|
| `SpineReelSymbol` | `pixi-reels/spine` | A symbol that shows a skeleton per symbol id. It plays `idle`, `landing`, `win`, `disintegration` and `blur`, with names you can change. Use it for new code |
| `SpineSymbol` | `pixi-reels/spine` | An older, smaller symbol: a map of `MarrowAsset` per id, stretched over its cell |
| `SpinePool` | `pixi-reels/spine` | Instances of each skeleton, shared by every symbol that gets the pool |
| `createSpine(source, options)` | `pixi-reels/spine` | Makes one instance from a source, as the pool does. For a pool of your own |
| `StaticSpinSymbol` | `pixi-reels` | Wraps a symbol and shows a still or blurred snapshot of it while the reel spins |

`SpineReelSymbol` options: `spineMap`, `idleAnimation`, `winAnimation`, `landingAnimation`, `outAnimation`, `blurAnimation`, `animations` (names per symbol id), `scale`, `autoPlayBlur`, `autoPlayLanding`, `spine` and `pool`.

Its methods: `playWin()`, `playLanding()`, `playOut()`, `playBlur()`, `playOneShot(name, { track, then })`, `playOnTrack(track, name, loop)`, `trackOn(track)`, `stopAnimation()`, and the getter `spine`, which returns the `MarrowSpine` on screen or `null`.

## A source

A `SpineSymbolSource` is one of two shapes, each with an optional `skin`:

- `{ skeleton, atlas }`: the aliases of files that Pixi `Assets` loaded. The symbol calls `MarrowSpine.from`.
- `{ asset }`: a `MarrowAsset` from `MarrowAsset.load` or `MarrowAsset.get`. The symbol calls `new MarrowSpine(asset)`.

The pool keeps instances of each skeleton, atlas and skin apart. A skin is part of what an instance is.

## pixi-marrow settings

The `spine` option of `SpinePool`, or of `SpineReelSymbol` without a pool, takes `SpineInstanceOptions`. That is `MarrowSpineOptions` without `autoUpdate`: `ticker`, `perf`, `renderMode`, `bake`, `idleCache`, `offscreen`, `updateRate`, `lod`, `skinning`, `instancing`, `tightMesh` and `occlusion`. The symbol turns `autoUpdate` on for the instance it shows, and off for the ones that wait.

The pool also takes a function, for settings per source:

```ts
new SpinePool({ spine: (source) => (source.skeleton === 'boss' ? { renderMode: 'mesh' } : { perf: 'balanced' }) });
```

- Leave `idleCache` off for reel symbols. On a Galaxy A05, 120 small resting symbols took more frame time with it than without.
- `perf: 'balanced'` throttles the updates of a skeleton off the screen, or of one with `visible` false.
- For a rig of more than <!-- fact:batch.autoVertices -->1024<!-- /fact --> vertices, `renderMode: 'auto'` picks the mesh mode by itself.

## Outlines

A source of aliases makes its asset through `MarrowSpine.from`, with no outlines. To draw symbols with the overdraw cuts, make the asset yourself and pass `{ asset }`:

```ts
await Assets.load([
    { alias: 'wild', src: '/symbols/wild.skel' },
    { alias: 'symbols', src: '/symbols/symbols.atlas' },
    { alias: 'symbols-outlines', src: '/symbols/symbols.outlines.json' },
]);
const wild = MarrowAsset.get({ skeleton: 'wild', atlas: 'symbols', outlines: 'symbols-outlines' });
const spineMap = { wild: { asset: wild } };
```

Write the outlines file with `npx pixi-marrow outlines symbols.atlas` at build time. See [assets.md](assets.md#outlines).

## Play on a symbol

pixi-marrow has no `spine.state` and no `spine.skeleton`. Use the methods of the symbol, or the `MarrowSpine` behind it:

```ts
const symbol = reelSet.reels[2].getSymbolAt(1) as SpineReelSymbol;

await symbol.playWin(); // win, then idle
await symbol.playOneShot('react_u', { track: 1 }); // an overlay on track 1, cleared after
const spine = symbol.spine; // the MarrowSpine on screen, or null
if (spine) spine.slot('glow').alpha = 0.5;
```

- `trackOn(track)` returns the `Track` that the symbol put on a track last, until it ends.
- Write skins through the source, not on the instance. A pool hands instances to other symbols as they are.
- A pooled instance goes back stopped, in its setup pose, with `autoUpdate` off. A pool of your own must do the same.

## What a spin costs

pixi-reels places each symbol of a spinning reel again in every frame. So the view above each skeleton moves. In the batched mode, a skeleton below a moving parent places and uploads its vertices in every frame, also at rest: rule MARROW001.

- A render group on the reel container does not help. The symbols move inside it.
- A symbol that plays an animation places its vertices in every frame anyway. So `autoPlayBlur` with a `blur` animation, or an `idle` loop, adds little to the spin.
- For symbols that rest during the spin, wrap them in `StaticSpinSymbol`. It shows a snapshot while the reel spins, and the skeleton waits.

```ts
import { SpinTextureCache, StaticSpinSymbol } from 'pixi-reels';

const cache = new SpinTextureCache({ renderer: app.renderer }); // one per reel set
r.register('wild', StaticSpinSymbol, { createInner: () => new SpineReelSymbol({ spineMap, pool }), cache });
```

- `renderMode: 'mesh'` moves a skeleton on the GPU, at the price of draw calls of its own. Measure it with `hero.stats` before you keep it.

A new symbol id on a cell swaps the skeleton in the view. Many swaps a second make Pixi build the instructions of the render group again: rule MARROW014. Run the diagnose hook during a spin to see which rules fire. See [performance.md](performance.md).

## Dim the symbols that did not win

`WinPresenter` dims the symbols outside a win by default: `dimLosers` writes `view.alpha` of each symbol, 0.35 unless you pass `{ alpha }`.

- One write per win costs one rewrite of the vertex colors. That is fine.
- A tween of that alpha rewrites them in every frame: rule MARROW002.
- For a dim with motion, pass `dimLosers: false` and play a dim animation of the skeleton, such as `disable` in the reels example of the docs. Or fade slots with `hero.slot(name).alpha`.

## Tests in Node

The symbols run on the real pixi-marrow runtime in Node. The tests of pixi-reels pass a ticker that never ticks through `spine`, then call `symbol.spine.update(seconds)`:

```ts
const stillTicker = { add: () => undefined, remove: () => undefined };
const pool = new SpinePool({ spine: { ticker: stillTicker } });
```

See [debug-and-errors.md](debug-and-errors.md#tests-in-node) for an asset from data in memory.
