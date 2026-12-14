import { describe, expect, it } from 'vitest';
import { createPoseEngine, importSkeleton } from '../../src/core';

/*
 * A chain of bones far deeper than a rig has, with a constraint at its end. The official update
 * cache sorts a bone after its parents by a call for each, and ends with a RangeError of the
 * JavaScript engine. A pose engine sorts the chain without a call for each bone.
 */

/** A chain of `depth` bones below the root, and a transform constraint that reads its last bone. */
function chain(version: string, depth: number): string {
    const bones: object[] = [{ name: 'root' }, { name: 'free', parent: 'root' }];
    const constraint = { name: 't', order: 0, bones: ['free'], target: `c${depth - 1}`, source: `c${depth - 1}` };

    for (let i = 0; i < depth; i++) bones.push({ name: `c${i}`, parent: i === 0 ? 'root' : `c${i - 1}`, x: 1 });

    return JSON.stringify({
        skeleton: { spine: version },
        bones,
        slots: [],
        ...(version.startsWith('4.3')
            ? { constraints: [{ type: 'transform', ...constraint, properties: { x: { to: { x: {} } } } }] }
            : { transform: [constraint] }),
        skins: [{ name: 'default' }],
        animations: { a: { bones: { c0: { rotate: [{ time: 0 }, { time: 1, value: 10 }] } } } },
    });
}

describe.each(['4.1.24', '4.2.24', '4.3.39-beta'])('a bone chain of a Spine %s skeleton', (version) => {
    it.each([6000, 12_000, 30_000])('is posed at a depth of %d', { timeout: 120_000 }, async (depth) => {
        const engine = await createPoseEngine(await importSkeleton(chain(version, depth)));

        engine.setAnimation(0, 0, true);
        for (let i = 0; i < 3; i++) engine.update(1 / 30);
        // the constrained bone follows the end of the chain
        expect(Number.isFinite(engine.state.world[6 + 4])).toBe(true);
        expect(engine.state.world[6 + 4]).not.toBe(0);
        // a skin change sorts the cache once more
        engine.setSkin(-1);
        engine.update(1 / 30);
    });
});
