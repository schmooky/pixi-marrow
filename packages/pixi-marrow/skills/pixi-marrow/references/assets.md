# Assets, loading and the command line tool

Docs: https://pixi-marrow.schmooky.dev/guide/assets/ and `/performance/` for outlines.

A Spine export has three kinds of files: a skeleton, an atlas and the page images. The skeleton is a `.skel` or `.json` file. The pages are `.png`, `.webp` or `.avif` images. pixi-marrow plays exports of Spine 4.1, 4.2 and 4.3. An export of 4.0 or older throws `unsupported-version`: export it again from a newer editor.

## An asset and its instances

A `MarrowAsset` holds what all copies share: the skeleton model, the atlas, one texture per page and the pose code. A `MarrowSpine` holds what one copy needs: its pose, its tracks and its buffers. So a hundred copies of one symbol cost little more than one. Assets that name the same atlas share its pages.

## Four ways to load

| Way | Use it for | Who owns the asset |
|---|---|---|
| `await MarrowSpine.load({ skeleton, atlas })` | One instance from URLs | The instance. Its `destroy()` unloads the asset with the last holder. |
| `await MarrowAsset.load({ skeleton, atlas })`, then `new MarrowSpine(asset)` | Many instances | Each load is one owner. Call `asset.destroy()` once per load. |
| `registerMarrowAssets()`, `Assets.load(...)`, then `MarrowSpine.from(...)` or `MarrowAsset.get(...)` | Manifests, bundles, AssetPack | Pixi `Assets`. Unload with `Assets.unload`. |
| `await MarrowAsset.fromData({ model, atlas, textures })` | Data in memory, tests, a loader of your own | The caller. The textures stay yours. |

Loads of the same skeleton URL, atlas URL and options share one asset. So two parts of a game can load one skeleton without knowing of each other. `MarrowAsset.fromCache` is the second name of `get`, and both stay.

## Options of a load

`MarrowLoadOptions`, which `MarrowAsset.load` and `MarrowSpine.load` take:

| Option | Takes | Notes |
|---|---|---|
| `skeleton` | A URL, the bytes of a `.skel` or `.json` file, or parsed JSON | The content decides the format, not the name. A URL with a hash, a query or no extension works. |
| `atlas` | The URL of the `.atlas` file | The page images load from next to it, with its query. |
| `textures` | Page images by page name: a `Texture` or a URL | For a page that is not next to the atlas. A name that is no page throws `unknown-name`. |
| `outlines` | `'off'` (default), `'auto'`, the URL of an outlines file, or its parsed content | See [Outlines](#outlines). |
| `renderMode` | `'auto'`, `'batched'`, `'mesh'` | The load brings the code of the mesh mode when its instances need it. |
| `name` | A string | The name of the asset. Default: the file name of the skeleton URL without its extension. |

Every URL goes through the resolver of Pixi `Assets`. So `basePath` and `defaultSearchParams` of `Assets.init` apply to the skeleton, the atlas, the outlines file and the pages.

A file that does not load throws `not-found` with its URL. A dev server that answers a wrong URL with its index page gives `invalid-data`: "The server returned an HTML page".

`MarrowAsset.load` and `MarrowSpine.load` never throw from the call. The promise rejects with a `MarrowError`, also for a key that is no option. Pixi wraps what fails inside `Assets.load`: that promise rejects with a plain `Error` without a `code`. Its message holds the text of the `MarrowError`.

## Pixi Assets, manifests and bundles

```ts
import { Assets } from 'pixi.js';
import { MarrowAsset, MarrowSpine, registerMarrowAssets } from 'pixi-marrow';

registerMarrowAssets(); // once, before the first Spine file loads through Assets
await Assets.load(['hero.skel', 'hero.atlas']);

const hero = MarrowSpine.from({ skeleton: 'hero.skel', atlas: 'hero.atlas' });
const asset = MarrowAsset.get({ skeleton: 'hero.skel', atlas: 'hero.atlas' }); // for many instances
```

- `registerMarrowAssets()` teaches Pixi `Assets` the `.skel` files, the Spine `.json` files and the `.atlas` files. The package registers nothing at import.
- The content says what a file is. An asset with an unusual URL can name the parser: `marrowSkeletonLoader` or `marrowAtlasLoader` in its `parser` field.
- `MarrowSpine.from` and `MarrowAsset.get` take the aliases and return at once. Before `registerMarrowAssets()` they throw `not-registered`. For an alias that pixi-marrow did not load, they throw `not-loaded`.
- The `data` of an atlas takes `images` and `imageMetadata`, as in the official runtime: `Assets.load({ src: 'hero.atlas', data: { images: { 'hero.png': texture } } })`.
- `Assets.get<LoadedAtlas>('hero.atlas')` returns `{ atlas, textures }`.
- Register one Spine runtime per game. The official runtime claims the same file extensions, and it registers its loaders when a file imports it.

## Resolutions, formats and AssetPack

An atlas named like `hero@0.5x.webp.atlas` counts as resolution 0.5 in WebP. So the `texturePreference` of `Assets.init` picks among the variants that AssetPack writes:

```ts
await Assets.init({ manifest, basePath: '/assets/', texturePreference: { resolution: 0.5, format: ['webp', 'png'] } });
await Assets.loadBundle('symbols');
const wild = MarrowSpine.from({ skeleton: 'wild.skel', atlas: 'symbols.atlas' }); // the aliases of the manifest
await Assets.unloadBundle('symbols'); // after the instances are destroyed
```

The repo of pixi-marrow checks this path against the official runtime. Its check builds rigs with AssetPack 1.7.0 at resolutions 1 and 0.5, in PNG and WebP. It uses the pipes `mipmap`, `compress`, `cacheBuster` and `pixiManifest`, with `spineAtlasMipmap`, `spineAtlasCompress`, `spineAtlasCacheBuster` and `spineAtlasManifestMod` from `@assetpack/core/spine`. AssetPack 1.7.0 could not build an atlas page in AVIF.

## Ownership and unload

| Holder | Lets go with |
|---|---|
| An instance of `MarrowSpine.load` | `hero.destroy()`. The asset unloads when it has no other holder. |
| A call of `MarrowAsset.load` | `asset.destroy()`, once for each load. `asset.destroyed` is true when the asset ended. |
| Pixi `Assets`, for `MarrowSpine.from` and `MarrowAsset.get` | `Assets.unload` of the skeleton or the atlas, or `Assets.unloadBundle`. |
| A live instance | Its `destroy()`. An asset never unloads the pages of an instance on the stage. |

- pixi-marrow never unloads an image that the game loaded through Pixi `Assets` itself.
- Textures that you pass in `textures` or to `MarrowAsset.fromData` stay yours. No `destroy` touches them.
- `new MarrowSpine(asset)` with an asset that ended throws `destroyed`. Load the asset again.
- A page image takes its width times its height times 4 bytes on the GPU. A page of 2048 by 2048 takes 16 MB, whatever the size of its file. Unload the assets of a scene that ended.

## Keep instances in a pool

A new instance allocates its pose and its buffers. A pool helps a scene that shows and hides instances often, such as a reel.

```ts
const pool: MarrowSpine[] = [];
const take = (): MarrowSpine => pool.pop() ?? new MarrowSpine(asset);
function give(instance: MarrowSpine): void {
    instance.removeFromParent();
    instance.stop(); // a stopped instance runs no timeline
    instance.setupPose(); // an instance keeps its last pose
    pool.push(instance);
}
```

An instance without a parent costs little while it waits. The ticker places no vertex for it, but its tracks move until you stop them.

## Size and units

The animator works in the units of the Spine editor. A skeleton 300 units wide shows 300 pixels wide at scale 1. There is no `scale` load option, so set the scale of the display object.

- The origin is where the animator put the root bone: the middle, the feet or a corner. Place a skeleton by its box.
- Measure the box of the setup pose once per asset. A fit in every frame cancels the animation and makes it jitter.
- For a set of skeletons drawn on one frame, such as slot symbols on 256 by 256 units, use one scale for the whole set.

```ts
const probe = new MarrowSpine(asset, { autoUpdate: false });
probe.update(0); // poses the setup pose
const box = probe.getLocalBounds().rectangle.clone();
probe.destroy();
```

## Outlines

With the outlines of its atlas, a skeleton draws no region without a visible pixel. It also skips a slot behind the opaque part of a later slot. The picture stays the same, bit for bit. Outlines are off by default.

```bash
npx pixi-marrow outlines hero.atlas                       # writes hero.outlines.json next to the atlas
npx pixi-marrow outlines hero.webp.atlas --out build/hero.outlines.json --pages art/pages   # writes to --out
```

- The tool reads PNG pages only. For WebP or AVIF pages, `--pages <dir>` names the folder with the PNG sources. The tool reads `hero.webp` from `<dir>/hero.png`.
- Pass the URL of the file as `outlines` of the load. The runtime then reads no page image at load time.
- With Pixi `Assets`, load the file as any JSON file. Then pass its alias or URL as `outlines` to `MarrowSpine.from` or `MarrowAsset.get`.
- `outlines: 'auto'` needs no file. It reads the page images in idle time after the load, and `await asset.optimized` waits for it. It takes about 32 MB for a moment for a page of 2048 by 2048, which a small phone can fail on. Prefer the file.
- `asset.outlinesState` is `given`, `scanned`, `scanning`, `unread` or `off`.
- Outlines of another atlas, or of an older export, throw. The file states the pixel size of each page, and a file with other sizes than the atlas throws. Run the tool again after each export.

`tightMesh: 'on'` of an instance also draws each region as the polygon around its visible pixels. That is not exact to the bit, so it is an option. See [performance.md](performance.md).

## The command line tool

The `pixi-marrow` command needs Node <!-- fact:floor.node -->24<!-- /fact --> or later.

| Command | What it does |
|---|---|
| `npx pixi-marrow info hero.skel` | Prints the names, counts and features of a skeleton as JSON. |
| `npx pixi-marrow typegen hero.skel --out hero.names.ts --name HeroNames` | Writes a TypeScript type with every name. Without `--out` it prints the type. |
| `npx pixi-marrow outlines hero.atlas --out <file> --pages <dir>` | Writes the outlines of an atlas and prints what they save. Without `--out` the file lands next to the atlas, as `hero.outlines.json`. |
| `npx pixi-marrow rules --json` | Prints the performance rules. |
| `npx pixi-marrow diagnose tree.json --json` | Runs the rules of one look on a scene tree that a game saved. See [performance.md](performance.md). |

`--help` and `--version` print to the standard output. An error is one line on the error stream. Exit codes: 0 for success, 1 for an error such as a file that cannot be read, 2 for wrong arguments. An unknown flag, a flag without its value and an argument too many are wrong arguments.

## Typed names

`typegen` writes a type of the shape `MarrowNames`: `animations`, `skins`, `bones`, `slots` and `events`, each a union of strings. Run it at build time, each time the animator exports again.

```ts
import type { HeroNames } from './hero.names';

const hero = await MarrowSpine.load<HeroNames>({ skeleton: 'hero.skel', atlas: 'hero.atlas' });
hero.play('run'); // checked
hero.on('event', (event) => event.name); // the event names of the skeleton
```

With the type, a wrong name in `play`, `queue`, `setMix`, `bone`, `slot`, `skin`, `skins` and the events does not compile. Without it, every name is a `string`, and a wrong name throws `unknown-name` when the call runs. The official runtime has no typed names.

`generateNames(info, { typeName })` of `pixi-marrow/optimize` does the same in a build script. `describeSkeleton(model)` of `pixi-marrow/core` gives the `info` of a model that `importSkeleton` read.

## Bundlers

- The package is ESM only. It has no CommonJS build and no single file for a script tag.
- Much of its code loads on demand with `import()`. That is the reader of a format, the pose engine of a Spine version, the mesh mode and clipping. Keep code splitting on.
- The chunks load from the place that serves the bundle. A wrong public path of the bundler breaks the first load of a skeleton.
- The first skeleton of each kind waits for its chunks. Load the skeletons of a scene before the scene shows.
