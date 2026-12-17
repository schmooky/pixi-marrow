# Owner checklist

Steps that only the owner of the repository and of the npm package can do. No workflow and no contributor can do them. Each step says what to click or run, and how to see that it worked.

Do the steps in this order. Step 1 to step 4 make the release pipeline work. Step 5 protects `main`. The other steps are small.

The commands use the `gh` command line tool with an account that has admin access, and `npm` after `npm login`.

## 1. Tell npm to trust the release workflow

Done on 2026-12-14. A run of `release.yml` with `trust-only` then showed that npm trusts the workflow. Do this step again only when a run fails in the step `npm trusts this run`.

Before that, the release workflow never published. Its runs of 2026-11-21 and 2026-12-08 failed with `E404 Not Found - PUT https://registry.npmjs.org/pixi-marrow`. npm did not trust the run. The head of `.github/workflows/release.yml` says how that was found.

1. Sign in to npmjs.com as the owner of the package.
2. Open `https://www.npmjs.com/package/pixi-marrow/access`.
3. Find the section **Trusted Publisher**. If it has an entry, compare it with the table below. Delete it when one field differs.
4. Select **GitHub Actions** and enter these values.

| Field | Value |
|---|---|
| Organization or user | `schmooky` |
| Repository | `pixi-marrow` |
| Workflow filename | `release.yml` |
| Environment name | `npm` |

5. Save the entry.

npm compares each field letter for letter. The workflow filename is the file name alone, without `.github/workflows/`. The repository is the name alone, without the owner.

## 2. Protect the environment `npm`

The first run of the workflow made the environment `npm` itself, on 2026-11-21. It has no reviewer and no branch limit. So a run publishes without your approval, from any branch that holds the workflow.

1. Open the repository on GitHub, then **Settings**, **Environments**, **npm**.
2. Set **Required reviewers** and add yourself.
3. Under **Deployment branches and tags** select **Selected branches and tags**. Add the branch `main`.
4. Save the protection rules.

Check it with this command. The answer must list one rule of the type `required_reviewers` and one of the type `branch_policy`.

```bash
gh api repos/schmooky/pixi-marrow/environments/npm --jq '.protection_rules[].type'
```

## 3. Rehearse the release

A rehearsal publishes nothing. It runs every gate and the pixel check. Then the step `npm trusts this run` asks npm for a token and prints the answer.

1. Open **Actions**, **Release**, **Run workflow**.
2. Select the branch `main`. Enter the version of `packages/pixi-marrow/package.json` as `version`. Leave `dry-run` set.
3. Approve the job `publish` when GitHub asks.
4. Read the step `npm trusts this run`. It must end with `npm trusts this run to publish pixi-marrow`.

When the step fails, it prints the four values that npm compares. Go back to step 1 and correct the entry.

The rehearsal works with a version that is on npm already, such as 0.4.0.

For a check of the entry on npmjs.com alone, set `trust-only` too. Then the workflow runs on any branch. Only the job `trust` runs: it asks npm for the same token and prints the answer in about a minute. It runs no gate and publishes nothing.

```bash
gh workflow run release.yml --ref main -f version=0.4.0 -f dry-run=true -f trust-only=true
```

## 4. Prove the pipeline with a pre-release

Done on 2026-12-14 with 1.0.0-rc.0 and on 2026-12-15 with 1.0.0-rc.1. The steps stay for the next pre-release.

A version with a pre-release part goes to the dist-tag `next` and never to `latest`. Section 8 of `AGENTS.md` has the full path. In short:

```bash
git switch -c changeset-release/main origin/main
pnpm changeset pre enter rc
GITHUB_TOKEN="$(gh auth token)" pnpm version-packages
git add -A
git commit -m "chore: release pixi-marrow <version>"
```

The version is `1.0.0-rc.0` when one changeset asks for `major`. Read it from `packages/pixi-marrow/package.json`. `pnpm version-packages` also builds and writes the copies of the version in the docs, so commit those files too.

1. Open the pull request and merge it when CI passes.
2. Run the workflow Release with the new version and `dry-run` set. Then run it with `dry-run` off.
3. Check the result with the two commands below.

```bash
npm view pixi-marrow dist-tags
npm audit signatures
```

The first command must show the new version under `next`, and `latest` must not move. Run the second command in a project that installs the new version. It must report a verified attestation for `pixi-marrow`.

After the first version that the workflow publishes, open the package on npmjs.com, then **Settings**. Under **Publishing access** select **Require two-factor authentication and disallow tokens**.

## 5. Import the ruleset of `main`

`main` has no protection today. A direct push passes by the changeset gate, the title lint and CI. The file `.github/rulesets/main.json` holds a ruleset that requires a pull request and these checks.

| Check | Workflow | What it is |
|---|---|---|
| `ci` | `ci.yml` | Every gate of `pnpm check` but the typecheck of the site. |
| `site` | `ci.yml` | The typecheck, the build and the link check of the docs site. |
| `consumer` | `ci.yml` | The tarball in a project of its own, on Node 24 and 26, and the command line tool on Windows. |
| `pixels` | `ci.yml` | The pixel check on runners with a GPU. |
| `fuzz` | `fuzz.yml` | 120 seconds of damaged files from a fixed seed. |
| `changeset-gate` | `pr.yml` | A change of the published package brings a changeset. |
| `pr-title` | `pr.yml` | The title follows commitlint. |

The ruleset also forbids a force push to `main` and the deletion of `main`. It asks for no approving review, because one person maintains the repository. It has no bypass list.

Do not import it before each check passed once on a pull request. No job of `consumer`, `pixels` and `fuzz` ran on a runner before this file was written. A required check that cannot pass blocks every merge.

1. Merge the pull request that brings the new workflows. Open one more pull request that changes a file below `packages/pixi-marrow/src`.
2. Wait until the seven checks of the table are green on it. Remove a check from the JSON file when the runners cannot pass it yet, and say why in the commit.
3. Read the legs of the job `gpu` in that run. The step `What draws` names the GPU, and the first line of each renderer in the log names what Chrome drew on. A leg can fail because the runner gives Chrome no such renderer. Then make that leg report only: set `continue-on-error: ${{ matrix.renderer == 'webgpu' }}` on the job `gpu` of `render.yml`, with the name of the leg.
4. Open **Settings**, **Rules**, **Rulesets**, **New ruleset**, **Import a ruleset**. Select the file `.github/rulesets/main.json`.
5. Check that the target is the default branch and that the enforcement is **Active**. Then create the ruleset.

The same import as one command:

```bash
gh api --method POST repos/schmooky/pixi-marrow/rulesets --input .github/rulesets/main.json
```

Check it with this command. It must print `main active`.

```bash
gh api repos/schmooky/pixi-marrow/rulesets --jq '.[] | "\(.name) \(.enforcement)"'
```

The ruleset names the checks by the names of their jobs. When you rename a job, change the JSON file and import it again.

## 6. Turn on private vulnerability reporting

`SECURITY.md` sends a reporter to a page that does not exist while this setting is off.

1. Open **Settings**, then **Advanced Security**.
2. Find **Private vulnerability reporting** and select **Enable**.

Or run the first command below. The second command must then print `true`.

```bash
gh api --method PUT repos/schmooky/pixi-marrow/private-vulnerability-reporting
gh api repos/schmooky/pixi-marrow/private-vulnerability-reporting --jq .enabled
```

## 7. Correct the data of the repository

The description names WebGL2 and WebGPU only, and the homepage is empty. On the page of the repository, select the gear next to **About**. Then fill in the fields.

| Field | Value |
|---|---|
| Description | Fast Spine runtime for PixiJS v8. Plays Spine 4.1, 4.2 and 4.3 skeletons on WebGL2, WebGPU, WebGL1 and Canvas. Poses equal the official runtimes to the bit, and small skeletons share draw calls. |
| Website | `https://pixi-marrow.schmooky.dev` |
| Topics | `spine`, `spine2d`, `spine-runtime`, `spine-runtimes`, `spine-animation`, `pixi`, `pixijs`, `pixi-js`, `pixijs-v8`, `skeletal-animation`, `2d-animation`, `webgl`, `webgl2`, `webgpu`, `canvas`, `typescript`, `game-development`, `html5-game`, `igaming`, `slot-games` |

The same with the command line tool:

```bash
gh repo edit schmooky/pixi-marrow \
  --description "Fast Spine runtime for PixiJS v8. Plays Spine 4.1, 4.2 and 4.3 skeletons on WebGL2, WebGPU, WebGL1 and Canvas. Poses equal the official runtimes to the bit, and small skeletons share draw calls." \
  --homepage "https://pixi-marrow.schmooky.dev" \
  --remove-topic webgpu-shaders \
  --add-topic canvas,html5-game,slot-games
```

GitHub shows the licence as "Other". That stays. The Spine Runtimes License is no licence that GitHub knows by name.

## 8. Move the dist-tag `next` after a stable release

After a stable release that follows pre-releases, `next` is behind `latest`. A person who installs `pixi-marrow@next` gets the old pre-release. The workflow cannot move a tag: npm trusts it to publish only. Move the tag by hand.

Use the version under `latest`. On 2026-12-17 that is 1.1.0, and `next` is still at `1.0.0-rc.1`:

```bash
npm dist-tag add pixi-marrow@1.1.0 next
npm view pixi-marrow dist-tags
```

The second command must show `1.1.0` under `latest` and under `next`. The next pre-release moves `next` again.

## 9. Work through the open dependency updates

Six pull requests of Dependabot are open, numbers 53 and 61 to 65. Merge each one or close it.

`pnpm audit` reports 22 advisories, 1 critical and 12 high. All are in the development tree, and 19 come through `@assetpack/core`. None ships to users. `@assetpack/core` 1.7.0 is the newest version, so an update does not clear them. Overrides do. This block in `pnpm-workspace.yaml` clears the critical advisory and 5 of the high ones, and stays inside the major version of each package:

```yaml
overrides:
  cross-spawn: ^7.1.1
  minimatch@<10.2.3: ^10.2.3
```

It was tried in a copy of the repository on 2026-12-14. `pnpm audit` then reports 14 advisories, 7 high and 7 moderate. The step of the pixel check that uses AssetPack passes.

The other advisories need a new major version of `minimatch`, `glob`, `sharp`, `zod` or `css-what`. This block clears all of them:

```yaml
overrides:
  cross-spawn: ^7.1.1
  minimatch: ^11.0.8
  glob: ^14.0.6
  sharp: ^0.35.5
  zod: ^4.6.6
  css-what: ^8.1.0
```

In the same copy `pnpm audit` reports nothing, and the step with AssetPack passes. `pnpm check` and the build of the site were not run with it. `zod` 3 comes from the image library of AssetPack, and `css-what` from the site. So run both before you commit this block.

After either change, run `pnpm install`, `pnpm audit`, `pnpm check` and `pnpm check:render`. Commit the lockfile with the change.

The label `dependencies` does not exist, so `.github/dependabot.yml` no longer names it. To get the label, make it and add `- dependencies` to both lists of labels in that file.

```bash
gh label create dependencies --repo schmooky/pixi-marrow --description "A dependency update" --color 0366d6
```

## 10. After the first green runs

- The software legs of `render.yml` report and fail nothing. Remove `continue-on-error` from the job `software` when the legs passed for some weeks.
- The licence banner of the entry files names the Spine Runtimes License Agreement. It is in the files of the tarball. In the bundle of a game, esbuild keeps it and Rolldown drops it. Ask for a legal reading of the banner and of the licence terms.
- The tags `pixi-marrow@0.1.0-next.0` and `pixi-marrow@0.1.0-next.1` stay as history. Every new tag is `v<version>`.
