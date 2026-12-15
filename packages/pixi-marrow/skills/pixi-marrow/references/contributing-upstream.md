# Report a bug, ask for a feature, or send a fix

Repo: https://github.com/schmooky/pixi-marrow. Read `AGENTS.md` and `CONTRIBUTING.md` of the repo before you change code there.

Ask the user before you file an issue or open a pull request. Show the draft first. An issue or a pull request is public, and it carries the name of the user.

## Before you file

1. Update to the newest version on npm. Only the newest version gets fixes. This skill came with version <!-- fact:version.full -->1.0.0-rc.0<!-- /fact -->.
2. Read the `fix` and the `code` of the `MarrowError`. Most errors name the change that makes the call work.
3. Search the open and the closed issues for the code, the warning or the feature.
4. For a slow scene, run the diagnose hook first. A rule that fires has a fix of its own. See [performance.md](performance.md).
5. Check the scope. These are not planned: Spine 3.8 and 4.0, a runtime dependency on `spine-core`, and edits of skeletons.
6. Make the smallest case that shows it: one skeleton, one call. With `pixi-marrow/core`, a case can run in Node with no renderer.

## A bug

A bug is a wrong result, or a difference from the official Spine runtime. Open https://github.com/schmooky/pixi-marrow/issues/new?template=bug.yml. The form asks for these fields:

| Field | What to write |
|---|---|
| What happens, and what did you expect | Which animation and which frame shows it. Name the official runtime when it does otherwise |
| Steps that show it | The smallest code, as TypeScript. Attach the skeleton and the atlas if the user may share them |
| Versions | pixi-marrow, pixi.js and the Spine editor that exported the skeleton, such as pixi-marrow <!-- fact:version.full -->1.0.0-rc.0<!-- /fact -->, pixi.js <!-- fact:floor.pixi -->8.23.0<!-- /fact --> and Spine 4.2.43 |
| Renderer | `WebGL2`, `WebGPU`, `Both`, or `No renderer, pixi-marrow/core in Node` |
| Browser and device | Such as `Chrome 142 on a Pixel 8` |
| Error message | The whole text of the `MarrowError`, with its code and its fix |

The renderer list has no WebGL1. For a bug on WebGL1, pick the closest choice and write WebGL1 in the first field.

A draft:

```md
### What happens, and what did you expect
The `win` animation of `coin.skel` shows the `glow` slot at full alpha on frame 12.
The official spine-pixi-v8 4.2.120 shows it at alpha 0.4 on the same frame.

### Steps that show it
const coin = await MarrowSpine.load({ skeleton: 'coin.skel', atlas: 'coin.atlas' });
coin.play('win');
coin.update(12 / 30);
console.log(coin.slot('glow').alpha); // 1, expected 0.4
```

Get the versions with `npm ls pixi-marrow pixi.js`. The field `editorVersion` of `npx pixi-marrow info coin.skel` holds the Spine version of the export.

## A feature

Open https://github.com/schmooky/pixi-marrow/issues/new?template=feature.yml. The form asks for these fields:

| Field | What to write |
|---|---|
| What do you need to do | The game or the tool, not the API. The maintainers can find a better API than the one you thought of |
| What do you do today | The stand-in that the game uses now, or how the official runtime does it |
| Scope | A box that says that the need is not Spine 3.8 or Spine 4.0 |

A draft:

```md
### What do you need to do
A slot game hit-tests the bounding box attachment `hitbox` of each symbol.

### What do you do today
A Pixi `hitArea` rectangle from `getLocalBounds()` of the setup pose.
It is larger than the shape of the symbol. spine-pixi-v8 has `skeletonBounds` for this.
```

## A security problem

Do not open a public issue. Report it in private at https://github.com/schmooky/pixi-marrow/security/advisories/new. A vulnerability is a file that makes a reader hang or use memory without limit. A file that makes the runtime read or write outside its arrays is one too. A file that fails with a `MarrowError` is not one.

## A pull request

The repo needs Node <!-- fact:floor.nodeRepo -->24<!-- /fact --> or later and pnpm 10.32.1. That is for work on the repo. A game that uses the package needs Node <!-- fact:floor.node -->24<!-- /fact --> or later for the command line tool.

1. Fork the repo and make a branch.
2. Run `pnpm install`, then make the change.
3. Run `pnpm check`. It runs every gate: lint, the prose check, the typecheck, the source rules, the tests with coverage and the build. Then it checks the facts, the rules catalogue, the API snapshot, the publish contents, the size, the site and dead code.
4. For a change to `src/render`, `src/api` or a shader, also run `pnpm check:render`. It needs Google Chrome. A workflow runs it too for a pull request that changes the picture.
5. For a change that can cost or save time, run `pnpm bench:ab` and put the numbers and the machine in the pull request.
6. For a change to the published package, add a changeset with `pnpm changeset`. That includes `src`, `bin`, `perf-rules.json`, `agent/` and `skills/`. A change that needs no release gets the label `skip-changeset`.
7. Open the pull request with the template: What changes, How you checked it, Changeset.

The rules of the repo:

- Commits and the title of the pull request follow Conventional Commits. The types are `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore` and `revert`. CI lints both.
- Parity with the official `spine-core` of the same version is the law, quirks included. A change that makes a parity test fail is wrong.
- A file imports only from its own layer or the layers above it: base, model, formats, pose, geometry, render, api, then the optional entry points.
- Source files stay under 500 lines. No `as any`, no double casts and no TypeScript suppression comments.
- Each public symbol has TSDoc with a one-line summary and an `@example`.
- Each failure throws a `MarrowError` with a code, the cause and a `fix`.
- An optimization that is on by default must be exact to the bit. One that is not exact is an option.
- A change of the public API also runs `pnpm build` and `pnpm api:update`, and commits `packages/pixi-marrow/api.md`.
- Text is plain ASCII in short sentences. `pnpm lint:prose` checks it.
