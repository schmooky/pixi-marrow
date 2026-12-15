---
'pixi-marrow': major
---

pixi-marrow 1.0. From this version on, the public API follows semantic versioning: a change that breaks a game waits for the next major version.

- The promise covers every export of every entry point, as `api.md` lists them. Members with the tag `@experimental` are outside it. The page "Versions and support" names them.
- The page "Versions and support" states the supported ranges of PixiJS, Node, TypeScript and Spine data, and how an API goes away.
- The 0.x versions get no fixes from now on.

Read the other changes of this release before an update from 0.4. Some calls now throw for values that they took before, and some types are stricter.
