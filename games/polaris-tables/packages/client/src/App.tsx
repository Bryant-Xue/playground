import { useEffect, useState } from 'react';
import { GAME_META } from './game';
import { storage } from './lib/session';
import { useStore } from './state/store';
import { GAME_MODULE } from './games/registry';
import { HomePage } from './pages/HomePage';
import { RoomPage } from './pages/RoomPage';
import { GamePage } from './pages/GamePage';
import { Tutorial } from './components/Tutorial';
import { Sheet, Toast } from './components/ui';

export function App() {
  const { room, me, view, path, toast, closedReason, dismissClosed, booting } = useStore();
  const [rules, setRules] = useState(false);

  // 第一次来：自动弹出图文玩法说明
  useEffect(() => {
    if (!booting && !storage.tutorialSeen()) setRules(true);
  }, [booting]);

  const closeRules = () => {
    storage.setTutorialSeen();
    setRules(false);
  };

  const invite = /^\/room\/([A-Z0-9]{6})/i.exec(path)?.[1]?.toUpperCase() ?? null;
  const inGame = Boolean(room && me && view && room.status !== 'waiting');

  let page;
  if (booting) page = <div className="flex h-full items-center justify-center text-white/50">连接中…</div>;
  else if (room && me) page = inGame ? <GamePage onRules={() => setRules(true)} /> : <RoomPage onRules={() => setRules(true)} />;
  else page = <HomePage inviteCode={invite} onRules={() => setRules(true)} />;

  return (
    <>
      {page}
      <Tutorial steps={GAME_MODULE.tutorial} open={rules} onClose={closeRules} title={GAME_META.name} />
      <Toast text={toast} />
      <Sheet open={Boolean(closedReason)} onClose={dismissClosed} title="房间已关闭">
        <p className="mb-4 text-sm text-white/70">{closedReason}</p>
        <button className="btn-primary w-full" onClick={dismissClosed}>
          好的
        </button>
      </Sheet>
    </>
  );
}
