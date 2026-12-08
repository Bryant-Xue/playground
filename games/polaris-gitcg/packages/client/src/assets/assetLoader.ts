/**
 * 客户端按需资源加载、缓存与本地导入管理器：
 *  - 自动加载服务端可选的 `/api/assets/manifest`（若管理员在本地配置了自定义资源包）
 *  - 支持玩家从浏览器直接选择本地目录（`manifest.json` 或按 `<id>.<ext>` 命名的文件），全部以本地 Blob URL 解析
 *  - 带按需加载与失败回退机制，零外部 CDN / API 请求
 */
import {
  clearAssetPackOverrides,
  markAssetUrlBroken,
  registerAssetPack,
  type AssetPackOverrides,
} from '@gitcg/shared';

const activeObjectUrls: string[] = [];
const preloadedUrls = new Set<string>();

export async function syncServerAssetManifest(baseUrl: string): Promise<void> {
  try {
    const res = await fetch(`${baseUrl}api/assets/manifest`);
    if (!res.ok) return;
    const json = (await res.json()) as { ok: boolean; pack?: AssetPackOverrides };
    if (json.ok && json.pack) {
      registerAssetPack(json.pack);
    }
  } catch {
    /* 离线/未配置本地资源包时静默使用内置矢量资源 */
  }
}

export function resetLocalAssetPack(): void {
  for (const url of activeObjectUrls.splice(0)) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }
  clearAssetPackOverrides();
}

export function reportAssetLoadError(url: string | undefined): void {
  if (url) markAssetUrlBroken(url);
}

export function warmSingleImage(url: string | undefined): void {
  if (!url || preloadedUrls.has(url) || typeof Image === 'undefined') return;
  preloadedUrls.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.onerror = () => markAssetUrlBroken(url);
  img.src = url;
}

/**
 * 从用户本地文件夹导入自定义视觉资源：
 *  - 优先识别根目录中的 `manifest.json`（按相对路径替换为 Blob URL）
 *  - 同时自动按目录/文件名规则匹配：
 *    `portraits/<id>.*` -> characterPortraits[id]
 *    `cards/<id>.*` -> cardArtworks[id]
 *    `summons/<id>.*` -> summonArtworks[id]
 *    `statuses/<id>.*` -> statusIcons[id]
 *    `<1xxx>.*` (4位字符ID) 或 `<3xxxxx>.*` (6位行动牌ID)
 *    `card-back.*` -> cardBackUrl, `board-bg.*` -> boardBackgroundUrl
 */
export async function importLocalAssetFiles(files: FileList): Promise<{
  importedCount: number;
  packName: string;
}> {
  resetLocalAssetPack();
  const relMap = new Map<string, string>();
  let manifestFile: File | null = null;

  const pack: AssetPackOverrides = {
    packName: '本地导入自定义素材包',
    license: 'User Local Asset Pack (Browser Memory Blob)',
    characterPortraits: {},
    cardArtworks: {},
    summonArtworks: {},
    statusIcons: {},
  };

  let count = 0;
  for (const file of Array.from(files)) {
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    if (rel.endsWith('manifest.json')) {
      manifestFile = file;
      continue;
    }
    if (!/\.(png|webp|jpe?g|svg|gif)$/i.test(file.name)) continue;
    const blobUrl = URL.createObjectURL(file);
    activeObjectUrls.push(blobUrl);
    relMap.set(rel, blobUrl);
    relMap.set(file.name, blobUrl);

    const lower = rel.toLowerCase();
    const idMatch = /(\d{4,6})\.(png|webp|jpe?g|svg|gif)$/i.exec(file.name);
    if (lower.includes('card-back') || lower.includes('cardback')) {
      pack.cardBackUrl = blobUrl;
      count += 1;
    } else if (lower.includes('board-bg') || lower.includes('boardbg') || lower.includes('tabletop')) {
      pack.boardBackgroundUrl = blobUrl;
      count += 1;
    } else if (idMatch) {
      const id = Number(idMatch[1]);
      if (lower.includes('summon')) {
        pack.summonArtworks![id] = blobUrl;
        count += 1;
      } else if (lower.includes('status')) {
        pack.statusIcons![id] = blobUrl;
        count += 1;
      } else if (lower.includes('portrait') || (id >= 1000 && id < 9999 && !lower.includes('card'))) {
        pack.characterPortraits![id] = blobUrl;
        count += 1;
      } else {
        pack.cardArtworks![id] = blobUrl;
        count += 1;
      }
    }
  }

  if (manifestFile) {
    try {
      const parsed = JSON.parse(await manifestFile.text()) as AssetPackOverrides;
      if (parsed.packName) pack.packName = parsed.packName;
      if (parsed.license) pack.license = parsed.license;
      const resolveRecord = (rec?: Record<number, string>) => {
        if (!rec) return undefined;
        const out: Record<number, string> = {};
        for (const [k, v] of Object.entries(rec)) {
          out[Number(k)] = relMap.get(v) ?? v;
        }
        return out;
      };
      if (parsed.characterPortraits) Object.assign(pack.characterPortraits!, resolveRecord(parsed.characterPortraits));
      if (parsed.cardArtworks) Object.assign(pack.cardArtworks!, resolveRecord(parsed.cardArtworks));
      if (parsed.summonArtworks) Object.assign(pack.summonArtworks!, resolveRecord(parsed.summonArtworks));
      if (parsed.statusIcons) Object.assign(pack.statusIcons!, resolveRecord(parsed.statusIcons));
      if (parsed.cardBackUrl) pack.cardBackUrl = relMap.get(parsed.cardBackUrl) ?? parsed.cardBackUrl;
      if (parsed.boardBackgroundUrl) pack.boardBackgroundUrl = relMap.get(parsed.boardBackgroundUrl) ?? parsed.boardBackgroundUrl;
    } catch {
      /* ignore malformed manifest, rely on filename heuristic */
    }
  }

  registerAssetPack(pack);
  return { importedCount: count, packName: pack.packName! };
}
