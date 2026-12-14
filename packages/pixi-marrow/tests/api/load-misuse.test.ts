import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarrowAsset, MarrowError } from '../../src/index';
import { fixtureFiles } from './helpers';
import { type ImageLoader, stubFetch, stubImageLoader, useLocalUrls } from './urls';

/*
 * `MarrowAsset.load` with a wrong argument. The call returns a promise, so it never throws: the
 * promise rejects, before a request, and the same way for an asset that is shared.
 */

const BOY = fixtureFiles('4.2/spineboy-pro.skel');
const files = new Map<string, string | Uint8Array>([
    ['art/boy.skel', BOY.skeleton],
    ['art/boy.atlas', BOY.atlas],
]);

async function rejection(promise: Promise<unknown>): Promise<MarrowError> {
    const error = await promise.then(
        () => undefined,
        (reason: unknown) => reason,
    );

    if (!(error instanceof MarrowError)) throw new Error(`expected a MarrowError, got ${String(error)}`);

    return error;
}

describe('MarrowAsset.load with a wrong argument', () => {
    const assets: MarrowAsset[] = [];
    let images: ImageLoader;
    let fetched: { readonly urls: string[] };

    async function load(options: Parameters<typeof MarrowAsset.load>[0]): Promise<MarrowAsset> {
        const asset = await MarrowAsset.load(options);

        assets.push(asset);

        return asset;
    }

    useLocalUrls();

    beforeEach(() => {
        images = stubImageLoader();
        fetched = stubFetch(files);
    });

    afterEach(() => {
        for (const asset of assets.splice(0)) asset.destroy();
        images.restore();
        vi.unstubAllGlobals();
    });

    it('rejects for a wrong argument, never throws from the call, and asks for no file', async () => {
        const good = { skeleton: 'art/boy.skel', atlas: 'art/boy.atlas' };
        const wrong: [unknown, string, string][] = [
            [undefined, 'invalid-option', 'The options of MarrowAsset.load got undefined.'],
            [null, 'invalid-option', 'The options of MarrowAsset.load got null.'],
            ['art/boy.skel', 'invalid-option', 'The options of MarrowAsset.load got "art/boy.skel".'],
            [{ skeleton: 'art/boy.skel' }, 'invalid-option', 'atlas got undefined.'],
            [{ ...good, atlas: 5 }, 'invalid-option', 'atlas got 5.'],
            [{ ...good, outline: 'auto' }, 'invalid-option', '"outline" is not an option of MarrowAsset.load.'],
            [{ ...good, renderMode: 'meshes' }, 'invalid-option', '"meshes" is not a render mode.'],
            [{ ...good, name: 5 }, 'invalid-option', 'name got 5.'],
        ];

        for (const [options, code, message] of wrong) {
            let promise: Promise<unknown> | undefined;

            expect(() => {
                promise = Reflect.apply(MarrowAsset.load, MarrowAsset, [options]);
            }, message).not.toThrow();
            const error = await rejection(promise ?? Promise.resolve());

            expect([error.code, error.message.includes(message)], message).toEqual([code, true]);
        }
        expect((await rejection(Reflect.apply(MarrowAsset.load, MarrowAsset, [{ ...good, outline: 1 }]))).closest).toBe(
            'outlines',
        );
        expect(fetched.urls).toEqual([]);
        // an asset that is shared fails the same way: the check comes before the lookup
        const asset = await load(good);
        const calls = fetched.urls.length;

        for (const [options, code] of wrong.slice(3)) {
            expect((await rejection(Reflect.apply(MarrowAsset.load, MarrowAsset, [options]))).code).toBe(code);
        }
        expect(fetched.urls.length).toBe(calls);
        // a page without a texture rejects with what is wrong with it, and holds nothing
        const noPage = await rejection(
            Reflect.apply(MarrowAsset.load, MarrowAsset, [{ ...good, textures: { 'nobody.png': null } }]),
        );

        expect(noPage.code).toBe('unknown-name');
        expect(noPage.message).toContain('The atlas has no page "nobody.png".');
        expect(await load(good)).toBe(asset);
    });
});
