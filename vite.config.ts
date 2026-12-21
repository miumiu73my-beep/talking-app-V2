import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

async function commit() {
  try {
    const { stdout } = await promisify(execFile)('git', ['rev-parse', '--verify', 'HEAD']);
    return /^[0-9a-f]{40}$/.test(stdout.trim()) ? stdout.trim() : null;
  } catch { return null; }
}

export default defineConfig(async () => ({
  define: { __BUILD_SHA__: JSON.stringify(await commit()) },
  base: './',
  plugins: [viteSingleFile()],
  build: { modulePreload: false, target: 'es2020', assetsInlineLimit: 100000000 },
  server: { port: 5173, strictPort: true },
}));
