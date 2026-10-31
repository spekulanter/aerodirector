import { transitionFrame } from './liveTransition.ts';
import { lookCss } from './lookCss.ts';
import type { TransitionKind } from '../bindings.ts';

const ALL: TransitionKind[] = ['fade', 'wipeleft', 'wiperight', 'wipeup', 'wipedown', 'slideleft', 'slideright', 'slideup', 'slidedown', 'fadeblack', 'fadewhite', 'dissolve', 'circleopen', 'circleclose', 'radial', 'zoomin', 'pixelize', 'smoothleft', 'smoothright'];
for (const kind of ALL) {
  for (const p of [0, 0.25, 0.5, 1]) {
    const f = transitionFrame(kind, p);
    if (!f.out || !f.incoming) throw new Error(`${kind} at ${p} has no frame`);
  }
}
if (transitionFrame('fade', 0).incoming.opacity !== 0) throw new Error('fade starts transparent');
if (transitionFrame('fade', 1).incoming.opacity !== 1) throw new Error('fade ends opaque');
if (transitionFrame('wipeleft', 0.5).incoming.clipPath !== 'inset(0 0 0 50.00%)') throw new Error('wipeleft half');
if (transitionFrame('fadeblack', 0.5).backdrop !== '#000') throw new Error('fadeblack backdrop');
if (transitionFrame('fade', 7).incoming.opacity !== 1) throw new Error('progress is clamped');
if (lookCss('none') !== 'none') throw new Error('none look');
if (!lookCss('vivid').includes('saturate(1.35)')) throw new Error('vivid look');
console.log('liveTransition ok');
