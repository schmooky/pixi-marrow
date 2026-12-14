import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { MarrowSpine } from '../../src/index';
import { attachCode, loadAttachCode } from '../../src/render/attach-code';
import type { CoverSlot } from '../render/cover-rig';
import { coverAsset } from './cover-asset';

/*
 * The code that draws an attached container between the slots loads on demand. This file loads
 * nothing before its test, so the first `attach` finds the code missing.
 */

const SLOTS: readonly CoverSlot[] = [
    { name: 'back', shows: 'small', at: [0, 0] },
    { name: 'middle', shows: 'small', at: [100, 0] },
];

describe('an attached container of a skeleton at rest', () => {
    it('shows once the code arrives, without another update', async () => {
        const spine = new MarrowSpine(await coverAsset(SLOTS), { autoUpdate: false });
        const label = new Container();

        spine.attach('middle', label);
        expect(attachCode()).toBeUndefined();
        // the one pose of this skeleton: the code is not there yet, so the container waits
        spine.update(0);
        expect(label.visible).toBe(false);
        expect(label.parent).toBeNull();

        await loadAttachCode();
        // the answer of the display object to the same load runs after this await
        await Promise.resolve();
        expect(attachCode()).toBeDefined();
        expect(label.parent).not.toBeNull();
        expect(label.visible).toBe(true);
        expect(label.x).toBe(100);
        spine.destroy();
    });

    it('does nothing after the display object was destroyed while the code loaded', async () => {
        const spine = new MarrowSpine(await coverAsset(SLOTS), { autoUpdate: false });
        const label = new Container();

        // the code is there by now: this test only guards the path of a destroy before an answer
        spine.attach('middle', label);
        spine.update(0);
        spine.destroy();
        await loadAttachCode();
        await Promise.resolve();
        expect(label.parent).toBeNull();
    });
});
