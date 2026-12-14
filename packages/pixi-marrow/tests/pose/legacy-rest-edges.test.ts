import { describe, expect, it } from 'vitest';
import { createPoseEngine, importSkeleton } from '../../src/core';
import { loadPoseRig } from '../parity/pose-official';
import { attachmentLabels, engineSubject, officialSubject, runScript } from '../parity/pose-run';
import { type PoseScript, script } from '../parity/pose-script';

/*
 * Constraints of the legacy engine that must not rest, although nothing they read changed in the
 * update: their result is their own input in the next update. The official core runs every
 * constraint in every update, and each case here is compared with it.
 */

const VERSIONS = ['4.1', '4.2'] as const;
const DT = 1 / 30;
const ATLAS = ['page.png', 'size: 4, 4', 'filter: Linear, Linear', ''].join('\n');

/** Runs a script on the engine and on the official core. Returns where they differ, or null. */
async function versusOfficial(version: (typeof VERSIONS)[number], skeleton: string, steps: PoseScript) {
    const model = await importSkeleton(skeleton);
    const labels = attachmentLabels(model);
    const driver = loadPoseRig(version, { skeleton, atlas: ATLAS }).createDriver();

    return runScript(
        steps,
        engineSubject(await createPoseEngine(model), labels.ofObject),
        officialSubject(driver, labels.ofRef),
    );
}

/** Six path vertices, each weighted to one bone: the count, the bone, x, y and the weight. */
function weighted(flat: readonly number[], bone: number, lift = 0): number[] {
    const vertices: number[] = [];

    for (let i = 0; i < flat.length; i += 2) vertices.push(1, bone, Number(flat[i]), Number(flat[i + 1]) + lift, 1);

    return vertices;
}

/**
 * A path constraint with a rotation offset whose path is weighted. The official update cache
 * sorts the bone of the slot before the constraint only for a path without weights. So here the
 * bone of the slot is posed after the constraint, and the constraint reads the world transform
 * that the bone had in the update before, for the sign of the offset. In the first update that
 * is all zeros.
 */
function lateSlotBone(version: string, mirrored: boolean): string {
    const line = weighted([-10, 0, 0, 0, 10, 0, 90, 30, 100, 30, 110, 30], 1);

    return JSON.stringify({
        skeleton: { spine: `${version}.24` },
        bones: [
            { name: 'root' },
            { name: 'weight', parent: 'root' },
            { name: 'rider', parent: 'root', length: 20 },
            { name: 'holder', parent: 'root', x: 5, ...(mirrored ? { scaleX: -1 } : {}) },
        ],
        slots: [{ name: 'track', bone: 'holder', attachment: 'line' }],
        path: [{ name: 'ride', order: 0, bones: ['rider'], target: 'track', position: 0.5, rotation: 40 }],
        skins: [
            {
                name: 'default',
                attachments: { track: { line: { type: 'path', vertexCount: 6, vertices: line, lengths: [105] } } },
            },
        ],
        animations: {
            none: {},
            flip: { bones: { holder: { scale: [{ time: 0 }, { time: 0.1, x: -1, curve: 'stepped' }] } } },
        },
    });
}

/** A skin bone that a transform constraint with half mixes writes although no skin lists it, and an active bone below it. */
function unlistedBone(version: string): string {
    return JSON.stringify({
        skeleton: { spine: `${version}.24` },
        bones: [
            { name: 'root' },
            { name: 'target', parent: 'root', x: 50, y: 20, rotation: 60 },
            { name: 'arm', parent: 'root', length: 20, skin: true },
            { name: 'hand', parent: 'arm', x: 20, length: 10 },
        ],
        slots: [{ name: 's', bone: 'hand' }],
        transform: [
            {
                name: 'follow',
                order: 0,
                bones: ['arm'],
                target: 'target',
                mixRotate: 0.5,
                mixX: 0.5,
                mixY: 0.5,
                mixScaleX: 0,
                mixScaleY: 0,
                mixShearY: 0,
            },
        ],
        skins: [{ name: 'default' }, { name: 'armed', bones: ['arm'] }],
        animations: { still: { bones: { target: { translate: [{ x: 1, y: 1 }] } } }, none: {} },
    });
}

/**
 * The slot of a path constraint shows a path that a skin stores under another slot. It is
 * weighted to a bone that no path of the slot of the constraint follows, and an animation moves
 * that bone.
 */
function foreignPath(version: string): string {
    const flat = [-10, 0, 0, 0, 10, 0, 90, 0, 100, 0, 110, 0];

    return JSON.stringify({
        skeleton: { spine: `${version}.24` },
        bones: [{ name: 'root' }, { name: 'rider', parent: 'root', length: 20 }, { name: 'weight', parent: 'root' }],
        slots: [
            { name: 'track', bone: 'root', attachment: 'own' },
            { name: 'shelf', bone: 'root' },
        ],
        path: [{ name: 'ride', order: 0, bones: ['rider'], target: 'track', position: 0.5 }],
        skins: [
            {
                name: 'default',
                attachments: {
                    track: { own: { type: 'path', vertexCount: 6, vertices: flat, lengths: [100] } },
                    shelf: { other: { type: 'path', vertexCount: 6, vertices: weighted(flat, 2, 5), lengths: [100] } },
                },
            },
            { name: 'second' },
        ],
        animations: { lift: { bones: { weight: { translate: [{ time: 0 }, { time: 1, x: 40, y: 80 }] } } } },
    });
}

describe.each(VERSIONS)('constraints of a Spine %s skeleton that read their own last result', (version) => {
    it('a path constraint reads the bone of its slot, which is posed after it: at rest from the first update', async () => {
        const steps = script('rest', (s) => s.update(DT, 6));

        expect(await versusOfficial(version, lateSlotBone(version, false), steps)).toBeNull();
    });

    it('a path constraint reads the bone of its slot, which an animation mirrors', async () => {
        const steps = script('flip', (s) => {
            s.set(0, 1, false);
            s.update(DT, 12);
        });

        expect(await versusOfficial(version, lateSlotBone(version, false), steps)).toBeNull();
    });

    it.each([false, true])('as the display object sets the engine up, slot bone mirrored: %s', async (mirrored) => {
        const steps = script('y down', (s) => {
            s.place(0, 0, 1, -1);
            s.yDown(true);
            s.update(DT, 6);
        });

        expect(await versusOfficial(version, lateSlotBone(version, mirrored), steps)).toBeNull();
    });

    it('a transform constraint with half mixes writes a bone that no skin lists: without an animation', async () => {
        const steps = script('rest', (s) => s.update(DT, 90));

        expect(await versusOfficial(version, unlistedBone(version), steps)).toBeNull();
    });

    it('a transform constraint with half mixes writes a bone that no skin lists: with an animation that stands still', async () => {
        const steps = script('still', (s) => {
            s.set(0, 0, true);
            s.update(DT, 90);
        });

        expect(await versusOfficial(version, unlistedBone(version), steps)).toBeNull();
    });

    it('a path of another slot is followed, also when only the bone it is weighted to moves', async () => {
        const steps = script('foreign path', (s) => {
            s.update(DT, 2);
            s.slotAttachment(0, { skin: 0, slot: 1, name: 'other' });
            s.set(0, 0, false);
            s.update(DT, 20);
        });

        expect(await versusOfficial(version, foreignPath(version), steps)).toBeNull();
    });
});

describe.each(VERSIONS)('a path of another slot in a Spine %s skeleton', (version) => {
    it('is followed again after the slot showed its own path in between', async () => {
        const steps = script('there and back', (s) => {
            s.slotAttachment(0, { skin: 0, slot: 1, name: 'other' });
            s.set(0, 0, true);
            s.update(DT, 8);
            s.slotAttachment(0, { skin: 0, slot: 0, name: 'own' });
            s.update(DT, 8);
            s.slotAttachment(0, { skin: 0, slot: 1, name: 'other' });
            s.update(DT, 40);
        });

        expect(await versusOfficial(version, foreignPath(version), steps)).toBeNull();
    });

    // the official update cache is sorted again then, and for the path that the slot shows
    it('has the official update order after a change of skin', async () => {
        const steps = script('skin', (s) => {
            s.slotAttachment(0, { skin: 0, slot: 1, name: 'other' });
            s.skin(1);
            s.set(0, 0, true);
            s.update(DT, 20);
            s.slotAttachment(0, { skin: 0, slot: 0, name: 'own' });
            s.update(DT, 20);
            s.skin(-1);
            s.update(DT, 20);
        });

        expect(await versusOfficial(version, foreignPath(version), steps)).toBeNull();
    });
});
