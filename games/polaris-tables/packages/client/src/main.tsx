import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './game';
import './index.css';
import { App } from './App';
import { StoreProvider } from './state/store';
import { installAudioUnlock } from './lib/audio';

installAudioUnlock();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
);

// PWA：新版本接管后自动刷新一次（会话由 localStorage 恢复，不影响对局）
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
}
