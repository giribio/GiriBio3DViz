import { defineConfig } from 'vitest/config';

// Unit tests only; browser compatibility specs live in tests/compat (Playwright).
export default defineConfig({ test: { include: ['packages/**/*.test.ts', 'apps/web/src/**/*.test.ts'] } });
