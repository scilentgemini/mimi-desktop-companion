// npm run brain:import -- <path to mimi-chat.json>
// Copies a newer trained chat-brain from her lab (the `mimi` project, public/brain/mimi-chat.json) into this one.
// The lab is where she learns; this app only answers with what she learned, so bring her brain over after training.
// Checks it's really a Mimi brain of the same model shape before replacing the current one.
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const from = process.argv[2];
const to = resolve('public/brain/mimi-chat.json');
if (!from) {
  console.error('usage: npm run brain:import -- <path to the lab\'s public/brain/mimi-chat.json>');
  process.exit(1);
}
if (!existsSync(from)) {
  console.error(`not found: ${from}`);
  process.exit(1);
}

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const next = read(from);
if (next.format !== 'mimi-brain/1' || !next.weights || !next.shape) {
  console.error('that file is not a saved Mimi brain');
  process.exit(1);
}
if (existsSync(to)) {
  const now = read(to);
  const same = JSON.stringify(now.shape) === JSON.stringify(next.shape) && now.alphabet === next.alphabet;
  if (!same) {
    console.error('that brain has a different model shape or alphabet than this app expects.');
    console.error('If her lab changed the model size or recipe, copy the lab\'s src/lab02/ files over too (see README).');
    process.exit(1);
  }
  console.log(`replacing her brain from step ${now.step.toLocaleString()} with step ${next.step.toLocaleString()}`);
}
copyFileSync(from, to);
console.log(`done: ${to}`);
