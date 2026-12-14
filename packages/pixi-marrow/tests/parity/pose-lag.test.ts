import { beforeAll, describe, expect, it } from 'vitest';
import { createPoseEngine, importSkeleton, type SkeletonModel } from '../../src/core';
import { earlyOfficial, laggingEngine, laggingOfficial, lagLink, lagRuns, lagScript } from './pose-lag';
import { loadPoseRig } from './pose-official';
import { attachmentLabels, engineSubject, officialSubject, runScript } from './pose-run';
import type { OfficialPoseRig } from './pose-shared';
import { listPoseRigs } from './pose-synthetic';

/*
 * Updates that leave the pose behind, mixed with every command, on every fixture and every rig
 * made for the suite. See pose-lag.ts.
 */

/** The seeds of the scripts of one rig. */
const SEEDS = [1, 2, 3, 4, 5, 6];

describe.each(listPoseRigs())('$id', (source) => {
    let rig: OfficialPoseRig;
    let model: SkeletonModel;
    let labels: ReturnType<typeof attachmentLabels>;

    beforeAll(async () => {
        const files = source.read();

        rig = loadPoseRig(source.version, files);
        model = await importSkeleton(files.skeleton);
        labels = attachmentLabels(model);
    });

    /*
     * The official side lags too, with official calls only. A command that reads the pose first
     * applies the whole animation with the official `Animation.apply`. So our side must equal it
     * to the bit after every call: the bones, the slots, the deforms, the draw order, the sequence
     * indices, and after an update the world transforms, which the constraints, the sliders and
     * the physics make.
     */
    it('catches up as the official apply of the whole animation does', { timeout: 60_000 }, async () => {
        let lagged = 0;

        for (const seed of SEEDS) {
            const name = `${source.version}/${source.rig} ${seed}`;
            const engine = await createPoseEngine(model);
            const driver = rig.createDriver();
            const link = lagLink();
            const failure = runScript(
                lagScript(rig.info, name, { everything: true }),
                laggingEngine(engineSubject(engine, labels.ofObject), engine, link, lagRuns(name)),
                laggingOfficial(officialSubject(driver, labels.ofRef), driver, link),
                { everyCall: true },
            );

            if (failure !== null) expect.fail(`${source.id}, ${failure}`);
            lagged += link.lagged;
        }
        // a rig without an animation has nothing that plays alone
        if (rig.info.animations.length > 0) expect(lagged).toBeGreaterThan(20);
    });

    /*
     * The official side poses every update, as a game without `advance` does. After a command
     * that brought the pose to the current times, and after every posed update, our side must
     * show the pose of that run. Names, whole numbers and flags are equal. Numbers are equal
     * within rounding: the official timelines of 4.1 and 4.2 add the difference to the value the
     * pose holds, so the last bits of a value depend on the updates before it.
     *
     * What depends on every update that ran is left out. That is the physics, and an update in
     * which a slot forgets its deform or its sequence index.
     */
    it('shows after a lagging run what a run that posed every update shows', { timeout: 60_000 }, async () => {
        let lagged = 0;

        for (const seed of SEEDS) {
            const name = `${source.version}/${source.rig} every ${seed}`;
            const engine = await createPoseEngine(model);
            const driver = rig.createDriver();
            const official = earlyOfficial(officialSubject(driver, labels.ofRef), driver);
            const link = lagLink();
            const failure = runScript(
                lagScript(rig.info, name, { everything: false }),
                laggingEngine(engineSubject(engine, labels.ofObject), engine, link, lagRuns(name), official.forgets),
                official.subject,
                { within: 1e-9, worldWithin: 1e-6 },
            );

            if (failure !== null) expect.fail(`${source.id}, ${failure}`);
            lagged += link.lagged;
        }
        if (rig.info.animations.length > 0) expect(lagged).toBeGreaterThan(20);
    });
});
