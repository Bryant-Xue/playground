import { useEffect, useState } from 'react';
import type { AssetCoverageSummary } from '@gitcg/shared';
import { importLocalAssetFiles, resetLocalAssetPack } from '../assets/assetLoader';

const BASE = import.meta.env.BASE_URL || '/gitcg/';

export function AssetPackModal({
  open,
  onClose,
  onAssetsUpdated,
}: {
  open: boolean;
  onClose: () => void;
  onAssetsUpdated: () => void;
}) {
  const [coverage, setCoverage] = useState<AssetCoverageSummary | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    fetch(`${BASE}api/assets/coverage`)
      .then((r) => r.json())
      .then((json: { ok: boolean; coverage?: AssetCoverageSummary }) => {
        if (json.ok && json.coverage) setCoverage(json.coverage);
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#e2b85c]/35 bg-[#0e1524] p-5 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
          <div>
            <h3 className="text-lg font-bold text-[#f6dc9a]">本地美术资源与许可管理</h3>
            <p className="text-xs text-white/60">默认使用本仓库原创矢量 SVG + 离线 Web Audio 音效（零外部 CDN 请求 / 零版权再分发）</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-white/15 px-3 py-1 text-xs hover:bg-white/10">
            关闭
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-black/30 p-3 text-xs">
          <label className="cursor-pointer rounded-lg bg-[#f6dc9a] px-3 py-1.5 font-bold text-[#2b1800] hover:brightness-110">
            导入本地素材文件夹（manifest.json / 按卡牌ID命名）
            <input
              type="file"
              multiple
              // @ts-expect-error webkitdirectory is supported by Chromium/Safari for local folder import
              webkitdirectory="true"
              className="hidden"
              onChange={async (e) => {
                const files = e.target.files;
                if (!files || files.length === 0) return;
                const res = await importLocalAssetFiles(files);
                setStatusMsg(`已从本地加载「${res.packName}」，成功映射 ${res.importedCount} 项视觉资源（仅保存在本地浏览器内存）。`);
                onAssetsUpdated();
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              resetLocalAssetPack();
              setStatusMsg('已恢复默认内置 Polaris 原创矢量素材包。');
              onAssetsUpdated();
            }}
            className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-white/80 hover:bg-white/15"
          >
            恢复默认矢量主题
          </button>
          {statusMsg && <span className="text-emerald-300">{statusMsg}</span>}
        </div>

        {coverage && (
          <div className="overflow-x-auto rounded-xl border border-white/10">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/5 text-white/70">
                <tr>
                  <th className="px-3 py-2">资源类别</th>
                  <th className="px-3 py-2">应有总数</th>
                  <th className="px-3 py-2">正式/矢量覆盖</th>
                  <th className="px-3 py-2">占位回退</th>
                  <th className="px-3 py-2">来源及许可</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {coverage.items.map((item) => (
                  <tr key={item.category} className="hover:bg-white/[0.03]">
                    <td className="px-3 py-2 font-semibold text-white">{item.label}</td>
                    <td className="px-3 py-2 font-mono">{item.totalExpected}</td>
                    <td className="px-3 py-2 font-mono text-emerald-300">{item.officialArtCount}</td>
                    <td className="px-3 py-2 font-mono text-amber-200">{item.builtinVectorFallbackCount}</td>
                    <td className="px-3 py-2 text-white/70">{item.license}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
