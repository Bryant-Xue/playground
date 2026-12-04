/** 完整的动作与聊天记录（牌桌左上角的消息记录点开就是它） */
import { useLayoutEffect, useRef, useState } from 'react';
import { useStore, type LogItem } from '../state/store';

export function LogDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { log } = useStore();
  const [tab, setTab] = useState<'all' | 'chat'>('all');
  const listRef = useRef<HTMLDivElement>(null);
  const shown = tab === 'chat' ? log.filter((l) => l.kind === 'chat') : log;
  useLayoutEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [open, shown.length]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="动作与聊天记录">
      <button aria-label="关闭" className="absolute inset-0 animate-fade-in bg-black/40" onClick={onClose} />
      <div className="panel-strong absolute left-2 top-[calc(8px+var(--safe-top))] flex max-h-[72vh] w-[min(380px,calc(100vw-16px))] animate-slide-down flex-col p-3">
        <div className="mb-2 flex items-center gap-2">
          <div className="seg flex-1">
            <button aria-pressed={tab === 'all'} onClick={() => setTab('all')}>
              全部动作
            </button>
            <button aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}>
              聊天互动
            </button>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="关闭记录">
            ✕
          </button>
        </div>
        <div ref={listRef} className="min-h-[120px] flex-1 space-y-1 overflow-y-auto pr-1" data-testid="log-list">
          {shown.length === 0 && <div className="py-8 text-center text-sm text-white/40">还没有记录</div>}
          {shown.map((item) => (
            <LogRow key={item.id} item={item} />
          ))}
        </div>
      </div>
    </div>
  );
}

function LogRow({ item }: { item: LogItem }) {
  const time = new Date(item.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return (
    <div
      className={`rounded-lg px-2.5 py-1.5 text-[13px] leading-snug ${
        item.kind === 'chat' ? 'bg-gold-400/10 text-gold-400' : item.kind === 'system' ? 'text-white/50' : 'bg-white/[0.04] text-white/85'
      }`}
    >
      <span className="mr-1.5 text-[10px] text-white/35">{time}</span>
      {item.text}
    </div>
  );
}
