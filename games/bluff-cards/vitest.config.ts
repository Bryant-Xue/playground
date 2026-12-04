import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * 根级 Vitest 配置。
 * 测试全部直接跑 TypeScript 源码，通过 alias 把 `@bluff-cards/shared`
 * 指向 shared 包源码，避免必须先 build 才能测试。
 */
export default defineConfig({
  resolve: {
    alias: {
      '@bluff-cards/shared': fileURLToPath(
        new URL('./packages/shared/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['packages/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    pool: 'forks',
  },
});
