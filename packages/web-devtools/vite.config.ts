import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { vibenessWebDevtools } from './src/index.ts';

export default defineConfig({
  devtools: {
    apply: 'serve',
  },
  plugins: [react(), vibenessWebDevtools()],
});
