# Contributing

Thank you for your help with pixi-marrow. This page says how to set up, what a pull request must pass and where the rules are.

`AGENTS.md` holds the invariants of the repository, for people and for coding agents. Read it before the first change. `docs/DESIGN.md` holds the design and its history.

## Set up

You need Node 24, pnpm 10 and Google Chrome.

```bash
pnpm install
pnpm check
```

`pnpm check` runs every gate that needs no browser. Section 6 of `AGENTS.md` lists them.

## Make a change

1. Make a branch from `main`. `main` accepts pull requests only.
2. Write the test first when the official `spine-core` defines the answer. Parity with the official cores is the law.
3. Run `pnpm check`. Run `pnpm check:render` too when you change `src/render`, `src/api` or a shader.
4. Run `pnpm changeset` when you change the library. A change of docs or of tooling needs none.
5. Write commit messages and the title of the pull request as Conventional Commits, for example `fix(render): keep the tint of a slot`.

## What a pull request must pass

| Check | What it is | Run it yourself |
|---|---|---|
| `ci` | Lint, types, source rules, tests with coverage, build, facts, rules, API snapshot, publish contents, size and dead code. | `pnpm check` |
| `site` | The typecheck, the build and the link check of the docs site. | `pnpm site:build && pnpm check:links` |
| `consumer` | The tarball in a project of its own, on Node 24 and 26, and the command line tool on Windows. | `pnpm check:consumer` |
| `pixels` | The pixel check against the official Pixi runtime, on runners with a GPU. It runs when a pull request or a push to `main` changes what the picture is made from. A move of the version alone does not. | `pnpm check:render` |
| `fuzz` | 120 seconds of damaged files from a fixed seed. | `pnpm build && pnpm fuzz --seconds=120 --seed=1` |
| `changeset-gate` | A change of the published package brings a changeset. | `pnpm changeset` |
| `pr-title` | The title follows commitlint. | |

The pixel check also runs on Linux without a GPU, with `pnpm check:render --software`. Those legs report and fail nothing. The head of `.github/workflows/render.yml` says why.

When the pixel check fails on a runner, open the run and download its artifact. It holds the pictures of the failing cases: ours, the official one, and where they differ.

## What the package supports

| What | Lowest version |
|---|---|
| `pixi.js` | 8.23.0 |
| TypeScript | 5.4 |
| Node, for the command line tool and the Node entry points | 24 |

The repository itself is developed on Node 24. `pnpm check:consumer` holds the tarball to the lowest versions.

On TypeScript 5.4, `pixi.js` 8.23.0 needs `skipLibCheck`: its own declarations use typed arrays with a type argument, which TypeScript knows from 5.7 on. The declarations of pixi-marrow pass with `skipLibCheck` on and off.

Every entry point imports in Node 24. The entry points `pixi-marrow`, `pixi-marrow/debug` and `pixi-marrow/diagnose` import pixi.js, and they are for a browser. `pixi-marrow/core`, `/optimize`, `/bake`, `/perf` and the command line tool are for Node too.

## Security

Report a vulnerability in private. `SECURITY.md` says how.

## For the owner

Some steps need the owner of the repository or of the npm package. They are the trusted publisher on npm, the ruleset of `main` and the settings of the repository. `docs/OWNER-CHECKLIST.md` lists them with each click and command.

To import the ruleset of `main`, open **Settings**, **Rules**, **Rulesets**, **New ruleset**, **Import a ruleset** and select `.github/rulesets/main.json`. Step 5 of the checklist says what to check first.
