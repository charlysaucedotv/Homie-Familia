import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// En desarrollo, Vite redirige la API y el socket al servidor Node (puerto 3001).
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    proxy: {
      '/api': 'http://localhost:3001',
      '/socket.io': { target: 'http://localhost:3001', ws: true },
    },
  },
})
