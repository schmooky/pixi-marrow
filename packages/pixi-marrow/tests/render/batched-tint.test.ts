import { Container } from 'pixi.js';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AttachmentData } from '../../src/model/attachments';
import { loadClipCode } from '../../src/render/clip-code';
import { expectBatch, type Family, loadFamily, populate } from './batch-check';
import { expectClippedBatch } from './batch-clip-check';
import {
    batcherOf,
    bodyOf,
    createStage,
    elementOf,
    readRuns,
    readVertex,
    type Stage,
    watchUploads,
} from './batch-stage';
import { kernelPositions, play, type Rig, step, visibleSlots } from './rig';

/*
 * The tint of the display object in a batch. Every vertex carries it, and a batch keeps the
 * vertices of a slot that is hidden. So a slot that shows again must not draw with the tint the
 * display object had when the slot was written last.
 */

beforeAll(async () => {
    await loadClipCode();
});

/** One rig of a family on a stage, below a holder, after its first frame. */
async function stageOne(family: Family): Promise<{ stage: Stage; holder: Container; rig: Rig }> {
    const stage = createStage();
    const holder = new Container();

    stage.root.addChild(holder);
    const [rig] = await populate(stage, family, 1);

    if (rig === undefined) throw new Error('no rig');
    holder.addChild(rig.view.container);
    step(rig, 0);
    stage.render();

    return { stage, holder, rig };
}

/** The tint Pixi computed for the display object of a rig, as a vertex carries it. */
const tintOf = (rig: Rig): number => (bodyOf(rig.view)?.groupColorAlpha ?? 0) >>> 0;

/** The tints of the vertices a rig draws that are not the tint of its display object. */
function staleTints(rig: Rig): number[] {
    const tint = tintOf(rig);
    const drawn = new Set(readRuns(rig.view).flat());

    return [...drawn].map((vertex) => readVertex(rig.view, vertex).tint).filter((held) => held !== tint);
}

/** What the batch holds for every vertex a rig draws: its place, what it samples and its colors. */
const drawnVertices = (rig: Rig): unknown[] =>
    readRuns(rig.view)
        .flat()
        .map((vertex) => readVertex(rig.view, vertex));

/** How the display object is tinted while a slot is hidden: by itself, or by a parent. */
const TINTS: Record<string, (own: Container, holder: Container) => void> = {
    alpha: (own) => {
        own.alpha = 0.5;
    },
    'alpha 0': (own) => {
        own.alpha = 0;
    },
    tint: (own) => {
        own.tint = 0x336699;
    },
    'parent alpha': (_own, holder) => {
        holder.alpha = 0.25;
    },
    'parent tint': (_own, holder) => {
        holder.tint = 0x404040;
    },
};

/** Hides a slot of a rig, by its attachment or by its alpha. Returns the call that shows it again. */
function hideSlot(rig: Rig, slot: number, attachment: AttachmentData | null, byAlpha: boolean): () => void {
    const { engine } = rig;
    const [r = 0, g = 0, b = 0, a = 0] = engine.state.colors.subarray(slot * 4, slot * 4 + 4);

    if (byAlpha) engine.setColor(slot, r, g, b, 0);
    else engine.setAttachment(slot, null);

    return (): void => {
        if (byAlpha) engine.setColor(slot, r, g, b, a);
        else engine.setAttachment(slot, attachment);
    };
}

describe('the tint of a slot that shows again in the batched mode', () => {
    it.each(['no attachment', 'slot alpha 0'].flatMap((hide) => Object.keys(TINTS).map((how) => [hide, how])))(
        'is the tint of the display object: hidden by %s, then %s',
        async (hide, how) => {
            const family = await loadFamily('4.2/speedy-ess.skel');
            const { stage, holder, rig } = await stageOne(family);
            const { view } = rig;
            const [{ slot, attachment } = { slot: -1, attachment: null }] = visibleSlots(rig).slice(3);
            const first = elementOf(view).layout.at[slot] ?? -1;
            const vertices = attachment === null ? 0 : kernelPositions(rig, slot, attachment).length / 2;
            const frame = (): void => {
                step(rig, 0);
                stage.render();
            };

            expect(readVertex(view, first).tint).toBe(0xffffffff);
            const show = hideSlot(rig, slot, attachment, hide === 'slot alpha 0');

            frame();
            TINTS[how ?? '']?.(view.container, holder);
            frame();
            const builds = stage.counts.builds;
            const written = view.stats.uploadBytes.statics;

            show();
            frame();
            expect(tintOf(rig)).not.toBe(0xffffffff);
            expect(readVertex(view, first).tint).toBe(tintOf(rig));
            expect(staleTints(rig)).toEqual([]);
            expectBatch(rig);
            // the slot alone was written into its room, and Pixi built nothing again for it
            expect(stage.counts.builds).toBe(builds);
            expect(vertices).toBeGreaterThan(0);
            expect(view.stats.uploadBytes.statics - written).toBe(vertices * batcherOf(view).staticWords * 4);
        },
    );

    it('writes no position again for another tint, and nothing for a tint that stays', async () => {
        const family = await loadFamily('4.2/speedy-ess.skel');
        const { stage, rig } = await stageOne(family);
        const { engine, view } = rig;
        const [{ slot } = { slot: -1 }] = visibleSlots(rig).slice(3);
        const uploads = watchUploads(batcherOf(view));

        engine.setAttachment(slot, null);
        step(rig, 0);
        stage.render();
        const { positions, positionBytes, statics } = uploads;

        view.container.alpha = 0.5;
        stage.render();
        // the pose rests: another tint writes the static data of the visible slots and no position
        expect(uploads).toMatchObject({ positions, positionBytes, statics: statics + 1 });
        expect(view.stats.tintRewrites).toBe(1);
        stage.render();
        stage.render();
        expect(uploads).toMatchObject({ positions, positionBytes, statics: statics + 1 });
        expect(view.stats.tintRewrites).toBe(1);
        expectBatch(rig);
    });

    it.each([
        ['4.2/owl-pro.skel', 'blink'],
        ['4.3/owl-pro.skel', 'blink'],
        ['4.2/alien-pro.skel', 'death'],
        ['4.2/raptor-pro.skel', 'gun-holster'],
        ['4.3/celestial-circus-pro.skel', 'wind-idle'],
    ])('draws no vertex of %s in %s with an old tint after a fade', async (id, animation) => {
        const family = await loadFamily(id);
        const index = family.model.animations.findIndex((candidate) => candidate.name === animation);
        const frames = Math.ceil(((family.model.animations[index]?.duration ?? 0) * 2) / (1 / 30));
        let stale = 0;
        let checked = 0;

        // the fade ends at another place of the animation in every turn: its attachment keys hide slots and show them again
        for (let ends = 2; ends < frames; ends += Math.max(3, Math.ceil(frames / 16))) {
            const { stage, rig } = await stageOne(family);

            play(rig, animation);
            step(rig, 0);
            stage.render();
            const builds = stage.counts.builds;

            for (let frame = 0; frame < frames; frame++) {
                if (frame <= ends && frame > ends - 5) rig.view.container.alpha = 1 - (frame - ends + 6) / 10;
                step(rig, 1 / 30);
                stage.render();
                checked++;
                if (staleTints(rig).length > 0) stale++;
            }
            expect(tintOf(rig)).not.toBe(0xffffffff);
            expectBatch(rig);
            expect(stage.counts.builds).toBe(builds);
            rig.view.destroy();
        }
        expect(checked).toBeGreaterThan(60);
        expect(stale).toBe(0);
    });

    it('holds with the entries it keeps what a batch holds that is built anew in every frame', async () => {
        const family = await loadFamily('4.2/alien-pro.skel');
        // on: the batch keeps what it holds. Off: Pixi builds the instructions in every frame, and the skeleton writes all it shows
        const kept = await stageOne(family);
        const anew = await stageOne(family);
        const frameOf = ({ rig, stage }: { rig: Rig; stage: Stage }, frame: number, build: boolean): void => {
            const own = rig.view.container;

            if (frame % 7 === 0) own.alpha = 1 - (frame % 21) / 30;
            if (frame % 11 === 0) own.tint = frame % 22 === 0 ? 0xffffff : 0x8040c0;
            step(rig, frame < 0 ? 0 : 1 / 30);
            if (build) stage.root.addChild(new Container());
            stage.render();
        };

        for (const { rig } of [kept, anew]) play(rig, 'death');
        frameOf(kept, -1, false);
        frameOf(anew, -1, false);
        const builds = kept.stage.counts.builds;

        for (let frame = 0; frame < 120; frame++) {
            frameOf(kept, frame, false);
            frameOf(anew, frame, true);
            expect(drawnVertices(kept.rig), `frame ${frame}`).toEqual(drawnVertices(anew.rig));
        }
        expect(kept.stage.counts.builds).toBe(builds);
        expect(anew.stage.counts.builds).toBe(builds + 120);
    });
});

describe('the tint of cut triangles in the batched mode', () => {
    it.each([
        ['4.2/spineboy-pro.skel', 'portal'],
        ['4.3/spineboy-pro.skel', 'portal'],
        ['4.2/tank-pro.skel', 'shoot'],
    ])('is the tint of the display object in every frame of %s in %s', async (id, animation) => {
        const family = await loadFamily(id);

        for (const dimAt of [5, 20, 40, 60, 80, 100]) {
            const { stage, rig } = await stageOne(family);
            let stale = 0;
            let clipped = 0;

            play(rig, animation);
            for (let frame = 0; frame < 140; frame++) {
                step(rig, 1 / 60);
                // the display object dims in a frame in which the pose cut the triangles before
                if (frame === dimAt) rig.view.container.alpha = 0.3;
                stage.render();
                if (rig.view.parts.seen.clipped === 0 || elementOf(rig.view).resized) continue;
                clipped++;
                if (staleTints(rig).length > 0) stale++;
            }
            expect(clipped).toBeGreaterThan(0);
            expect(stale).toBe(0);
            rig.view.destroy();
        }
    });

    it('stays right when the display object dims in the frame of the last pose', async () => {
        const family = await loadFamily('4.2/spineboy-pro.skel');
        const { stage, rig } = await stageOne(family);

        play(rig, 'portal');
        // one turn, after which the batch has the room the clips need
        for (let frame = 0; frame < 240; frame++) {
            step(rig, 1 / 60);
            stage.render();
        }
        // until the batch holds cut triangles: the portal cuts the hero while he comes out of it
        for (let frame = 0; frame < 240 && elementOf(rig.view).clipUsed < 100; frame++) {
            step(rig, 1 / 60);
            stage.render();
        }
        expect(rig.view.parts.seen.clipped).toBeGreaterThan(0);
        expect(expectClippedBatch(rig).cut).toBeGreaterThan(0);
        const builds = stage.counts.builds;

        // one more pose, and another tint before Pixi draws it: then the pose rests
        step(rig, 1 / 60);
        rig.view.container.alpha = 0.4;
        stage.render();
        expect(stage.counts.builds).toBe(builds);
        expect(tintOf(rig)).not.toBe(0xffffffff);
        expect(elementOf(rig.view).clipUsed).toBeGreaterThan(0);
        expect(expectClippedBatch(rig).cut).toBeGreaterThan(0);
        expect(staleTints(rig)).toEqual([]);
        stage.render();
        expect(staleTints(rig)).toEqual([]);
    });
});
