// Boots the local server on a free port with AI switched off, runs the browser smoke checks
// and exits non-zero if any check fails.   node techpack/test/run-smoke.mjs
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server.js';
import { run } from './smoke.spec.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'out');
await mkdir(outDir, { recursive: true });

// No key and no passcode: nothing in this run can reach the AI service.
const server = createServer({ deps: { fetch: async () => { throw new Error('network is off in the smoke test'); }, env: {} } });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

let failed = 1;
try {
  failed = await run({ baseUrl, outDir });
} catch (err) {
  console.error(`Smoke run crashed: ${err?.stack || err}`);
} finally {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}
process.exit(failed ? 1 : 0);
