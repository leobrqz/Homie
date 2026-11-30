import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiTarget = process.env.OURHOME_API_TARGET ?? 'http://127.0.0.1:3031';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    watch: { ignored: ['**/dist/**'] },
    proxy: {
      '/api': {
        target: apiTarget,
        configure(proxy) {
          proxy.on('proxyReq', (proxyRequest, request) => {
            const browserHost = request.headers.host;
            if (browserHost) proxyRequest.setHeader('x-forwarded-host', browserHost);
            proxyRequest.setHeader('x-forwarded-proto', request.socket.encrypted ? 'https' : 'http');
          });
        },
      },
    },
  },
  build: { outDir: 'dist/public', emptyOutDir: true }
});
