import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()], root: '.',
  server: { host:'127.0.0.1', proxy: { '/api': 'http://127.0.0.1:5000', '/health': 'http://127.0.0.1:5000' } },
  build: { outDir: 'dist' }
});
