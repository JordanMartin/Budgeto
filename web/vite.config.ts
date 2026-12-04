import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// VITE_HTTPS=1 (npm run dev:https) : front en https avec un certificat auto-signé, pour les services qui
// exigent une adresse de retour en https hors « localhost » (Enable Banking en production refuse localhost) :
// budgeto.localtest.me est un nom public qui pointe vers 127.0.0.1.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(loadEnv(mode, '.', 'VITE_').VITE_HTTPS ? [basicSsl()] : [])],
  server: {
    port: 5173,
    allowedHosts: ['.localtest.me'],
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
}));
