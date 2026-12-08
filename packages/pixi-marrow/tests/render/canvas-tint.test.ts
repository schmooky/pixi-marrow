import { BufferImageSource, TextureSource } from 'pixi.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { canvasPage } from '../../src/render/canvas-pages';
import {
    SOURCE_BUDGET,
    TINT_BUDGET,
    tintedRegion,
    tintFrame,
    tintPixelsHeld,
    tintStep,
    useCopy,
} from '../../src/render/canvas-tint';
import { loadClipCode } from '../../src/render/clip-code';
import { expectCanvas } from './canvas-check';
import { callsOf, restoreCanvases, useFakeCanvases } from './canvas-fake';
import { canvasRig, createCanvasStage, type FakeImage } from './canvas-stage';
import { slotIndex, step } from './rig';

/*
 * The tinted copies and the straight pages of the canvas mode. A 2D context has no color to
 * multiply an image by, so a tint draws from a copy of the region with every pixel tinted.
 */

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** Something a 2D context can draw. */
const picture = (width: number, height: number): FakeImage => ({ width, height, close: () => undefined });

/** A number no other page of these tests has. */
let pageId = 1000;

/** What the two color tint makes of a channel: white becomes the light color and black the dark one. */
const tinted = (channel: number, light: number, dark: number): number =>
    Math.round((channel * light + (255 - channel) * dark) / 255);

beforeAll(async () => {
    await loadClipCode();
});

afterEach(() => {
    restoreCanvases();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('tintStep', () => {
    it('rounds a channel to a multiple of 4, and keeps 255 for a channel that changes nothing', () => {
        expect([0, 1, 2, 5, 6, 129, 130, 251, 253].map(tintStep)).toEqual([0, 0, 4, 4, 8, 128, 132, 252, 252]);
        expect([254, 255].map(tintStep)).toEqual([255, 255]);
        // 65 values in all, so a fade makes at most 65 copies of a region
        expect(new Set(Array.from({ length: 256 }, (_, channel) => tintStep(channel))).size).toBe(65);
    });
});

describe('tintedRegion', () => {
    it('copies the rectangle of the page into a canvas of its size and tints every pixel', () => {
        const made = useFakeCanvases({ pixel: [200, 100, 50, 128] });
        const page = picture(256, 256);
        const copy = tintedRegion(page, pageId++, 10, 20, 30, 40, 0xff8040, 0);

        expect(made).toHaveLength(1);
        expect([made[0]?.width, made[0]?.height]).toEqual([30, 40]);
        expect(callsOf(made[0], 'drawImage')).toEqual([['drawImage', page, 10, 20, 30, 40, 0, 0, 30, 40]]);
        expect(callsOf(made[0], 'getImageData')).toEqual([['getImageData', 0, 0, 30, 40]]);
        // each channel times its light color, and the alpha as it was
        expect([...(made[0]?.put ?? [])].slice(0, 4)).toEqual([200, tinted(100, 128, 0), tinted(50, 64, 0), 128]);
        expect(copy?.image).toBe(made[0]);
        expect(copy?.pixels).toBe(1200);
        expect(copy?.live).toBe(true);
    });

    it('tints with a dark color as the two color tint of Spine does', () => {
        const made = useFakeCanvases({ pixel: [200, 0, 255, 255] });

        tintedRegion(picture(64, 64), pageId++, 0, 0, 8, 8, 0xffc040, 0x204080);
        expect([...(made[0]?.put ?? [])].slice(0, 4)).toEqual([
            tinted(200, 0xff, 0x20),
            // black in the image is the dark color, and white the light color
            0x40,
            0x40,
            255,
        ]);
    });

    it('keeps one copy per page, rectangle and colors', () => {
        const made = useFakeCanvases();
        const page = picture(64, 64);
        const id = pageId++;
        const copy = tintedRegion(page, id, 0, 0, 8, 8, 0x808080, 0);

        expect(tintedRegion(page, id, 0, 0, 8, 8, 0x808080, 0)).toBe(copy);
        expect(made).toHaveLength(1);
        expect(tintedRegion(page, id, 0, 0, 8, 8, 0x808084, 0)).not.toBe(copy);
        expect(tintedRegion(page, id, 0, 0, 8, 8, 0x808080, 0x040404)).not.toBe(copy);
        expect(tintedRegion(page, id, 8, 0, 8, 8, 0x808080, 0)).not.toBe(copy);
        // another image of the same page has another number
        expect(tintedRegion(page, pageId++, 0, 0, 8, 8, 0x808080, 0)).not.toBe(copy);
        expect(made).toHaveLength(5);
    });

    it('reads the pixels of a region once: a copy of another color draws and reads nothing', () => {
        const made = useFakeCanvases({ pixel: [200, 100, 50, 128] });
        const page = picture(64, 64);
        const id = pageId++;

        tintedRegion(page, id, 0, 0, 8, 8, 0x808080, 0);
        tintedRegion(page, id, 0, 0, 8, 8, 0xff8040, 0);
        tintedRegion(page, id, 0, 0, 8, 8, 0xffffff, 0x000080);
        expect(made).toHaveLength(3);
        expect(made[1]?.calls).toEqual([['putImageData', 0, 0]]);
        expect(made[2]?.calls).toEqual([['putImageData', 0, 0]]);
        // each copy is the tint of the pixels of the page, not of the copy before it
        expect([...(made[2]?.put ?? [])].slice(0, 4)).toEqual([200, 100, tinted(50, 255, 128), 128]);
    });

    it('keeps the pixels of regions up to a budget: the region that was used longest ago is read again', () => {
        const made = useFakeCanvases();
        const page = picture(4096, 4096);
        const id = pageId++;
        const half = SOURCE_BUDGET / 1024 / 2;
        const reads = (): number => made.reduce((sum, canvas) => sum + callsOf(canvas, 'getImageData').length, 0);

        tintFrame();
        tintedRegion(page, id, 0, 0, 1024, half, 0x808080, 0);
        tintFrame();
        tintedRegion(page, id, 1024, 0, 1024, half, 0x808080, 0);
        tintFrame();
        // the first region made a copy last, so the second is the oldest and goes for the third
        tintedRegion(page, id, 0, 0, 1024, half, 0x404040, 0);
        tintedRegion(page, id, 2048, 0, 1024, half, 0x808080, 0);
        expect(reads()).toBe(3);
        tintedRegion(page, id, 0, 0, 1024, half, 0xc0c0c0, 0);
        expect(reads()).toBe(3);
        tintedRegion(page, id, 1024, 0, 1024, half, 0x404040, 0);
        expect(reads()).toBe(4);
    });

    it('does not keep the pixels of a region that is larger than the budget of the regions', () => {
        const made = useFakeCanvases();
        const page = picture(4096, 4096);
        const id = pageId++;

        tintedRegion(page, id, 0, 0, 2048, SOURCE_BUDGET / 2048 + 1, 0x808080, 0);
        tintedRegion(page, id, 0, 0, 2048, SOURCE_BUDGET / 2048 + 1, 0x404040, 0);
        expect(made.map((canvas) => callsOf(canvas, 'getImageData').length)).toEqual([1, 1]);
    });

    it('holds no more pixels than the budget: the copy that was drawn longest ago goes first', () => {
        useFakeCanvases();
        const page = picture(4096, 4096);
        const id = pageId++;
        const half = TINT_BUDGET / 2048 / 2;

        tintFrame();
        const first = tintedRegion(page, id, 0, 0, 2048, half, 0x808080, 0);

        tintFrame();
        const second = tintedRegion(page, id, 0, 0, 2048, half, 0x404040, 0);

        // two halves of the budget fit, and every older copy of this file is gone
        expect(tintPixelsHeld()).toBe(TINT_BUDGET);
        expect(first?.live).toBe(true);
        tintFrame();
        // the first copy is drawn again, so the second is the oldest
        expect(first !== null && first !== undefined && useCopy(first)).toBe(true);
        const third = tintedRegion(page, id, 0, 0, 2048, half, 0xc0c0c0, 0);

        expect(tintPixelsHeld()).toBe(TINT_BUDGET);
        expect(first?.live).toBe(true);
        expect(third?.live).toBe(true);
        expect(second !== null && second !== undefined && useCopy(second)).toBe(false);
        // who held the second copy asks again, and gets a new one
        expect(tintedRegion(page, id, 0, 0, 2048, half, 0x404040, 0)).not.toBe(second);
        expect(tintPixelsHeld()).toBe(TINT_BUDGET);
    });

    it('makes no copy of a rectangle that is empty or larger than the budget', () => {
        const made = useFakeCanvases();
        const page = picture(8192, 8192);

        expect(tintedRegion(page, pageId, 0, 0, 0, 8, 0x808080, 0)).toBeNull();
        expect(tintedRegion(page, pageId, 0, 0, 8, -1, 0x808080, 0)).toBeNull();
        expect(tintedRegion(page, pageId++, 0, 0, 4096, TINT_BUDGET / 4096 + 1, 0x808080, 0)).toBeNull();
        expect(made).toEqual([]);
    });

    it('returns null without a 2D context', () => {
        useFakeCanvases({ fail: 'context' });
        const held = tintPixelsHeld();

        expect(tintedRegion(picture(8, 8), pageId++, 0, 0, 8, 8, 0x808080, 0)).toBeNull();
        expect(tintPixelsHeld()).toBe(held);
    });

    it('multiplies a page of another origin with the 2D context, and warns once that it has no dark color', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const made = useFakeCanvases({ fail: 'read' });
        const page = picture(64, 64);
        const id = pageId++;
        const copy = tintedRegion(page, id, 4, 4, 8, 8, 0xff8040, 0);

        expect(copy?.image).toBe(made[0]);
        expect(made[0]?.calls).toEqual([
            ['drawImage', page, 4, 4, 8, 8, 0, 0, 8, 8],
            ['globalCompositeOperation', 'multiply'],
            ['fillStyle', 'rgb(255,128,64)'],
            ['fillRect', 0, 0, 8, 8],
            // the fill made the clear pixels opaque: the alpha of the page comes back
            ['globalCompositeOperation', 'destination-in'],
            ['drawImage', page, 4, 4, 8, 8, 0, 0, 8, 8],
        ]);
        // a light color alone loses nothing
        expect(warn).not.toHaveBeenCalled();
        tintedRegion(page, id, 4, 4, 8, 8, 0xff8040, 0x202020);
        tintedRegion(page, id, 4, 4, 8, 8, 0xff8040, 0x404040);
        expect(warn).toHaveBeenCalledTimes(1);
        // a later copy of the region is made in the same way
        expect(made[2]?.calls).toEqual(made[0]?.calls);
        expect(String(warn.mock.calls[0]?.[0])).toMatch(
            /^pixi-marrow: the Canvas renderer cannot read the pixels of an atlas page of another origin\. .* https:\S+\/good-to-know\/#canvas$/,
        );
    });
});

describe('a tint on the Canvas renderer', () => {
    it('draws every slot from a tinted copy of its region, and makes the copies once', async () => {
        const made = useFakeCanvases({ pixel: [200, 100, 50, 255] });
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/spineboy-pro.skel');

        // without a tint the pages are drawn as they are
        expectCanvas(rig, stage.frame(), IDENTITY);
        expect(made).toEqual([]);
        rig.view.container.tint = 0xff8040;
        const images = stage.frame();
        const count = made.length;

        expectCanvas(rig, images, IDENTITY);
        expect(count).toBeGreaterThan(10);
        for (const image of images) {
            const copy = made.find((canvas) => canvas === image.image);

            // the copy is the rectangle of the image, drawn from its corner
            expect([image.from[0], image.from[1]]).toEqual([0, 0]);
            expect([copy?.width, copy?.height]).toEqual([image.from[2], image.from[3]]);
            expect([...(copy?.put ?? [])].slice(0, 4)).toEqual([200, tinted(100, 128, 0), tinted(50, 64, 0), 255]);
        }
        // the next frame draws the copies it has, and a tint inside the same step is the same copy
        rig.view.container.tint = 0xff8141;
        expectCanvas(rig, stage.frame(), IDENTITY);
        expect(made).toHaveLength(count);
        rig.view.container.tint = 0xffffff;
        expect(stage.frame().every((image) => !made.some((canvas) => canvas === image.image))).toBe(true);
    });

    it('multiplies the tint above the skeleton by the color of the slot', async () => {
        const made = useFakeCanvases({ pixel: [255, 255, 255, 255] });
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/spineboy-pro.skel');
        const head = slotIndex(rig, 'head');

        rig.engine.state.colors[head * 4] = 0.5;
        rig.view.container.tint = 0x80ffff;
        // Pixi keeps the color of the render as blue, green, red
        stage.world.worldColor = 0xff80ffff;
        step(rig, 0);
        stage.frame();
        const reds = new Set(made.map((canvas) => canvas.put?.[0]));
        const blues = new Set(made.map((canvas) => canvas.put?.[2]));

        // 128 of 255 for the container, and half of that for the head
        expect(reds).toEqual(new Set([tintStep(128), tintStep(64)]));
        expect(blues).toEqual(new Set([tintStep(128)]));
    });

    it('draws a dark color (tint black) from a copy with both colors, without a tint above it', async () => {
        const made = useFakeCanvases({ pixel: [0, 255, 100, 255] });
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/coin-pro.skel');
        const { hasDark } = rig.model.slots;
        const dark = hasDark.indexOf(1);

        expect(dark).toBeGreaterThanOrEqual(0);
        // the pose engine writes the dark color of a slot, as a timeline of two colors does
        rig.engine.state.darkColors.set([0.25, 0.5, 1], dark * 3);
        const images = stage.frame();
        const copies = images.filter((image) => made.some((canvas) => canvas === image.image));

        expectCanvas(rig, images, IDENTITY);
        expect(copies.length).toBeGreaterThan(0);
        // the slot is gray in the setup pose: black in the image is the dark color, white the light one
        const light = tintStep(Math.round(Number(rig.engine.state.colors[dark * 4 + 1]) * 255));
        const puts = (): number[][] => made.map((canvas) => [...(canvas.put ?? [])].slice(0, 3));

        expect(light).toBeLessThan(255);
        expect(puts()).toContainEqual([tintStep(64), light, tinted(100, light, 255)]);
        // the tint of a container is no part of a dark color
        made.length = 0;
        rig.view.container.tint = 0x808080;
        stage.frame();
        const dim = tintStep((light * 128) / 255);

        expect(puts()).toContainEqual([tintStep(64), dim, tinted(100, dim, 255)]);
    });

    it('makes a copy again that was dropped for room', async () => {
        const made = useFakeCanvases();
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/coin-pro.skel');

        rig.view.container.tint = 0x808080;
        stage.frame();
        const count = made.length;

        expect(count).toBeGreaterThan(0);
        stage.frame();
        expect(made).toHaveLength(count);
        // two copies that fill the budget push every copy of the coin out
        tintFrame();
        for (const light of [0x101010, 0x202020]) {
            tintedRegion(picture(4096, 4096), pageId, 0, 0, 2048, TINT_BUDGET / 2048 / 2, light, 0);
        }
        pageId++;
        const images = stage.frame();

        expect(made).toHaveLength(count * 2 + 2);
        expect(images.every((image) => made.indexOf(image.image as never) >= count + 2)).toBe(true);
    });

    it('draws a slot without its tint where no copy can be made', async () => {
        useFakeCanvases({ fail: 'context' });
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/coin-pro.skel');
        const plain = stage.frame();

        rig.view.container.tint = 0x808080;
        const images = stage.frame();

        expectCanvas(rig, images, IDENTITY);
        expect(images.map((image) => image.image)).toEqual(plain.map((image) => image.image));
    });
});

describe('canvasPage', () => {
    it('is the image of a page with straight alpha, and is asked for once', () => {
        const made = useFakeCanvases();
        const resource = picture(32, 32);
        const source = new TextureSource({ resource });

        const page = canvasPage(source);

        expect(page.image).toBe(resource);
        expect(canvasPage(source)).toBe(page);
        expect(made).toEqual([]);
        // the texture that asked Pixi listens to the source no longer
        expect(source.listenerCount('resize') + source.listenerCount('update')).toBe(0);
    });

    it('follows the source to another image, and gives every image a number of its own', () => {
        const first = picture(32, 32);
        const second = picture(32, 32);
        const source = new TextureSource({ resource: first });
        const before = canvasPage(source);

        expect(before.image).toBe(first);
        source.resource = second;
        const after = canvasPage(source);

        expect(after.image).toBe(second);
        expect(after.serial).not.toBe(before.serial);
        // Pixi gives a source that was resized or unloaded another number
        source.unload();
        expect(canvasPage(source).serial).not.toBe(after.serial);
        expect(canvasPage(new TextureSource({ resource: first })).serial).not.toBe(before.serial);
    });

    it('is null for a source without an image, and for one that cannot be drawn', () => {
        expect(canvasPage(new TextureSource({})).image).toBeNull();
        // Node has no canvas element to compare a premultiplied image with, so Pixi throws
        const source = new TextureSource({ resource: picture(8, 8), alphaMode: 'premultiplied-alpha' });

        useFakeCanvases();
        expect(canvasPage(source).image).toBeNull();
        expect(canvasPage(source).image).toBeNull();
    });

    it('divides the colors of a premultiplied page by their alpha, from the bytes of the page', () => {
        const made = useFakeCanvases();
        const bytes = Uint8Array.of(64, 32, 0, 128, 10, 20, 30, 255, 9, 9, 9, 0, 255, 128, 4, 4);
        const source = new BufferImageSource({
            resource: bytes,
            width: 2,
            height: 2,
            format: 'rgba8unorm',
            alphaMode: 'premultiplied-alpha',
        });
        const { image } = canvasPage(source);

        expect(image).toBe(made[0]);
        expect([made[0]?.width, made[0]?.height]).toEqual([2, 2]);
        expect([...(made[0]?.put ?? [])]).toEqual([
            128, 64, 0, 128,
            // an opaque pixel is the same in both forms
            10, 20, 30, 255,
            // a clear pixel has no color to give back
            9, 9, 9, 0,
            // a color above its alpha is cut off
            255, 255, 255, 4,
        ]);
        // the bytes of the page are as they were
        expect([...bytes.subarray(0, 4)]).toEqual([64, 32, 0, 128]);
        // the copy is kept
        expect(canvasPage(source).image).toBe(image);
        expect(made).toHaveLength(1);
    });

    it('lets Pixi divide by alpha where the bytes of a premultiplied page cannot be read', () => {
        // a browser without WebGL: the image is no canvas, so Pixi draws it to one and divides there
        vi.stubGlobal('HTMLCanvasElement', class {});
        const made = useFakeCanvases({ pixel: [64, 32, 0, 128] });
        const source = new TextureSource({ resource: picture(2, 2), alphaMode: 'premultiplied-alpha' });
        const image: unknown = canvasPage(source).image;
        const copy = made.find((canvas) => canvas === image);

        expect(copy).toBeDefined();
        expect([...(copy?.put ?? [])].slice(0, 4)).toEqual([128, 64, 0, 128]);
    });
});
