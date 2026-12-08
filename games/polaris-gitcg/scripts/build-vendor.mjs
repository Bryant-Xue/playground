/**
 * 将 @gi-tcg/core、@gi-tcg/data 与 @gi-tcg/typings（含 ES Explicit Resource Management `using` 语法）
 * 通过 esbuild 降级编译为兼容 Node 22 的纯 ESM 单文件（packages/server/vendor/vendor-gitcg.mjs），
 * 确保 vitest 测试环境、tsx 开发环境与 dist 生产环境使用同一相对路径和同一份编译产物。
 */
import esbuild from 'esbuild';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'packages/server/vendor');
mkdirSync(outDir, { recursive: true });

await esbuild.build({
  stdin: {
    contents: `
      export * from '@gi-tcg/core';
      export { default as loadGitcgData } from '@gi-tcg/data';
    `,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.join(outDir, 'vendor-gitcg.mjs'),
  banner: {
    js: '// Bundled @gi-tcg/core@0.21.0 + @gi-tcg/data@0.21.0 (AGPL-3.0-or-later) for Node >=22\n',
  },
});

console.log('[build:vendor] generated packages/server/vendor/vendor-gitcg.mjs');
