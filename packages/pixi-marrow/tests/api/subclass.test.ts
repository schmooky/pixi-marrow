import { Container } from 'pixi.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type MarrowAsset, MarrowSpine } from '../../src/index';
import { FRAME, fixtureAsset, holdTicker, VERSIONS } from './helpers';

/*
 * A game can extend the display object. The members the classes keep for themselves are real
 * private members, or have a symbol as their key. So a subclass can use any name.
 */

describe.each(VERSIONS)('a subclass of the display object of a Spine %s skeleton', (version) => {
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
    });

    it('can use any name for its own members: the private members are real ones', () => {
        const calls: string[] = [];

        class Hero extends MarrowSpine {
            idle = 'mine';
            watch = 7;
            stale = 'no';
            links = 'chain';
            clock = 'noon';
            dozes = 'never';
            probe = 'none';
            book = 'novel';
            pump = 'water';
            tools = 'hammer';
            pacer = 'runner';
            outlines = 'ink';
            handles = 'door';
            ticking = 'bomb';
            draw(): void {
                calls.push('draw');
            }
            pose(): void {
                calls.push('pose');
            }
            rest(): void {
                calls.push('rest');
            }
            listen(): void {
                calls.push('listen');
            }
            seen(): void {
                calls.push('seen');
            }
            measure(): void {
                calls.push('measure');
            }
            adopt(): void {
                calls.push('adopt');
            }
            absorb(): void {
                calls.push('absorb');
            }
            catchUp(): void {
                calls.push('catchUp');
            }
            calm(): void {
                calls.push('calm');
            }
            poseAt(): void {
                calls.push('poseAt');
            }
            checkStep(): void {
                calls.push('checkStep');
            }
            parts(): void {
                calls.push('parts');
            }
            linkTo(): void {
                calls.push('linkTo');
            }
            linked(): void {
                calls.push('linked');
            }
            animationIndex(): void {
                calls.push('animationIndex');
            }
            mixOut(): void {
                calls.push('mixOut');
            }
        }
        const hero = new Hero(asset, { autoUpdate: false, offscreen: 'pause', idleCache: 'auto' });
        const plain = create({ offscreen: 'pause', idleCache: 'auto' });

        made.push(hero);
        for (const spine of [hero, plain]) {
            spine.follow('head', spine.addChild(new Container()));
            spine.play('walk', { loop: true });
            spine.queue('run', { mix: 0.2 });
            spine.updateProbe = { record: () => undefined };
            for (let i = 0; i < 30; i++) spine.update(FRAME);
            spine.updateProbe = null;
            spine.update(20);
            spine.stop({ mix: 0.1 });
            for (let i = 0; i < 30; i++) spine.update(FRAME);
        }
        // the base class called none of them, and it drew as an object without them
        expect(calls).toEqual([]);
        expect(hero.idle).toBe('mine');
        expect(hero.stats.vertices).toBe(plain.stats.vertices);
        expect(hero.stats.vertices).toBeGreaterThan(0);
        expect([...hero.engine.state.world]).toEqual([...plain.engine.state.world]);
    });
});
