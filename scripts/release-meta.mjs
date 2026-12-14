#!/usr/bin/env node
/**
 * Says what a release of pixi-marrow is called and where it goes, and refuses one that is not
 * ready. The jobs of .github/workflows/release.yml run it.
 *
 * - The version of the manifest must equal the version that the run was asked for.
 * - The dist-tag comes from the version alone. A version with a pre-release part, as
 *   `1.0.0-rc.0`, goes to `next`. Every other version goes to `latest`. So a pre-release never
 *   gets `latest`, whatever the state of the changesets is.
 * - A version for `latest` must be above the version that `latest` names on npm. A patch for an
 *   older line would move `latest` backwards.
 * - The changelog must have a section for the version. Its text becomes the notes of the GitHub
 *   Release.
 * - One name for every release: the git tag is `v<version>`, as `v0.4.0` and `v1.0.0-rc.0`, and
 *   the title of the GitHub Release is `pixi-marrow <version>`. The tags `v0.2.0` to `v0.4.0`
 *   were made so by hand, and the changelog tooling reads no tag.
 *
 * It prints what it found. In a job it also writes `version`, `tag`, `git-tag`, `title`,
 * `prerelease` and `published` to the outputs of its step.
 *
 * usage: node scripts/release-meta.mjs <version> [--notes=<file>] [--package=<folder>] [--offline]
 *
 * `--notes` writes the section of the changelog to a file. `--package` names another folder
 * with a `package.json` and a `CHANGELOG.md`, for a test of this script. `--offline` asks npm
 * nothing: `published` is then `unknown`.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const REGISTRY = 'https://registry.npmjs.org';
/** A version as changesets writes it: three numbers, and a pre-release part or none. */
const VERSION = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z][0-9A-Za-z.-]*)?$/;

const [wanted, ...flags] = process.argv.slice(2);
const args = Object.fromEntries(
    flags.map((flag) => {
        const [key, value = 'true'] = flag.replace(/^--/, '').split('=');

        return [key, value];
    }),
);

/** Stops with a message that GitHub shows as an error of the run. */
function fail(message) {
    console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : 'release-meta: '}${message}`);
    process.exit(1);
}

/** The text below the heading `## <version>` of a changelog, up to the next heading of that level. */
function section(changelog, version) {
    const lines = changelog.split('\n');
    const start = lines.findIndex((line) => line.trim() === `## ${version}`);

    if (start < 0) return '';
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => /^## /.test(line));

    return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}

/** True when the stable version `a` is above the stable version `b`. */
function above(a, b) {
    const [x, y] = [a, b].map((version) => VERSION.exec(version).slice(1, 4).map(Number));

    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];

    return false;
}

/** What npm holds of the package: its versions and its dist-tags. A package that is new has none. */
async function onRegistry(name) {
    const response = await fetch(`${REGISTRY}/${name.replace('/', '%2f')}`, {
        headers: { accept: 'application/vnd.npm.install-v1+json' },
    });

    if (response.status === 404) return { versions: [], tags: {} };
    if (!response.ok) fail(`npm answered ${response.status} for ${name}. Run the workflow again.`);
    const body = await response.json();

    return { versions: Object.keys(body.versions ?? {}), tags: body['dist-tags'] ?? {} };
}

if (!wanted || !VERSION.test(wanted)) {
    fail(`"${wanted ?? ''}" is no version. Write it as 1.2.3 or as 1.2.3-rc.0, without a "v".`);
}
const folder = args.package ? resolve(args.package) : join(root, 'packages/pixi-marrow');
const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));

if (manifest.version !== wanted) {
    fail(
        `${manifest.name} is at ${manifest.version} in its package.json, and this run was asked for ${wanted}. ` +
            'Merge the release pull request first, or correct the input.',
    );
}
const prerelease = wanted.includes('-');
const tag = prerelease ? 'next' : 'latest';
const notes = section(readFileSync(join(folder, 'CHANGELOG.md'), 'utf8'), wanted);

if (!notes) fail(`CHANGELOG.md has no section "## ${wanted}". Run pnpm version-packages first.`);
if (args.notes) writeFileSync(resolve(args.notes), `${notes}\n`);

let published = 'unknown';

if (args.offline !== 'true') {
    const { versions, tags } = await onRegistry(manifest.name);

    published = String(versions.includes(wanted));
    if (
        published === 'false' &&
        !prerelease &&
        tags.latest &&
        VERSION.test(tags.latest) &&
        !above(wanted, tags.latest)
    ) {
        fail(
            `${wanted} is not above ${tags.latest}, which is latest on npm. ` +
                'This workflow gives the tag latest to the newest stable version only.',
        );
    }
}
const meta = {
    version: wanted,
    tag,
    'git-tag': `v${wanted}`,
    title: `${manifest.name} ${wanted}`,
    prerelease: String(prerelease),
    published,
};

if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
        process.env.GITHUB_OUTPUT,
        Object.entries(meta)
            .map(([key, value]) => `${key}=${value}\n`)
            .join(''),
    );
}
console.log(
    `release-meta: ${meta.title}, dist-tag ${tag}, git tag ${meta['git-tag']}, on npm already: ${published}, ` +
        `${notes.split('\n').length} lines of notes`,
);
