import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Use the same bind address as the API so the dev proxy follows the same network setting.
  const env = { ...loadEnv(mode, '..', 'CLACK_'), ...process.env };
  const host = env.CLACK_HOST?.trim() || '127.0.0.1';
  const target = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host;
  const server = `http://${target.includes(':') ? `[${target}]` : target}:${env.CLACK_PORT ?? 4317}`;

  return {
    plugins: [svelte()],
    server: {
      // In development the UI is served by Vite and reaches the clack server through this proxy.
      host,
      port: 5173,
      proxy: {
        // Written out in full: the short form ('/api': server) rewrites the Host header,
        // and the server then refuses the request as coming from another site.
        '/api': { target: server },
        '/ws': { target: server, ws: true },
      },
    },
  };
});
