import { actionForKey } from './mediaBinKeys.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

let prevented = false;
const evt = (key: string) => {
  prevented = false;
  return { key, preventDefault: () => { prevented = true; } };
};

// ArrowUp → move -1
let a = actionForKey(evt('ArrowUp'));
assert(a.kind === 'move' && a.direction === -1, 'ArrowUp → move -1');
assert(prevented, 'ArrowUp prevents default');

// ArrowDown → move 1
a = actionForKey(evt('ArrowDown'));
assert(a.kind === 'move' && a.direction === 1, 'ArrowDown → move 1');
assert(prevented, 'ArrowDown prevents default');

// Enter → activate
a = actionForKey(evt('Enter'));
assert(a.kind === 'activate', 'Enter → activate');
assert(prevented, 'Enter prevents default');

// Space → activate
a = actionForKey(evt(' '));
assert(a.kind === 'activate', 'Space → activate');
assert(prevented, 'Space prevents default');

// Home → jump start
a = actionForKey(evt('Home'));
assert(a.kind === 'jump' && a.target === 'start', 'Home → jump start');
assert(prevented, 'Home prevents default');

// End → jump end
a = actionForKey(evt('End'));
assert(a.kind === 'jump' && a.target === 'end', 'End → jump end');
assert(prevented, 'End prevents default');

// Escape → clear selection
a = actionForKey(evt('Escape'));
assert(a.kind === 'clear', 'Escape → clear selection');
assert(prevented, 'Escape prevents default');

// Unrelated keys → ignore, no preventDefault
for (const key of ['a', 'Tab', 'ArrowLeft', 'ArrowRight', 'Delete', 's', 'M', '[', ']', ',', '.']) {
  a = actionForKey(evt(key));
  assert(a.kind === 'ignore', `${key} → ignore`);
  assert(!prevented, `${key} does not prevent default`);
}

console.log('mediaBinKeys.test.ts passed');
