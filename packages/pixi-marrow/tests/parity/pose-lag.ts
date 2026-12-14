import type { PoseEngine, TrackFields } from '../../src/core';
import type { Subject } from './pose-run';
import { DT, ODD, type PoseScript, script } from './pose-script';
import { type Dice, dice, randomFields, writeBone } from './pose-scripts-random';
import type { OfficialDriver, PoseDriver, PoseRigInfo } from './pose-shared';

/*
 * Updates that leave the pose behind: `PoseEngine.advance`, which the display object calls for a
 * skeleton that nothing draws and baked playback calls for a frame it writes itself. The tracks,
 * the events and the times move on as in an update, and the pose stays as it is.
 *
 * A command whose result depends on the pose first brings the pose to the current times. The
 * official core has no such update, so this file gives the official side one that does the same
 * with official calls only, see `OfficialDriver.advance`. Our side must then equal it to the bit
 * after every call. Next to a run of the official core that poses every update, our side must
 * show the same pose after the command, see pose-lag.test.ts.
 */

/** What the two sides of a lagging run share. */
export interface LagLink {
    /** True when the last update of our side left the pose behind. The official side then does the same. */
    advanced: boolean;
    /** How many updates left the pose behind so far. */
    lagged: number;
    /** How many updates posed the skeleton so far. */
    posed: number;
}

/** A link for one run of a script. */
export const lagLink = (): LagLink => ({ advanced: false, lagged: 0, posed: 0 });

/**
 * Our side with updates that leave the pose behind. An update is an `advance` when one entry
 * plays alone, see `PoseEngine.solo`, and `lags` says so for the number of the update.
 *
 * @param forgets Given when the other side poses every update: {@link EarlyOfficial.forgets} of
 * that side. An update for which it returns true is posed. The runner leaves the pose out of the
 * comparison after an update that lagged.
 */
export function laggingEngine(
    subject: Subject,
    engine: PoseEngine,
    link: LagLink,
    lags: (update: number) => boolean,
    forgets?: (dt: number) => boolean,
): Subject {
    let updates = 0;
    const update = (dt: number): void => {
        link.advanced = lags(updates++) && engine.solo() !== null && forgets?.(dt) !== true;
        if (link.advanced) {
            link.lagged++;
            engine.advance(dt);
        } else {
            link.posed++;
            engine.update(dt);
        }
    };
    const driver: PoseDriver = new Proxy(subject.driver, {
        get(target, key) {
            const value: unknown = Reflect.get(target, key);

            if (key === 'update') return update;

            // bound to the engine itself, so that the engine does not see the proxy
            return typeof value === 'function' ? value.bind(target) : value;
        },
        set: (target, key, value) => Reflect.set(target, key, value),
    });

    return forgets ? { ...subject, driver, behind: () => link.advanced } : { ...subject, driver };
}

/** An official side that poses every update, and can run an update before the runner asks for it. */
export interface EarlyOfficial {
    subject: Subject;
    /**
     * Runs the next update now, and says whether a slot forgot something in it. The official
     * `Slot.setAttachment` clears the deform and the sequence index of a slot that changes its
     * attachment. No later apply brings that back: a slot that shows the first attachment again
     * keeps both cleared. So what a slot holds can depend on an update that ran, and such an
     * update cannot be left out. `PoseEngine.advance` says so.
     */
    forgets(dt: number): boolean;
}

/** The official side for a run next to which our side lags. See {@link EarlyOfficial}. */
export function earlyOfficial(subject: Subject, driver: OfficialDriver): EarlyOfficial {
    let early = false;
    const proxy: PoseDriver = new Proxy(driver, {
        get(target, key) {
            const value: unknown = Reflect.get(target, key);

            if (key !== 'update') return typeof value === 'function' ? value.bind(target) : value;

            return (dt: number): void => {
                if (!early) driver.update(dt);
                early = false;
            };
        },
        set: (target, key, value) => Reflect.set(target, key, value),
    });

    return {
        subject: { ...subject, driver: proxy },
        forgets(dt) {
            const before = driver.read();
            const shown = before.attachments.map((ref) => JSON.stringify(ref));
            const held = shown.map(
                (_, slot) => before.deform[slot]?.length !== 0 || before.sequenceIndices[slot] !== -1,
            );

            driver.update(dt);
            early = true;

            return driver
                .read()
                .attachments.some((ref, slot) => held[slot] === true && JSON.stringify(ref) !== shown[slot]);
        },
    };
}

const sameList = (a: readonly number[], b: readonly number[]): boolean =>
    a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * The official side of {@link laggingEngine}. An update leaves the pose behind when that of our
 * side did. The skeleton is posed at the current times where `PoseEngine.advance` says that an
 * engine does it:
 *
 * - before `configure`, `clearTrack`, `clearTracks` and the three setup pose calls,
 * - before a skin call that changes the skin,
 * - before a write to a slot.
 */
export function laggingOfficial(subject: Subject, driver: OfficialDriver, link: LagLink): Subject {
    // the skins that are active. A driver spreads its skin calls into itself, so its own list is a copy that never moves
    let active: readonly number[] = [];
    const beforeSkins = (skins: readonly number[]): void => {
        if (!sameList(active, skins)) driver.catchUp();
        active = [...skins];
    };
    /** A call of the driver, after the skeleton is posed at the current times. */
    const caughtUp =
        <K extends keyof PoseDriver>(key: K) =>
        (...args: Parameters<PoseDriver[K] & ((...args: never[]) => unknown)>): unknown => {
            driver.catchUp();

            return Reflect.apply(driver[key] as (...args: unknown[]) => unknown, driver, args);
        };
    const calls: Partial<PoseDriver> = {
        update: (dt) => (link.advanced ? driver.advance(dt) : driver.update(dt)),
        configure: caughtUp('configure'),
        clearTrack: caughtUp('clearTrack'),
        clearTracks: caughtUp('clearTracks'),
        setupPose: caughtUp('setupPose'),
        setupPoseBones: caughtUp('setupPoseBones'),
        setupPoseSlots: caughtUp('setupPoseSlots'),
        setColor: caughtUp('setColor'),
        setDarkColor: caughtUp('setDarkColor'),
        setSkin(skin) {
            beforeSkins(skin === -1 ? [] : [skin]);
            driver.setSkin(skin);
        },
        setSkins(skins) {
            beforeSkins(skins);
            driver.setSkins(skins);
        },
    };
    const proxy: PoseDriver = new Proxy(driver, {
        get(target, key) {
            const own: unknown = Reflect.get(calls, key);
            const value: unknown = own ?? Reflect.get(target, key);

            return typeof value === 'function' && own === undefined ? value.bind(target) : value;
        },
        set: (target, key, value) => Reflect.set(target, key, value),
    });

    return {
        ...subject,
        driver: proxy,
        writeAttachment(slot, ref) {
            driver.catchUp();
            subject.writeAttachment(slot, ref);
        },
    };
}

const STEPS = [1 / 60, DT, ODD, 0.05, 0.1, 0.4] as const;
const MIXES = [0, 0.1, 0.25] as const;
const COLORS = [0, 0.25, 0.5, 1] as const;
const MODES = ['update', 'update', 'pose', 'none', 'reset'] as const;
const PLACES = [-60, 0, 12, 90] as const;

/** Fields of an entry that still plays alone: `PoseEngine.solo` asks for alpha 1 and no track end. */
function aloneFields({ chance, of }: Dice): TrackFields {
    const fields: TrackFields = {};

    if (chance(0.25)) fields.timeScale = of([0.5, 1.5, 3]);
    if (chance(0.15)) fields.reverse = true;
    if (chance(0.15)) fields.trackTime = of([0.1, 0.35, 2]);

    return fields;
}

/** Fields for an entry that plays already. Some end the time alone, and some change what the next apply mixes. */
function laterFields({ of }: Dice): TrackFields {
    return of<TrackFields>([
        { alpha: 0.5 },
        { alpha: 0.25, mixDuration: 0.2 },
        { timeScale: 2 },
        { trackTime: 0.3 },
        { trackEnd: 0.05 },
        { loop: false },
        { reverse: true },
        { animationStart: 0.1 },
        {},
    ]);
}

/** What a lagging script may do. */
export interface LagScriptOptions {
    /**
     * False leaves out what a run that poses every update cannot follow: physics, whose state
     * depends on every update that ran, and a write to a bone from outside the engine, which an
     * engine cannot see before it happens.
     */
    everything: boolean;
}

/**
 * A seeded script for updates that leave the pose behind. Most of the time one animation plays
 * alone on track 0, so that most updates can lag. Between the updates it makes every call an
 * engine takes, those that bring the pose to the current times and those that do not.
 */
export function lagScript(rig: PoseRigInfo, seed: string, { everything }: LagScriptOptions): PoseScript {
    const roll = dice(seed);
    const { below, chance, of } = roll;
    const animation = (): number => below(rig.animations.length);
    const loop = (): boolean => chance(0.6);
    const slot = (): number => below(rig.slots);
    const color = (): number => of(COLORS);
    /** The entry that plays alone, while no call since can have ended it. An engine hands an ended entry out again. */
    let live: number | undefined;

    return script(`lag, seed ${seed}`, (s) => {
        const ends =
            <A extends unknown[]>(call: (...args: A) => unknown) =>
            (...args: A): void => {
                live = undefined;
                call(...args);
            };
        const alone = (): void => {
            // nothing on another track, nothing queued and nothing to mix from
            s.clearTracks();
            s.defaultMix(0);
            live = s.set(0, animation(), loop(), aloneFields(roll));
        };
        const attach = (): void => {
            const ref =
                chance(0.2) || rig.entries.length === 0 ? null : (rig.entries[below(rig.entries.length)] ?? null);

            s.slotAttachment(ref?.slot ?? slot(), ref);
        };
        const dark = (): void => {
            const at = rig.darkSlots[below(rig.darkSlots.length)];

            if (at !== undefined) s.slotDark(at, color(), color(), color());
        };
        const skins = (): void => {
            if (rig.skins > 0) s.skins(chance(0.3) ? [] : [below(rig.skins), below(rig.skins)]);
        };
        const later = (): void => {
            const fields = laterFields(roll);

            if (live !== undefined) s.configure(live, fields);
            // an entry with a track end can end in the next update
            if (fields.trackEnd !== undefined) live = undefined;
        };
        // weight, call
        const calls: [number, () => void][] = [
            [30, () => s.update(of(STEPS), 1 + below(6))],
            [14, alone],
            [7, ends(() => s.clearTrack(0))],
            [3, ends(() => s.clearTracks())],
            [6, later],
            [4, () => s.skin(below(rig.skins + 1) - 1)],
            [3, skins],
            [6, attach],
            [5, () => s.slotColor(slot(), color(), color(), color(), color())],
            [2, dark],
            [2, () => s.setupPose()],
            [3, () => s.setupPoseBones()],
            [3, () => s.setupPoseSlots()],
            [3, ends(() => s.set(below(2), animation(), loop(), randomFields(rig, roll)))],
            [2, ends(() => s.add(0, animation(), loop(), of([0, 0.2]), {}))],
            [2, ends(() => s.setEmpty(0, of(MIXES)))],
            [1, ends(() => s.addEmpty(0, of(MIXES), 0))],
            [2, () => s.timeScale(of([0.5, 1, 1, 2]))],
            [1, () => s.place(of(PLACES), of(PLACES), of([1, -1, 0.6]), of([1, -1.5]))],
        ];
        const whole: [number, () => void][] = [
            [3, () => s.physics(of(MODES))],
            [1, () => s.physicsTranslate(of(PLACES), of(PLACES))],
            [3, () => writeBone(s, rig, roll)],
        ];
        const all = everything ? [...calls, ...whole] : calls;
        const total = all.reduce((sum, [weight]) => sum + weight, 0);

        if (!everything) s.physics('none');
        // what a slider poses has no applied pose in the official runtime before the first update
        s.update(0, 1);
        alone();
        for (let i = 0; i < 60; i++) {
            let left = below(total);

            for (const [weight, call] of all) {
                left -= weight;
                if (left < 0) {
                    call();
                    break;
                }
            }
        }
        s.timeScale(1);
        s.update(DT, 4);
    });
}

/** Which updates of a script lag: runs of up to eight, with posed updates between them. Seeded. */
export function lagRuns(seed: string): (update: number) => boolean {
    const { below } = dice(`${seed} runs`);
    const lags: boolean[] = [];

    return (update) => {
        while (lags.length <= update) {
            const run = 1 + below(8);
            const posed = below(3);

            for (let i = 0; i < run; i++) lags.push(true);
            for (let i = 0; i < posed; i++) lags.push(false);
        }

        return lags[update] === true;
    };
}
