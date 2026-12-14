#!/usr/bin/env node
/**
 * Lists the versions of pixi.js that a new release could break pixi-marrow on. The workflow
 * .github/workflows/pixi-next.yml runs the tests and the pixel check on each.
 *
 * The package is developed and tested on one pixi.js, the one of the lockfile. Its peer range
 * allows every later version of the same major, and the runtime reads private fields of Pixi.
 * So two versions are worth a look as soon as they exist:
 *
 * - `latest`: the newest release, when it is the floor of the peer range or above it.
 * - The newest pre-release of the same major that is ahead of `latest`, by the date of its
 *   publish. Today there is none: the builds `8.23.0-dev.*` come before 8.23.0.
 *
 * It prints the list as JSON. In a job it also writes `list` to the outputs of its step.
 *
 * usage: node scripts/pixi-versions.mjs [--only=<version or dist-tag>]
 *
 * `--only` gives a list of that one entry and asks npm nothing.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const only = process.argv
    .slice(2)
    .find((arg) => arg.startsWith('--only='))
    ?.slice(7);
const manifest = JSON.parse(readFileSync(new URL('../packages/pixi-marrow/package.json', import.meta.url), 'utf8'));

/** The three numbers of a version, without its pre-release part. */
function numbers(version) {
    return version.split('-')[0].split('.').map(Number);
}

/** A number below zero when the release `a` is before the release `b`, zero when they are the same. */
function compare(a, b) {
    const [x, y] = [numbers(a), numbers(b)];

    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The versions to test, from what npm holds of pixi.js. */
function candidates() {
    const floor = /\d+\.\d+\.\d+/.exec(manifest.peerDependencies['pixi.js'])[0];
    const view = JSON.parse(
        execFileSync('npm', ['view', 'pixi.js', 'dist-tags', 'time', '--json'], {
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
            shell: process.platform === 'win32',
        }),
    );
    const latest = view['dist-tags'].latest;
    const list = compare(latest, floor) >= 0 ? [latest] : [];
    // a pre-release of 8.24.0 is ahead of the release 8.23.0. One of 8.23.0 is behind it
    const ahead = Object.keys(view.time)
        .filter((version) => version.includes('-') && numbers(version)[0] === numbers(floor)[0])
        .filter((version) => compare(version, latest) > 0 && compare(version, floor) > 0)
        .sort((a, b) => Date.parse(view.time[b]) - Date.parse(view.time[a]));

    if (ahead.length > 0) list.push(ahead[0]);
    console.log(
        `pixi-versions: the peer range starts at ${floor}, latest is ${latest}, ` +
            `${ahead.length > 0 ? `the newest pre-release ahead of it is ${ahead[0]}` : 'no pre-release is ahead of it'}`,
    );

    return list;
}

const list = JSON.stringify(only ? [only] : candidates());

if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `list=${list}\n`);
console.log(list);
