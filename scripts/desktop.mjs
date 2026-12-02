// npm run dev: start Vite's dev server, then open Mimi's desktop body pointed at it.
// Edits to src/ hot-reload into her like on the website; closing her stops the server.
// Extra arguments go to Electron, e.g. npm run dev -- --remote-debugging-port=9229
import { spawn } from 'node:child_process';
import electron from 'electron'; // in plain Node this is the path to the Electron binary
import { createServer } from 'vite';

const server = await createServer();
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://localhost:5173/';
const child = spawn(electron, ['.', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, MIMI_DEV_URL: base } });
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill());
