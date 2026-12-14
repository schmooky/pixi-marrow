import { MarrowError } from '../../base/errors';
import type { AttachmentData, SequenceData, VertexData } from '../../model/attachments';
import type { SkeletonModel } from '../../model/model';
import { requireAtMost } from './limits';

/** The most vertices a mesh can have. The model stores triangle indices as unsigned 16-bit integers. */
const MAX_MESH_VERTICES = 0x10000;
/** The most digits of the frame index in the region names of a sequence. */
const MAX_DIGITS = 0x7fff;

/**
 * True when the weights fit the attachment. Each vertex has a count of bones that is not below 0.
 * The vertices are as many as the attachment has, and each bone of a vertex has an x, a y and a
 * weight. A count below 0 comes from a JSON file, or from more than 32,767 bones in a binary file.
 */
function weightsFit(data: VertexData): boolean {
    const { bones, vertices, worldVerticesLength } = data;
    let vertexCount = 0;
    let weightCount = 0;

    if (bones === null) return true;
    for (let i = 0; i < bones.length; vertexCount++) {
        const count = bones[i] ?? 0;

        if (count < 0) return false;
        i += count + 1;
        weightCount += count;
    }

    return vertexCount * 2 === worldVerticesLength && weightCount * 3 === vertices.length;
}

/**
 * True when an atlas can have regions for a sequence. A region name has the index of a frame in
 * `digits` characters, and no operating system takes a path of more than 32,767 characters.
 *
 * The number in the name of a frame is the start plus the index of the frame. A binary file holds
 * the start as a 32-bit integer. A larger start from a JSON file gives every frame the same
 * number, and then one region of an atlas is enough for any count of frames. The square is below
 * 1e21 for every 32-bit integer, and the check is false for a start that is no number.
 */
function sequenceFits(sequence: SequenceData | null): boolean {
    return (
        sequence === null ||
        (sequence.count >= 0 && sequence.setupIndex >= 0 && sequence.digits <= MAX_DIGITS && sequence.start ** 2 < 1e21)
    );
}

/**
 * True when an attachment holds only what an export of Spine can hold. The official readers store
 * the weights, the triangles, the hull and the sequence as the file has them. The runtime then
 * reads past its arrays, loops without an end, or builds a region name without an end.
 */
function attachmentFits(attachment: AttachmentData, user: string): boolean {
    if (attachment.type === 'point') return true;
    if (attachment.type === 'region') return sequenceFits(attachment.sequence);
    if (attachment.type !== 'mesh') return weightsFit(attachment);
    const { triangles, hullLength, worldVerticesLength } = attachment;

    requireAtMost(worldVerticesLength / 2, MAX_MESH_VERTICES, `The number of vertices of ${user}`);

    return (
        weightsFit(attachment) &&
        sequenceFits(attachment.sequence) &&
        hullLength >= 0 &&
        hullLength <= worldVerticesLength &&
        triangles.every((index) => index * 2 < worldVerticesLength)
    );
}

/**
 * Checks what every reader must refuse, whatever the format and the version, once a file is read.
 *
 * A timeline that animates the dark color of a slot needs a slot with a dark color. The official
 * readers take such a file and fail when the animation plays. This check fails at the import, with
 * the names of the animation and the slot.
 *
 * The weights, the triangles, the hull and the sequence of an attachment must fit its vertices
 * and the limits of the model. The official readers store them as the file has them.
 *
 * @example
 * return checkModel({ version: '4.3', ...header, bones, slots, events, constraints, skins, animations });
 */
export function checkModel(model: SkeletonModel): SkeletonModel {
    const { hasDark, names } = model.slots;

    for (const skin of model.skins) {
        for (const { name, attachment } of skin.attachments) {
            const user = `The attachment "${name}" of the skin "${skin.name}"`;

            if (!attachmentFits(attachment, user)) {
                throw new MarrowError(
                    'invalid-data',
                    `${user} has vertices or a sequence that Spine does not export.`,
                    { fix: 'Export the skeleton again from Spine.' },
                );
            }
        }
    }
    for (const animation of model.animations) {
        for (const timeline of animation.timelines) {
            if (timeline.kind !== 'rgba2' && timeline.kind !== 'rgb2') continue;
            if (hasDark[timeline.target] === 1) continue;
            const slot = names[timeline.target] ?? String(timeline.target);

            throw new MarrowError(
                'invalid-data',
                `The animation "${animation.name}" animates the dark color of the slot "${slot}", which has none.`,
                {
                    fix: `In Spine, turn on "Tint black" for the slot "${slot}" or delete its two-color keys, then export again.`,
                },
            );
        }
    }

    return model;
}
