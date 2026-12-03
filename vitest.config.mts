import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@skytop/ultrasharp': path.resolve(import.meta.dirname, 'packages/skytop-ultrasharp/src/index.ts'), '@': path.resolve(import.meta.dirname, 'src') } },
  test: { include: ['tests/**/*.test.ts', 'packages/*/test/**/*.test.ts'], environment: 'node' },
});
