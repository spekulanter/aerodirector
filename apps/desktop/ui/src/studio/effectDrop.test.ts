import { dragKind, lookTarget, readPayload, transitionTarget, MIME_LOOK, MIME_TRANSITION } from './effectDrop.ts';

const boxes = [
  { clipId: 'a', left: 0, width: 100 },
  { clipId: 'b', left: 100, width: 100 },
  { clipId: 'c', left: 200, width: 100 },
];
if (lookTarget(boxes, 150) !== 'b') throw new Error('look lands on the clip under the pointer');
if (lookTarget(boxes, 999) !== null) throw new Error('nothing under the pointer');
const t = transitionTarget(boxes, 190)!;
if (t.clipId !== 'c' || t.boundaryX !== 200) throw new Error('nearest cut belongs to the later clip');
if (transitionTarget(boxes, 5)!.clipId !== 'b') throw new Error('first clip start is not a cut');
if (transitionTarget([boxes[0]], 5) !== null) throw new Error('one clip has no cut');
if (dragKind([MIME_LOOK]) !== 'look' || dragKind([MIME_TRANSITION]) !== 'transition' || dragKind(['text/plain']) !== null) throw new Error('drag kind');
const p = readPayload((type) => (type === MIME_TRANSITION ? 'wipeleft' : ''));
if (!p || p.kind !== 'transition' || p.value !== 'wipeleft') throw new Error('payload');
console.log('effectDrop ok');
