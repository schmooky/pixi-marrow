#!/usr/bin/env node
/**
 * The `pixi-marrow` command line tool: `pixi-marrow info <skeleton>`,
 * `pixi-marrow typegen <skeleton>`, `pixi-marrow outlines <atlas>`, `pixi-marrow rules` and
 * `pixi-marrow diagnose <tree.json>`. The work is done by runCli from pixi-marrow/optimize.
 *
 * This file checks the version of Node before it loads anything else, so its own syntax stays
 * that of old versions: no top-level await and no optional chaining. An error ends the tool with
 * one line and the exit code 1, never with a stack trace.
 */
import { readFileSync, writeFileSync } from 'node:fs';

/** The lowest major version of Node that the tool runs on. `engines` of package.json states the same. */
const LOWEST_NODE = 20;

/** Prints one line for an error, whatever its message holds, and sets the exit code 1. */
function fail(error) {
    const message = error instanceof Error ? error.message : String(error);

    console.error(`pixi-marrow: ${message.replace(/\s*[\r\n]+\s*/g, ' ')}`);
    process.exitCode = 1;
}

if (Number(process.versions.node.split('.')[0]) < LOWEST_NODE) {
    fail(`this tool needs Node ${LOWEST_NODE} or newer, and this is Node ${process.versions.node}.`);
} else {
    import('../dist/optimize.js')
        .then(({ runCli }) =>
            runCli(process.argv.slice(2), {
                // a copy, because Node hands out small files as views into a shared pool
                read: (path) =>
                    path.endsWith('.json') ? readFileSync(path, 'utf8') : new Uint8Array(readFileSync(path)),
                write: (path, text) => writeFileSync(path, text),
                print: (line) => console.log(line),
                printError: (line) => console.error(line),
                version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
            }),
        )
        .then((code) => {
            process.exitCode = code;
        }, fail);
}
