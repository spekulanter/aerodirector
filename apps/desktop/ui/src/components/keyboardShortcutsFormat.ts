export interface ShortcutRow {
  keys: string;
  description: string;
}

export interface ShortcutSection {
  title: string;
  shortcuts: ShortcutRow[];
}

export function formatShortcutsAsText(sections: ShortcutSection[]): string {
  return sections
    .map((section) => {
      const header = `${section.title}\n`;
      const rows = section.shortcuts
        .map((s) => `  ${s.description}: ${s.keys}`)
        .join('\n');
      return header + rows;
    })
    .join('\n\n');
}
