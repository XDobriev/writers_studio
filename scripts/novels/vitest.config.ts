import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { environment: 'jsdom', include: ['scripts/novels/*.check.ts'], testTimeout: 240_000, hookTimeout: 240_000 } });
