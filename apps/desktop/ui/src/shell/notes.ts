// The notes of a release, written in Markdown, as plain lines for a window.

export interface NoteLine {
  kind: 'head' | 'item' | 'text';
  text: string;
}

const plain = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')
    .trim();

/** What follows a line of dashes is for the page of the release. */
export function noteLines(notes: string): NoteLine[] {
  const lines: NoteLine[] = [];
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^-{3,}$/.test(line)) break;
    if (!line) continue;
    const head = /^#+\s+(.*)$/.exec(line);
    const item = /^[-*]\s+(.*)$/.exec(line);
    const last = lines.at(-1);
    if (head) lines.push({ kind: 'head', text: plain(head[1]!) });
    else if (item) lines.push({ kind: 'item', text: plain(item[1]!) });
    else if (last && last.kind === 'item' && /^\s/.test(raw)) last.text += ` ${plain(line)}`;
    else lines.push({ kind: 'text', text: plain(line) });
  }
  return lines;
}
