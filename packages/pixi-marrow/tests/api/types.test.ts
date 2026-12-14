import { Container, type FederatedPointerEvent } from 'pixi.js';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
    BakeMode,
    DrawMode,
    MarrowEvent,
    MarrowLoadOptions,
    MarrowSpine,
    MarrowSpineOptions,
    PacingStatus,
    PlayOptions,
    PoseEngine,
    ResolvedPerf,
    SkeletonModel,
    SpineEventName,
    SpineListener,
    Track,
    TrackEnd,
    TrackField,
    TrackFields,
} from '../../src/index';

/*
 * The types of the public API, checked by `pnpm typecheck`: a wrong event name is a compile
 * error, a listener gets the arguments of its event, and the types of public members can be
 * imported from the root.
 */

/** The names of a skeleton, as `pixi-marrow typegen` writes them. */
interface HeroNames {
    animations: 'idle' | 'run';
    skins: 'default';
    bones: 'root' | 'head';
    slots: 'body';
    events: 'footstep' | 'hit';
}

/** The arguments `on` gives the listener of an event of a skeleton with these names. */
type Heard<K> = Parameters<SpineListener<HeroNames, K>>;

declare const hero: MarrowSpine<HeroNames>;
declare const plain: MarrowSpine;

describe('the types of the events', () => {
    it('take the names of the skeleton events and of the container events, and no other name', () => {
        expectTypeOf<SpineEventName<HeroNames, 'complete'>>().toEqualTypeOf<'complete'>();
        expectTypeOf<SpineEventName<HeroNames, 'event'>>().toEqualTypeOf<'event'>();
        expectTypeOf<SpineEventName<HeroNames, 'pointerdown'>>().toEqualTypeOf<'pointerdown'>();
        expectTypeOf<SpineEventName<HeroNames, 'destroyed'>>().toEqualTypeOf<'destroyed'>();
        // a misspelled name is never: the call does not compile
        expectTypeOf<SpineEventName<HeroNames, 'complet'>>().toBeNever();
        expectTypeOf<SpineEventName<HeroNames, 'onComplete'>>().toBeNever();
        // a name that is known only when the game runs passes
        expectTypeOf<SpineEventName<HeroNames, string>>().toEqualTypeOf<string>();
        expect(true).toBe(true);
    });

    it('give a listener the arguments of its event, with the names of the skeleton', () => {
        expectTypeOf<Heard<'complete'>>().toEqualTypeOf<[track: Track<HeroNames>]>();
        expectTypeOf<Heard<'start'>>().toEqualTypeOf<[track: Track<HeroNames>]>();
        expectTypeOf<Heard<'event'>>().toEqualTypeOf<[event: MarrowEvent<HeroNames>, track: Track<HeroNames>]>();
        expectTypeOf<Heard<'event'>[0]['name']>().toEqualTypeOf<'footstep' | 'hit'>();
        expectTypeOf<Heard<'complete'>[0]['animation']>().toEqualTypeOf<'idle' | 'run'>();
        expectTypeOf<Heard<'pointerdown'>>().toEqualTypeOf<[event: FederatedPointerEvent]>();
        expectTypeOf<Parameters<SpineListener<{ [K in keyof HeroNames]: string }, 'event'>>[0]['name']>().toBeString();
        expect(true).toBe(true);
    });

    it('type on, once and off of a display object, which stays a Pixi container', () => {
        // never called: the lines are checked by the compiler alone
        const check = (): void => {
            hero.on('event', (event, track) => {
                expectTypeOf(event.name).toEqualTypeOf<'footstep' | 'hit'>();
                expectTypeOf(track.animation).toEqualTypeOf<'idle' | 'run'>();
            });
            hero.once('complete', (track) => expectTypeOf(track).toEqualTypeOf<Track<HeroNames>>());
            hero.off('start');
            hero.on('childAdded', (child, parent, index) => {
                expectTypeOf(parent).toEqualTypeOf<Container>();
                expectTypeOf(index).toBeNumber();
                expectTypeOf(child).not.toBeAny();
            });
            plain.on('event', (event) => expectTypeOf(event.name).toBeString());
            new Container().addChild(hero);
        };

        expectTypeOf<MarrowSpine<HeroNames>>().toMatchTypeOf<Container>();
        expectTypeOf<Parameters<typeof hero.on<'complet'>>[0]>().toBeNever();
        expectTypeOf<Parameters<typeof hero.once<'complet'>>[0]>().toBeNever();
        expectTypeOf<Parameters<typeof hero.off<'complet'>>[0]>().toBeNever();
        expectTypeOf<Parameters<typeof hero.on<'complete'>>[0]>().toEqualTypeOf<'complete'>();
        expect(check).toBeTypeOf('function');
    });
});

describe('the types of public members', () => {
    it('say why a track finished', () => {
        expectTypeOf<Track['finished']>().resolves.toEqualTypeOf<TrackEnd>();
        expectTypeOf<TrackEnd>().toEqualTypeOf<'complete' | 'interrupted' | 'stopped' | 'destroyed'>();
        expect(true).toBe(true);
    });

    it('give each field of a track entry the type it takes', () => {
        expectTypeOf<Parameters<Track['configure']>[0]>().toEqualTypeOf<TrackFields>();
        expectTypeOf<NonNullable<PlayOptions['entry']>>().toEqualTypeOf<TrackFields>();
        expectTypeOf<NonNullable<TrackFields['loop']>>().toBeBoolean();
        expectTypeOf<NonNullable<TrackFields['holdPrevious']>>().toBeBoolean();
        expectTypeOf<NonNullable<TrackFields['keepHold']>>().toBeBoolean();
        expectTypeOf<NonNullable<TrackFields['additive']>>().toBeBoolean();
        expectTypeOf<NonNullable<TrackFields['trackEnd']>>().toBeNumber();
        expectTypeOf<NonNullable<TrackFields['mixDuration']>>().toBeNumber();
        expectTypeOf<NonNullable<TrackFields['mixBlend']>>().toEqualTypeOf<'setup' | 'first' | 'replace' | 'add'>();
        // every official field has a type, and no other key is one
        expectTypeOf<keyof TrackFields>().toEqualTypeOf<TrackField>();
        // a value of another type does not compile
        expectTypeOf<{ loop: 'yes' }>().not.toMatchTypeOf<TrackFields>();
        expectTypeOf<{ mixBlend: 3 }>().not.toMatchTypeOf<TrackFields>();
        expectTypeOf<{ trackTime: true }>().not.toMatchTypeOf<TrackFields>();
        expectTypeOf<{ trackTime: 2; loop: true; mixBlend: 'add' }>().toMatchTypeOf<TrackFields>();
        expect(true).toBe(true);
    });

    it('take the animation names of the skeleton for bake, and parsed JSON for a skeleton', () => {
        type Options = NonNullable<ConstructorParameters<typeof MarrowSpine<HeroNames>>[1]>;
        type Source = MarrowLoadOptions['skeleton'];

        expectTypeOf<NonNullable<Options['bake']>>().toEqualTypeOf<'off' | 'auto' | readonly ('idle' | 'run')[]>();
        expectTypeOf<NonNullable<MarrowSpineOptions['bake']>>().toEqualTypeOf<BakeMode>();
        expectTypeOf<BakeMode>().toEqualTypeOf<'off' | 'auto' | readonly string[]>();
        expectTypeOf<{ skeleton: { spine: string }; bones: object[] }>().toMatchTypeOf<Source>();
        expectTypeOf<Uint8Array>().toMatchTypeOf<Source>();
        // what JSON.parse gives, with the type a game gave it
        expectTypeOf<object>().toMatchTypeOf<Source>();
        expectTypeOf<Record<string, unknown>>().toMatchTypeOf<Source>();
        // what is no skeleton does not compile: a promise that nobody awaited, a response, a file, a list
        expectTypeOf<Promise<unknown>>().not.toMatchTypeOf<Source>();
        expectTypeOf<Response>().not.toMatchTypeOf<Source>();
        expectTypeOf<Blob>().not.toMatchTypeOf<Source>();
        expectTypeOf<Date>().not.toMatchTypeOf<Source>();
        expectTypeOf<number[]>().not.toMatchTypeOf<Source>();
        expectTypeOf<() => void>().not.toMatchTypeOf<Source>();
        expect(true).toBe(true);
    });

    it('carry the audio of an event', () => {
        expectTypeOf<MarrowEvent['audioPath']>().toEqualTypeOf<string | null>();
        expect(true).toBe(true);
    });

    it('can be imported from the root', () => {
        expectTypeOf<MarrowSpine['perfSettings']>().toEqualTypeOf<ResolvedPerf>();
        expectTypeOf<ReturnType<MarrowSpine['pacingStatus']>>().toEqualTypeOf<PacingStatus>();
        expectTypeOf<MarrowSpine['stats']['renderMode']>().toEqualTypeOf<DrawMode>();
        expectTypeOf<MarrowSpine['engine']>().toEqualTypeOf<PoseEngine>();
        expectTypeOf<MarrowSpine['asset']['model']>().toEqualTypeOf<SkeletonModel>();
        expectTypeOf<MarrowSpine['isMarrowSpine']>().toEqualTypeOf<true>();
        expect(true).toBe(true);
    });
});
