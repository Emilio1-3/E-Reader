import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Firebase is needed at startup (sign-in) and is most of the main
        // bundle; as its own chunk it downloads in parallel and stays cached
        // across app releases. The reader and pdf.js are lazy chunks.
        manualChunks(id) {
          if (/node_modules[\\/](@firebase|firebase)[\\/]/.test(id)) return 'firebase';
        },
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: ['e-reader-f1rq.onrender.com'],
  },
})