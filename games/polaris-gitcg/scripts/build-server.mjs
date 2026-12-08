/**
 * 将 @gitcg/server 编译为兼容 Node 22 的生产运行入口（packages/server/dist/index.js）。
 * 保持 express / socket.io / ../vendor/vendor-gitcg.mjs 为外部依赖。
 */
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverDir = path.join(root, 'packages/server');

await esbuild.build({
  entryPoints: [path.join(serverDir, 'src/index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.join(serverDir, 'dist/index.js'),
  external: ['express', 'socket.io', '../vendor/vendor-gitcg.mjs'],
  alias: {
    '@gitcg/shared': path.join(root, 'packages/shared/src/index.ts'),
  },
});

console.log('[build:server] generated packages/server/dist/index.js');
