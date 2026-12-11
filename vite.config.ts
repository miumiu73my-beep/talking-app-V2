import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: { modulePreload: false, target: 'es2020', assetsInlineLimit: 100000000 },
  server: { port: 5173, strictPort: true },
});
