/** What a lagging update reads of the official track entry of any version. */
interface LaggingEntry<A> {
    animation: A | null;
    animationLast: number;
    reverse: boolean;
    getAnimationTime(): number;
}

/**
 * The official side of `PoseEngine.advance` for one driver: what `advance`, `behind` and
 * `catchUp` of `OfficialDriver` share between the versions.
 *
 * @param current The entry of track 0 after `state.update`.
 * @param elsewhere The official `state.apply` on a second skeleton of the same data.
 * @param apply The official `Animation.apply` on the skeleton of the driver, at alpha 1, as the
 * entry applies it alone, with no list for events.
 * @param solve The official `updateWorldTransform` on the skeleton of the driver, without a step
 * of the physics.
 */
export function lagKeeper<A extends { duration: number }>(
    animationIndex: (animation: object | null) => number,
    current: () => LaggingEntry<A> | null | undefined,
    elsewhere: () => void,
    apply: (animation: A, lastTime: number, time: number) => void,
    solve: () => void,
) {
    let behind: { animation: A; last: number; time: number } | null = null;

    return {
        /** After the official `state.update`: notes what the apply of the entry reads, then applies elsewhere. */
        lag(): void {
            const entry = current();
            const animation = entry?.animation;

            if (entry === null || entry === undefined || animation === null || animation === undefined) {
                throw new Error('A lagging update needs an entry of an animation on track 0');
            }
            const time = entry.getAnimationTime();

            behind = { animation, last: entry.animationLast, time: entry.reverse ? animation.duration - time : time };
            elsewhere();
        },
        behind: (): number => (behind === null ? -1 : animationIndex(behind.animation)),
        catchUp(): void {
            if (behind === null) return;
            apply(behind.animation, behind.last, behind.time);
            behind = null;
            solve();
        },
    };
}
