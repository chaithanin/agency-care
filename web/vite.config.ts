import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    proxy: {
      // dev: proxy /api และ /uploads ไป backend
      '/api': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
    },
  },
  build: {
    // Split big, rarely-changing vendors into their own cached chunks (#20 performance).
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@mui') || id.includes('@emotion')) return 'vendor-mui';
          if (id.includes('recharts') || id.includes('/d3-') || id.includes('victory')) return 'vendor-charts';
          if (id.includes('react-beautiful-dnd')) return 'vendor-dnd';
          if (id.includes('jspdf') || id.includes('html2canvas') || id.includes('leaflet')) return 'vendor-heavy';
          // Keep react/react-dom/router in the general vendor chunk — isolating them creates a
          // circular chunk (vendor <-> vendor-react) that can crash on init.
          return 'vendor';
        },
      },
    },
    chunkSizeWarningLimit: 1200,
  },
});
