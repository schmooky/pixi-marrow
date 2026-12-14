import { DEG_RAD } from './math';
import { CX, CY, UX, UY } from './physics';
import type { Pose43 } from './types';

/*
 * What the game tells the physics constraints of a 4.3 skeleton about a move of the whole
 * skeleton: the official `Skeleton.physicsTranslate` and `Skeleton.physicsRotate`.
 */

/** The official `Skeleton.physicsTranslate`: every physics constraint sees the skeleton move by `x`, `y`. */
export function physicsTranslate(pose: Pose43, x: number, y: number): void {
    const s = pose.solve.physics;

    for (const plan of pose.rig.solver.physics) {
        const o = plan.state;

        s[o + UX] = +(s[o + UX] as number) - x;
        s[o + UY] = +(s[o + UY] as number) - y;
        s[o + CX] = +(s[o + CX] as number) - x;
        s[o + CY] = +(s[o + CY] as number) - y;
    }
}

/** The official `Skeleton.physicsRotate`: every physics constraint sees the skeleton turn around `x`, `y`. */
export function physicsRotate(pose: Pose43, x: number, y: number, degrees: number): void {
    const s = pose.solve.physics;
    const r = degrees * DEG_RAD;
    const cos = Math.cos(r);
    const sin = Math.sin(r);

    for (const plan of pose.rig.solver.physics) {
        const o = plan.state;
        const dx = +(s[o + CX] as number) - x;
        const dy = +(s[o + CY] as number) - y;
        const tx = dx * cos - dy * sin - dx;
        const ty = dx * sin + dy * cos - dy;

        s[o + UX] = +(s[o + UX] as number) - tx;
        s[o + UY] = +(s[o + UY] as number) - ty;
        s[o + CX] = +(s[o + CX] as number) - tx;
        s[o + CY] = +(s[o + CY] as number) - ty;
    }
}
