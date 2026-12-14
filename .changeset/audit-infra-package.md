---
'pixi-marrow': patch
---

The package now states the Node it supports, and its entry files carry a licence notice.

- `engines` asks for Node 20 or later. The command line tool and the Node entry points are tested from that version on. On an older Node the install warns, and it stops only when `engine-strict` is set. A browser bundle is not affected.
- Each entry file of `dist` starts with a comment that names the package, its version and the Spine Runtimes License Agreement. In the bundle of a game, esbuild keeps the comment one time. Rolldown drops it with the entry module.
- The description of the package on npm names the Canvas renderer too.
