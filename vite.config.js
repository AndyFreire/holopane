import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

// This config builds the demo website. The npm package itself (lib/) needs
// no build step: it ships as plain JavaScript modules.
export default defineConfig(({ mode }) => ({
  // GitHub Pages serves this site from /<repo-name>/. The deploy workflow sets
  // BASE_PATH for you; locally it stays '/'.
  base: process.env.BASE_PATH || '/',

  // `npm run dev:phone` uses mode "phone": it serves over HTTPS on your Wi-Fi
  // network so your phone can open it (browsers only allow the camera on HTTPS).
  plugins: mode === 'phone' ? [basicSsl()] : [],

  server: {
    port: 5173,
  },

  build: {
    target: 'es2022',
    // Three.js alone is ~550 kB (about 140 kB compressed). That's expected.
    chunkSizeWarningLimit: 800,
    // Every page of the site.
    rolldownOptions: {
      input: {
        demo: resolve(root, 'index.html'),
        debug: resolve(root, 'debug.html'),
        minimal: resolve(root, 'examples/minimal.html'),
      },
    },
  },
}));
