# readme-media

Records the clips in the root README. Each clip is a live preview of the docs site (`apps/site/src/previews/<name>.ts`). The tool mounts it with the runtime that the docs pages use, so a clip shows what the docs run.

The capture script serves this folder with Vite and opens each scene in headless Chrome at twice the frame size. It records the canvas with `canvas.captureStream()` and `MediaRecorder`, and encodes with ffmpeg. `Math.random` has a seed, so a new run records the same scene. The controls of a preview stay in the page out of the picture. A scene can press them before or during the recording (`before`, `actions`), and play pointer input.

## Requirements

- Google Chrome (or set `CHROME_PATH`)
- `ffmpeg` and `img2webp` on `PATH` (`brew install ffmpeg webp`)
- A build of the library: `pnpm build`
- The rigs in the public folder of the site: `pnpm --filter @pixi-marrow/site rigs`

## Usage

```bash
pnpm --filter @pixi-marrow/readme-media capture                # every scene in scenes.mjs
pnpm --filter @pixi-marrow/readme-media capture hero debug     # some scenes
pnpm --filter @pixi-marrow/readme-media capture --still        # one PNG per scene, and the controls of each
pnpm --filter @pixi-marrow/readme-media capture --mp4-only     # no README clip
pnpm --filter @pixi-marrow/readme-media capture --encode-only  # README clips again from out/*.mp4
pnpm --filter @pixi-marrow/readme-media dev                    # open http://localhost:5173/?scene=hero
```

Output:

- `out/<name>.mp4`: twice the frame size at 60 fps, for release posts. The repo does not hold it.
- `.github/media/<name>.webp`: the copy for the README, an animated WebP at the frame width, 30 fps and quality 90 by default. `CLIP_FPS` and `CLIP_QUALITY` change that, and `clip` in a scene changes it for one clip. Keep each one small: every new recording adds to the size of the repository.

The README clips are animated WebP, not MP4 or GIF. GitHub removes a `<video>` tag from a README, and a video that it hosts does not start or loop on its own. An `<img>` plays a WebP and loops it like a GIF. A WebP keeps every colour, where a GIF has 256 and dithers the rest.
