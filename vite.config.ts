import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Mimi's desktop body is a plain Vite + React page that Electron shows in a see-through window.
// `npm run dev` serves it with hot reload (scripts/desktop.mjs); `npm run build` writes dist/, which
// electron/main.js serves as app://mimi/ when started with `npm start`.
export default defineConfig({
  plugins: [react()],
  // Her own port, so she can run next to her lab (`mimi`, on 5173) without either one moving.
  server: { port: 5180 },
  // Two pages: her body (index.html) and the Settings window (settings.html, src/settings/).
  build: { rollupOptions: { input: { main: 'index.html', settings: 'settings.html' } } },
})
