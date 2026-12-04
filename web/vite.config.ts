import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// VITE_HTTPS=1 (npm run dev:https) : front en https://localhost:5173 avec un certificat auto-signé,
// pour les services qui exigent une adresse de retour en https (Enable Banking en production).
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(loadEnv(mode, '.', 'VITE_').VITE_HTTPS ? [basicSsl()] : [])],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
}));
