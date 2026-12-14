import { Container, Texture, Ticker } from 'pixi.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadIdleCode } from '../../src/api/idle-cache';
import { MarrowAsset, MarrowError, type MarrowEvent, MarrowSpine, type Track } from '../../src/index';
import { loadAttachCode } from '../../src/render/attach-code';
import { FRAME, fixtureAsset, holdTicker, importRig, VERSIONS } from './helpers';
import { fakeRenderer, frame, stageOf } from './idle-stage';

/*
 * What the audit before 1.0.0 found: calls that a game can make by mistake, and what the display
 * object does with them. A wrong call throws a `MarrowError` before it changes anything.
 */

function thrownBy(run: () => unknown): MarrowError {
    try {
        run();
    } catch (error) {
        if (error instanceof MarrowError) return error;
        throw error;
    }
    throw new Error('nothing was thrown');
}

/** Calls a method with arguments TypeScript would refuse, as untyped code can. */
function loosely(target: object, method: string, ...args: unknown[]): MarrowError {
    return thrownBy(() => Reflect.apply(Reflect.get(target, method), target, args));
}

/** Why a track ended, or `pending` while it has not. */
async function endOf(track: Track): Promise<string> {
    return Promise.race([track.finished, new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 0))]);
}

describe.each(VERSIONS)('wrong calls on a Spine %s skeleton', (version) => {
    let asset: MarrowAsset;
    const made: MarrowSpine[] = [];

    function create(options: ConstructorParameters<typeof MarrowSpine>[1] = {}): MarrowSpine {
        const spine = new MarrowSpine(asset, { autoUpdate: false, ...options });

        made.push(spine);

        return spine;
    }

    beforeAll(async () => {
        asset = await fixtureAsset(`${version}/spineboy-pro.skel`);
        holdTicker();
    });

    afterEach(() => {
        for (const spine of made.splice(0)) spine.destroy();
        vi.restoreAllMocks();
    });

    describe('stop', () => {
        it.each([
            [1, 'The options of stop got 1.'],
            [null, 'The options of stop got null.'],
            ['all', 'The options of stop got "all".'],
            [[], 'The options of stop got .'],
            [{ trak: 1 }, '"trak" is not an option of stop.'],
            [{ track: '1' }, 'track got "1".'],
            [{ track: -1 }, 'track got -1.'],
            [{ track: 1.5 }, 'track got 1.5.'],
            [{ track: Number.NaN }, 'track got NaN.'],
            [{ mix: '0.2' }, 'mix got "0.2".'],
            [{ mix: Number.NaN }, 'mix got NaN.'],
            [{ mix: Number.POSITIVE_INFINITY }, 'mix got Infinity.'],
            [{ mix: -1 }, 'mix got -1.'],
        ])('throws for %j and stops nothing', async (options, message) => {
            const spine = create();
            const walk = spine.play('walk', { loop: true });
            const aim = spine.play('aim', { track: 1, loop: true });

            spine.update(FRAME);
            const clearTracks = vi.spyOn(spine.engine, 'clearTracks');
            const clearTrack = vi.spyOn(spine.engine, 'clearTrack');
            const setEmpty = vi.spyOn(spine.engine, 'setEmptyAnimation');
            const error = loosely(spine, 'stop', options);

            expect(error.code).toBe('invalid-option');
            expect(error.message).toContain(message);
            expect(clearTracks).not.toHaveBeenCalled();
            expect(clearTrack).not.toHaveBeenCalled();
            expect(setEmpty).not.toHaveBeenCalled();
            for (let i = 0; i < 30; i++) spine.update(FRAME);
            expect([await endOf(walk), await endOf(aim)]).toEqual(['pending', 'pending']);
            expect(walk.time).toBeCloseTo(31 * FRAME, 5);
        });

        it('stops one track, every track, and a track that holds nothing, with and without a mix', async () => {
            const spine = create();
            const walk = spine.play('walk', { loop: true });
            const aim = spine.play('aim', { track: 1, loop: true });

            spine.update(FRAME);
            // a track that plays nothing
            expect(() => spine.stop({ track: 5 })).not.toThrow();
            spine.stop({ track: 1, mix: 0 });
            expect([await endOf(walk), await endOf(aim)]).toEqual(['pending', 'stopped']);
            spine.stop({ mix: 0.1 });
            for (let i = 0; i < 12; i++) spine.update(FRAME);
            expect(await endOf(walk)).toBe('stopped');
            expect(() => spine.stop()).not.toThrow();
        });

        it('on a handle stops its whole track, and nothing once another animation took its place', async () => {
            const spine = create();
            const walk = spine.play('walk', { loop: true });
            const queued = spine.queue('run', { loop: true, delay: 5 });

            spine.update(FRAME);
            // the handle of a queued animation names the track: what plays there stops too
            queued.stop();
            expect([await endOf(walk), await endOf(queued)]).toEqual(['stopped', 'stopped']);

            const jump = spine.play('jump', { loop: true });

            spine.update(FRAME);
            const run = spine.play('run', { loop: true, mix: 0.5 });

            spine.update(FRAME);
            // jump mixes out: it holds the track no more
            jump.stop();
            for (let i = 0; i < 5; i++) spine.update(FRAME);
            expect(await endOf(run)).toBe('pending');
            expect(run.time).toBeGreaterThan(0);
            for (let i = 0; i < 40; i++) spine.update(FRAME);
            expect([await endOf(jump), await endOf(run)]).toEqual(['interrupted', 'pending']);
            // the options of the handle are checked as those of the display object
            expect(loosely(run, 'stop', { mix: -1 }).message).toContain('mix got -1.');
            expect(await endOf(run)).toBe('pending');
            run.stop();
            expect(await endOf(run)).toBe('stopped');
        });
    });

    describe('update', () => {
        it.each([-0.5, -1e-9, Number.NaN, Number.POSITIVE_INFINITY, '1', null, undefined, true])(
            'throws for %j seconds and leaves the time and the pacing as they were',
            (seconds) => {
                const spine = create({ updateRate: 30 });
                const control = create({ updateRate: 30 });
                const tracks = [spine, control].map((hero) => hero.play('walk', { loop: true }));

                for (const hero of [spine, control]) hero.update(FRAME);
                const error = loosely(spine, 'update', seconds);

                expect(error.code).toBe('invalid-option');
                expect(error.message).toContain('update seconds got');
                // the updates after it pose as those of an object that never got the call
                for (let i = 0; i < 60; i++) {
                    spine.update(FRAME);
                    control.update(FRAME);
                    expect(tracks[0]?.time).toBe(tracks[1]?.time);
                }
                expect(spine.stats.skips).toBe(control.stats.skips);
                spine.bone('root').x = 123;
                spine.update(0);
                expect(spine.bone('root').worldX).toBe(123);
            },
        );

        it('takes 0 and -0, and never throws from the ticker when its time runs backward', () => {
            const listeners: [(clock: { deltaMS: number }) => void, unknown][] = [];
            const ticker = {
                add: (listener: (clock: { deltaMS: number }) => void, context?: unknown) =>
                    listeners.push([listener, context]),
                remove: () => undefined,
            };
            const spine = create({ autoUpdate: true, ticker });
            const walk = spine.play('walk', { loop: true });
            const tick = (deltaMS: number): void => {
                for (const [listener, context] of listeners) listener.call(context, { deltaMS });
            };

            expect(() => spine.update(0)).not.toThrow();
            expect(() => spine.update(-0)).not.toThrow();
            tick(100);
            expect(walk.time).toBeCloseTo(0.1, 5);
            // a ticker with a speed below 0 passes such a time: the tick passes no time
            expect(() => tick(-500)).not.toThrow();
            expect(walk.time).toBeCloseTo(0.1, 5);
            tick(100);
            expect(walk.time).toBeCloseTo(0.2, 5);
        });
    });

    describe('the children', () => {
        it('keeps what draws the skeleton through removeChildren, and returns what the game added', () => {
            const spine = create({ offscreen: 'pause' });
            const [first, second] = [new Container(), new Container()];

            spine.addChild(first, second);
            const before = spine.children.filter((child) => child.label?.startsWith('marrow-'));

            expect(before.map((child) => child.label)).toEqual(['marrow-skeleton', 'marrow-pacing']);
            // Pixi lists what it removed from the last child to the first
            expect(spine.removeChildren()).toEqual([second, first]);
            // the same nodes, in the same order
            expect(spine.children).toEqual(before);
            expect([first.parent, second.parent]).toEqual([null, null]);
            spine.play('walk');
            expect(() => spine.update(FRAME)).not.toThrow();
            expect(spine.stats.vertices).toBeGreaterThan(0);
            // a range, as Pixi takes one
            spine.addChild(first, second);
            expect(spine.removeChildren(3)).toEqual([second]);
            expect(spine.children).toEqual([...before, first]);
            expect(spine.removeChildren(0, 1)).toEqual([]);
            expect(spine.children).toEqual([...before, first]);
        });

        it('draws on with the idle cache after removeChildren, and after the game took the view out', async () => {
            await loadIdleCode();
            const spine = create({ idleCache: 'auto' });

            stageOf(spine);
            const fake = fakeRenderer(spine);
            const view = spine.children.find((child) => child.label === 'marrow-skeleton');

            spine.removeChildren();
            expect(() => {
                for (let i = 0; i < 80; i++) frame(spine, fake);
            }).not.toThrow();
            expect(view?.parent).toBe(spine);
            // the one way to take the view out is to name it: the object throws nothing then
            if (view !== undefined) spine.removeChild(view);
            expect(() => {
                for (let i = 0; i < 80; i++) frame(spine, fake);
            }).not.toThrow();
        });

        it('lets Pixi take every child when the object is destroyed', () => {
            const spine = create();
            const child = spine.addChild(new Container());

            spine.destroy({ children: true });
            expect(spine.children).toEqual([]);
            expect(child.destroyed).toBe(true);
        });
    });

    describe('after destroy()', () => {
        it('throws destroyed from every member that would change the object, and changes nothing', () => {
            const spine = create();

            spine.play('walk');
            spine.update(FRAME);
            const { timeScale, defaultMix, physics } = spine;
            const mode = spine.renderMode;

            spine.destroy();
            const writes: Record<string, () => unknown> = {
                timeScale: () => (spine.timeScale = 2),
                defaultMix: () => (spine.defaultMix = 0.5),
                physics: () => (spine.physics = 'none'),
                renderMode: () => (spine.renderMode = 'mesh'),
                resetPhysics: () => spine.resetPhysics(),
                physicsTranslate: () => spine.physicsTranslate(1, 1),
                physicsRotate: () => spine.physicsRotate(0, 0, 10),
                stop: () => spine.stop(),
                setMix: () => spine.setMix('walk', 'run', 0.2),
                autoUpdate: () => (spine.autoUpdate = true),
                skins: () => (spine.skins = []),
                setupPose: () => spine.setupPose(),
                follow: () => spine.follow('head', new Container()),
                attach: () => spine.attach('gun', new Container()),
            };

            for (const [name, write] of Object.entries(writes)) {
                const error = thrownBy(write);

                expect(error.code, name).toBe('destroyed');
                expect(error.fix, name).toBe('Make a new one.');
            }
            expect([spine.timeScale, spine.defaultMix, spine.physics, spine.renderMode]).toEqual([
                timeScale,
                defaultMix,
                physics,
                mode,
            ]);
            // what changes nothing of the skeleton stays silent
            expect(() => {
                spine.update(FRAME);
                spine.destroy();
                spine.unfollow(new Container());
                spine.detach(new Container());
                spine.autoUpdate = false;
                spine.updateProbe = null;
                spine.removeChildren();
            }).not.toThrow();
        });
    });

    describe('destroy with children', () => {
        beforeAll(() => loadAttachCode());

        it.each([
            [{ children: true }, true],
            [true, true],
            [{ children: false }, false],
            [false, false],
            [undefined, false],
        ] as const)('with %j destroys the attached containers: %s', (options, destroys) => {
            const spine = create();
            const [attached, followed, loose] = [new Container(), new Container(), new Container()];

            spine.attach('gun', attached);
            spine.addChild(followed);
            spine.follow('head', followed);
            // a followed container that is no child is the game's
            spine.follow('hip', loose);
            spine.update(FRAME);
            expect(attached.parent?.label).toBe('marrow-skeleton');
            spine.destroy(options);

            expect([attached.destroyed, followed.destroyed, loose.destroyed]).toEqual([destroys, destroys, false]);
            expect(attached.parent).toBeNull();
            if (!destroys) expect(attached.visible).toBe(true);
        });
    });

    describe('the options', () => {
        it.each([
            [{ ticker: {} }, 'ticker got [object Object].', 'Pass a Pixi Ticker.'],
            [{ ticker: null }, 'ticker got null.', 'Pass a Pixi Ticker.'],
            [{ ticker: 5 }, 'ticker got 5.', 'Pass a Pixi Ticker.'],
            [{ label: 5 }, 'label got 5.', 'Pass a string.'],
            [{ perf: 5 }, 'The options of perf got 5.', 'Pass an object.'],
            [{ perf: null }, 'The options of perf got null.', 'Pass an object.'],
            [{ renderMode: 'meshes' }, '"meshes" is not a render mode.', 'Set one of: auto, mesh, batched.'],
        ])('throw for %j before anything is made', (options, message, fix) => {
            const add = vi.spyOn(Ticker.shared, 'add');
            const createEngine = vi.spyOn(asset, 'createEngine');
            const error = thrownBy(() => Reflect.construct(MarrowSpine, [asset, { autoUpdate: true, ...options }]));

            expect(error.code).toBe('invalid-option');
            expect(error.message).toContain(message);
            expect(error.fix).toBe(fix);
            expect(add).not.toHaveBeenCalled();
            expect(createEngine).not.toHaveBeenCalled();
        });

        it.each([null, 5, 'fast', []])('throw for options that are %j', (options) => {
            const error = thrownBy(() => Reflect.construct(MarrowSpine, [asset, options]));

            expect(error.code).toBe('invalid-option');
            expect(error.message).toContain('The options of MarrowSpine got');
            expect(error.fix).toBe('Pass an object.');
            expect(loosely(create(), 'play', 'walk', options).message).toContain('The options of play got');
            expect(loosely(create(), 'queue', 'walk', options).message).toContain('The options of queue got');
        });
    });

    describe('skins', () => {
        it('counts a skin that is named twice once, and changes nothing for the same skins', async () => {
            const mixed = await fixtureAsset(`${version}/mix-and-match-pro.skel`);
            const spine = new MarrowSpine(mixed, { autoUpdate: false });
            const [first, second] = mixed.model.skins.map((skin) => skin.name).filter((name) => name !== 'default');

            made.push(spine);
            if (first === undefined || second === undefined) throw new Error('the fixture has too few skins');
            const setSkins = vi.spyOn(spine.engine, 'setSkins');

            spine.skins = [first, second, first, first, second];
            expect(spine.skins).toEqual([first, second]);
            expect(setSkins).toHaveBeenCalledOnce();
            expect(setSkins.mock.calls[0]?.[0]).toHaveLength(2);
            // the same skins again, with one named twice: nothing is set, and the slots stay
            spine.skins = [first, first, second];
            expect(setSkins).toHaveBeenCalledOnce();
            spine.skins = [first, first];
            expect(spine.skin).toBe(first);
            expect(spine.skins).toEqual([first]);
            spine.destroy();
            mixed.destroy();
        });
    });

    describe('an event with audio', () => {
        it('carries the path of its audio file, and null without one', async () => {
            const { model, atlas } = await importRig(`${version}/spineboy-pro.skel`);
            const events = model.events.map((event) =>
                event.name === 'footstep' ? { ...event, audioPath: 'sounds/step.wav' } : event,
            );
            const loud = await MarrowAsset.fromData({
                model: { ...model, events },
                atlas,
                textures: atlas.pages.map(() => Texture.WHITE),
            });
            const heard: (string | null)[] = [];

            for (const source of [loud, asset]) {
                const spine = new MarrowSpine(source, { autoUpdate: false });

                made.push(spine);
                spine.on('event', (event: MarrowEvent) => heard.push(event.audioPath));
                spine.play('walk');
                for (let i = 0; i < 61; i++) spine.update(FRAME);
            }
            expect(heard.length).toBeGreaterThan(1);
            expect(new Set(heard)).toEqual(new Set(['sounds/step.wav', null]));
            for (const spine of made.splice(0)) spine.destroy();
            loud.destroy();
        });
    });
});
