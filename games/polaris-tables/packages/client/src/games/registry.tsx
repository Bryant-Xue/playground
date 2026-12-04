/**
 * 当前构建的这款游戏。`@game` 是构建时别名（vite.config.ts），指向 games/<GAME>/module.tsx，
 * 所以每款游戏的前端包里只有自己的桌面、教程和设置项。
 */
import { MODULE } from '@game';
import type { GameModule } from './types';

export type { GameModule, ResultRow } from './types';
export const GAME_MODULE: GameModule = MODULE;
