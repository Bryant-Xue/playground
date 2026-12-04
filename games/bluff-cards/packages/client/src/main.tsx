import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';
import { installAudioUnlock } from './lib/audio';
import { BASE } from './lib/base';

installAudioUnlock();

/**
 * 发布新版本后，Service Worker 会在后台装好新文件并接管页面（autoUpdate）。
 * 这里在「接管」发生时自动刷新一次，玩家就不会继续用着旧界面；
 * 刷新后会话会自动恢复，不影响正在进行的对局。首次安装（之前没有 SW）时不刷新。
 */
/*
 * 只有「之前就由本游戏自己的 SW 控制」时才需要刷新。第一次从大厅进来时，页面先由大厅的
 * SW（作用域 /）控制，随后本游戏的 SW（作用域 /bluff/）接管——这次接管不需要刷新，
 * 否则玩家刚输入昵称就会被刷掉。
 */
const prevController = 'serviceWorker' in navigator ? navigator.serviceWorker.controller : null;
const controlledByOwnSw =
  !!prevController && new URL(prevController.scriptURL).pathname.startsWith(BASE);
if (controlledByOwnSw) {
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  });
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('缺少 #root 容器');
}

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
