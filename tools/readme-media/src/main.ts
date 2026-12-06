import { mountPreviews } from '../../../apps/site/src/previews/runtime';
import { SCENES } from '../scenes.mjs';

/*
 * Mounts one live preview of the docs site full window, with the runtime the docs pages use, and
 * reports on window.__media. ?scene=<name> picks the entry in scenes.mjs. The controls of the
 * preview stay in the page out of the picture, so the capture script can press them.
 */
declare global {
    interface Window {
        __media?: { ready: boolean; error?: string };
    }
}

/** Resolves when the frame of the preview runs, and rejects with its message when it stopped. */
function running(frame: HTMLElement): Promise<void> {
    return new Promise((resolve, reject) => {
        const look = (): void => {
            const state = frame.dataset.state;

            if (state === 'running') resolve();
            else if (state === 'stopped') reject(new Error(frame.textContent?.trim() || 'the preview stopped'));
            else setTimeout(look, 50);
        };

        look();
    });
}

async function main(): Promise<void> {
    const name = new URLSearchParams(location.search).get('scene');
    const scene = SCENES.find((s) => s.name === name);

    if (scene === undefined) throw new Error(`no scene "${name}" in scenes.mjs`);
    const frame = document.getElementById('frame') as HTMLElement;

    frame.dataset.preview = scene.preview;
    mountPreviews();
    await running(frame);
    window.__media = { ready: true };
}

main().catch((e: unknown) => {
    window.__media = { ready: false, error: e instanceof Error ? e.message : String(e) };
});
