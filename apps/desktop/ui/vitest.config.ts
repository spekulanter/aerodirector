import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.dom.test.{ts,tsx}'],
    globals: true,
    isolate: false,
  },
});
