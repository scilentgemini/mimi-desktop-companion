// Reads corpus/chats.txt into training text. See the top of that file for the format.

// A fixed alphabet (unlike Lab 01, which takes whatever its corpus contains): adding chats never changes it,
// so a saved brain keeps fitting however much you write.
export const ALPHABET = "\n !\"%&'()+,-./0123456789:;?abcdefghijklmnopqrstuvwxyz";
const ALLOWED = new Set(ALPHABET);

export type Problem = { line: number; text: string };
export type ChatSet = {
  chats: string[]; // each chat: "you: …\nmimi: …" (no trailing newline)
  turns: number; // how many mimi: lines she can learn from
  chars: number;
  problems: Problem[];
};

/** Lowercase and keep only her alphabet. Fancy quotes and dashes become plain ones first. */
export function clean(s: string): string {
  return [...s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')]
    .filter((c) => ALLOWED.has(c))
    .join('');
}

export function parseChats(file: string): ChatSet {
  const chats: string[] = [];
  const problems: Problem[] = [];
  let current: string[] = [];
  let turns = 0;
  const flush = () => {
    if (current.length) chats.push(current.join('\n'));
    current = [];
  };
  file.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line.startsWith('#')) return;
    if (!line) return flush();
    const m = /^(you|mimi)\s*:\s*(.+)$/i.exec(line);
    if (!m) {
      problems.push({ line: i + 1, text: `doesn't start with "you:" or "mimi:": ${line.slice(0, 50)}` });
      return;
    }
    const who = m[1].toLowerCase();
    const said = clean(m[2]).trim();
    if (!said) return;
    if (who === 'mimi') turns++;
    if (current.length === 0 && who === 'mimi') problems.push({ line: i + 1, text: 'chat starts with mimi: (fine, but usually "you:" comes first)' });
    current.push(`${who}: ${said}`);
  });
  flush();
  const chars = chats.reduce((n, c) => n + c.length + 2, 0);
  return { chats, turns, chars, problems };
}
