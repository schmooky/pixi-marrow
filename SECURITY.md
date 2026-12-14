# Security

## Report a vulnerability

Report a vulnerability in private, through GitHub:

1. Open [Report a vulnerability](https://github.com/schmooky/pixi-marrow/security/advisories/new).
2. Describe the problem, the version of `pixi-marrow` and the steps that show it.
3. Attach the smallest skeleton or atlas file that shows it, if a file causes it.

Do not open a public issue for a vulnerability. A public issue tells everyone before a fix exists.

You get an answer in the advisory. When a fix is ready, a new version goes to npm and the advisory becomes public.

If that page does not open, private reporting is off for the repository. Then open an issue that says you have a report, and give no details in it. The maintainer answers there with a private channel.

## What counts

pixi-marrow reads skeleton and atlas files, and a game can load such files from a server. These are vulnerabilities:

- A file that makes a reader hang, or use memory without limit.
- A file that makes the runtime read or write outside its arrays.
- A file that makes the command line tool write outside the paths you gave it.
- A published package that holds code that is not in this repository.

A file that fails with a `MarrowError` is not a vulnerability. That is the answer the runtime gives to data it does not support.

## How the promise is checked

- A fuzz job feeds damaged skeleton, atlas, clip and image files to the readers of the built package. It runs on each pull request and each night. It fails on a hang, on a raw error and on too much memory. `pnpm fuzz` runs it on your machine.
- The release workflow publishes from a runner with a provenance statement. `npm audit signatures` checks that statement for the versions you installed. The versions up to 0.4.0 were published by hand and carry none.

## Supported versions

Only the newest version on npm gets fixes. Before 1.0 that is the newest `0.x` version under the tag `latest`. A pre-release under the tag `next` gets its fixes in the next pre-release.

After 1.0.0, the `0.x` versions get no fixes. That includes security problems. Move to the newest version.

The package supports Node 20 and later for its command line tool and its Node entry points, TypeScript 5.4 and later, and `pixi.js` from 8.23.0. A fault that shows only below these versions gets no fix.
