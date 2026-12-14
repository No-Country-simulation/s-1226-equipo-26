import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // El primer arranque en frío (Windows) puede tardar más que el default de 10s.
    hookTimeout: 60_000,
  },
});
