import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

// BASE_PATH lets the same build target GitHub Pages (/Foundy-Flashcards/)
// and Cloudflare Pages or a custom domain (/). HashRouter keeps deep links
// working on static hosts without server rewrites.
const base = process.env.BASE_PATH ?? '/';

// A strict Content-Security-Policy is injected into production builds only
// (the dev server needs inline scripts for React Fast Refresh). Firebase
// endpoints are allowed only when the build has a Firebase project configured.
function buildCsp(env: Record<string, string>): string {
  const cloud = !!(env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID);
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  const emulators = env.VITE_FIREBASE_USE_EMULATORS === 'true';
  const google = cloud
    ? {
        script: ['https://apis.google.com'],
        connect: [
          'https://*.googleapis.com',
          'https://apis.google.com',
          'https://firebasestorage.googleapis.com',
          ...(emulators ? ['http://127.0.0.1:*', 'ws://127.0.0.1:*', 'http://localhost:*'] : []),
        ],
        frame: [authDomain ? `https://${authDomain}` : '', 'https://*.firebaseapp.com', 'https://*.web.app', 'https://accounts.google.com', 'https://apis.google.com'].filter(Boolean),
        img: ['https://*.googleusercontent.com', 'https://firebasestorage.googleapis.com', ...(emulators ? ['http://127.0.0.1:*'] : [])],
      }
    : { script: [], connect: [], frame: [], img: [] };
  return [
    "default-src 'self'",
    ["script-src 'self' 'wasm-unsafe-eval'", ...google.script].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    ["img-src 'self' data: blob:", ...google.img].join(' '),
    "worker-src 'self' blob:",
    ["connect-src 'self' blob: data:", ...google.connect].join(' '),
    google.frame.length ? `frame-src ${google.frame.join(' ')}` : "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}

function cspPlugin(csp: string): Plugin {
  return {
    name: 'foundy-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const cloud = !!(env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID);
  return {
  base,
  plugins: [
    react(),
    cspPlugin(buildCsp(env)),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Foundy Flashcards',
        short_name: 'Foundy',
        description: 'Learn smarter. Remember longer. Free, privacy-first flashcards by DevFoundy.',
        theme_color: '#ec6741',
        background_color: '#0b0b10',
        display: 'standalone',
        start_url: '.',
        scope: '.',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,ico,txt,csv,docx}'],
        // Local-only builds never run the Firebase SDK, so don't make every visitor download it.
        globIgnores: cloud ? [] : ['**/firebase-*.js'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        // Firebase Hosting serves its auth handler under /__/; never answer it from the cache.
        navigateFallbackDenylist: [/^\/__\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
          data: ['dexie', 'dexie-react-hooks'],
          // Loaded only when cloud features are used (sign-in, sync, sharing).
          firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/storage'],
        },
      },
    },
  },
  worker: { format: 'es' },
  };
});
