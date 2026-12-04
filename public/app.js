/* Polaris 游乐场 · 大厅前端（原生 JS，无依赖） */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const grid = $('#grid');
  const liveText = $('#live-text');
  const livePill = $('#live-pill');
  const form = $('#join-form');
  const input = $('#join-code');
  const msg = $('#join-msg');
  const joinBtn = $('#join-btn');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  let games = [];
  let apiOk = false;

  /* ------------------------------ 工具 ------------------------------ */
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 隐私模式 */ } },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(String(c)) ? c : '#9aa6ff');
  const safePath = (p) => (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') ? p : '/');

  function hash(str) {
    let h = 2166136261;
    for (const ch of String(str)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /** 没有配置封面时，按游戏 id 生成一张抽象几何封面 */
  function generatedCover(g) {
    const a = safeColor(g.accent);
    const h = hash(g.id);
    const shapes = [];
    for (let i = 0; i < 7; i += 1) {
      const x = (h >> (i * 3)) % 640;
      const y = ((h >> (i * 2)) * 7 + i * 61) % 400;
      const r = 30 + ((h >> i) % 90);
      shapes.push(i % 2
        ? `<circle cx="${x}" cy="${y}" r="${r}" fill="${a}" fill-opacity="${0.1 + (i % 3) * 0.06}"/>`
        : `<rect x="${x - r / 2}" y="${y - r / 2}" width="${r}" height="${r}" rx="${r / 5}" transform="rotate(${(h >> i) % 90} ${x} ${y})" fill="#fff" fill-opacity="${0.04 + (i % 3) * 0.03}"/>`);
    }
    const glyph = esc(Array.from(g.name || '?')[0]);
    return `<svg viewBox="0 0 640 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs><linearGradient id="gc-${esc(g.id)}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="#0b0c14"/></linearGradient></defs>
      <rect width="640" height="400" fill="url(#gc-${esc(g.id)})"/>${shapes.join('')}
      <text x="320" y="252" text-anchor="middle" font-size="150" font-weight="800" fill="#fff" fill-opacity=".9" font-family="-apple-system,'PingFang SC','Noto Sans SC',sans-serif">${glyph}</text>
    </svg>`;
  }

  const ICON = {
    users: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="8" r="3.5"/><path d="M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.6a3.5 3.5 0 0 1 0 6.8"/></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>',
    wrench: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0 5 5l-8.4 8.4a2.1 2.1 0 0 1-3-3z"/></svg>',
    bot: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01"/></svg>',
    spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c.6 4.6 2.4 6.4 7 7-4.6.6-6.4 2.4-7 7-.6-4.6-2.4-6.4-7-7 4.6-.6 6.4-2.4 7-7z"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  };
  function tagIcon(t) {
    if (/AI|智能|大模型/i.test(t)) return ICON.spark;
    if (/电脑|机器人|单人/.test(t)) return ICON.bot;
    return '';
  }

  function playersText(p) {
    if (!p) return '';
    if (p.min && p.max) return p.min === p.max ? `${p.min} 人` : `${p.min}–${p.max} 人`;
    return p.min ? `${p.min} 人起` : `最多 ${p.max} 人`;
  }

  function statusInfo(g) {
    if (g.status === 'maintenance') return { cls: 'maintenance', text: '维护中', rooms: '暂时无法进入' };
    if (g.status === 'online') {
      const n = Number.isFinite(g.rooms) ? g.rooms : null;
      return { cls: 'online', text: n ? `${n} 个房间在线` : '在线', rooms: n === 0 ? '暂无房间，来开第一桌' : '' };
    }
    return { cls: 'unknown', text: '状态未知', rooms: '' };
  }

  /* ------------------------------ 渲染 ------------------------------ */
  function cardHtml(g, i) {
    const s = statusInfo(g);
    const down = g.status === 'maintenance';
    const tag = down ? 'div' : 'a';
    const attrs = down
      ? `aria-disabled="true" aria-label="${esc(g.name)}（维护中）"`
      : `href="${esc(safePath(g.path))}" aria-label="进入${esc(g.name)}"`;
    const cover = g.cover
      ? `<img src="/${esc(String(g.cover).replace(/^\/+/, ''))}" alt="" loading="${i < 2 ? 'eager' : 'lazy'}" decoding="async" width="640" height="400">`
      : generatedCover(g);
    const meta = [
      g.players ? `<li>${ICON.users}<span>${esc(playersText(g.players))}</span></li>` : '',
      g.duration ? `<li>${ICON.clock}<span>${esc(g.duration)}</span></li>` : '',
    ].join('');
    const tags = (g.tags || []).map((t) => `<li class="tag">${tagIcon(t)}${esc(t)}</li>`).join('');
    return `<${tag} class="card${down ? ' is-down' : ''}" data-game="${esc(g.id)}" data-testid="game-card" style="--accent:${safeColor(g.accent)};--i:${i}" ${attrs}>
      <div class="cover">${cover}<span class="status ${s.cls}" data-testid="game-status">${esc(s.text)}</span></div>
      <div class="body">
        <div class="title-row"><h3>${esc(g.name)}</h3>${g.subtitle ? `<span class="sub">${esc(g.subtitle)}</span>` : ''}</div>
        ${g.summary ? `<p class="summary">${esc(g.summary)}</p>` : ''}
        ${meta ? `<ul class="meta">${meta}</ul>` : ''}
        ${tags ? `<ul class="tags" aria-label="特点">${tags}</ul>` : ''}
      </div>
      <div class="cta">
        <span class="go">${down ? `${ICON.wrench}维护中，稍后再来` : `开始游戏${ICON.arrow}`}</span>
        <span class="rooms">${down ? '' : esc(s.rooms)}</span>
      </div>
    </${tag}>`;
  }

  function soonHtml(i) {
    return `<div class="card soon" style="--i:${i}" aria-hidden="false">
      <span class="soon-mark">${ICON.plus}</span>
      <strong>更多游戏筹备中</strong>
      <p>新游戏会陆续上线，敬请期待</p>
    </div>`;
  }

  function render(data) {
    games = Array.isArray(data.games) ? data.games : [];
    if (data.site?.name) {
      document.querySelectorAll('[data-site-name]').forEach((el) => { el.textContent = data.site.name; });
    }
    if (data.site?.tagline) $('[data-site-tagline]').textContent = data.site.tagline;

    const firstRender = grid.getAttribute('aria-busy') === 'true';
    if (firstRender) {
      grid.innerHTML = games.map(cardHtml).join('') + soonHtml(games.length);
      grid.setAttribute('aria-busy', 'false');
    } else {
      // 刷新时只替换有变化的卡片，避免重复播放入场动画
      for (const [i, g] of games.entries()) {
        const old = grid.querySelector(`[data-game="${CSS.escape(g.id)}"]`);
        const html = cardHtml(g, i);
        if (!old) { grid.insertAdjacentHTML('beforeend', html); continue; }
        const tmp = document.createElement('div');
        tmp.innerHTML = html;
        const next = tmp.firstElementChild;
        next.style.animation = 'none';
        if (old.outerHTML.replace(/style="[^"]*"/, '') !== next.outerHTML.replace(/style="[^"]*"/, '')) old.replaceWith(next);
      }
    }
    $('#games-count').textContent = games.length ? `${games.length} 款` : '';

    const online = games.filter((g) => g.status === 'online');
    const rooms = online.reduce((n, g) => n + (Number.isFinite(g.rooms) ? g.rooms : 0), 0);
    if (!apiOk) {
      livePill.classList.remove('on');
      liveText.textContent = '大厅状态暂不可用';
    } else if (online.length) {
      livePill.classList.add('on');
      liveText.textContent = rooms ? `${rooms} 个房间正在进行` : `${online.length} 款游戏在线 · 来开第一桌`;
    } else {
      livePill.classList.remove('on');
      liveText.textContent = '游戏维护中';
    }
  }

  async function load() {
    try {
      const res = await fetch('/lobby-api/games', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      apiOk = true;
      render(await res.json());
      return;
    } catch { apiOk = false; }
    try {
      // 大厅后端不可用时，用静态快照兜底（状态未知，但仍能进入游戏）
      const res = await fetch('/games.public.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(String(res.status));
      render(await res.json());
    } catch {
      if (grid.getAttribute('aria-busy') === 'true') {
        grid.innerHTML = '<div class="load-error">游戏列表加载失败，请检查网络。<br><button class="btn-ghost" type="button" id="retry">重试</button></div>';
        $('#retry').addEventListener('click', () => { grid.setAttribute('aria-busy', 'true'); load(); });
      }
    }
  }

  /* ------------------------------ 快速加入 ------------------------------ */
  function normalizeCode(raw) {
    let s = String(raw || '').trim();
    const m = /\/room\/([^/?#\s]+)/i.exec(s);
    if (m) { try { s = decodeURIComponent(m[1]); } catch { s = m[1]; } }
    return s.replace(/[\s-]/g, '').toUpperCase();
  }
  function matchingGames(code) {
    return games.filter((g) => {
      if (!g.roomUrl) return false;
      try { return !g.roomPattern || new RegExp(g.roomPattern).test(code); } catch { return false; }
    });
  }
  function setMsg(text, isError = false, html = false) {
    form.classList.toggle('error', isError);
    if (html) msg.innerHTML = text; else msg.textContent = text;
    if (isError && !reduceMotion.matches) {
      form.classList.remove('shake');
      void form.offsetWidth;
      form.classList.add('shake');
    }
  }
  function busy(on) {
    joinBtn.setAttribute('aria-busy', on ? 'true' : 'false');
    $('.label', joinBtn).textContent = on ? '查找中' : '加入';
  }
  function go(url, name) {
    setMsg(`找到了，正在进入${name ? `「${name}」` : ''}…`);
    location.assign(safePath(url));
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = normalizeCode(input.value);
    if (!code) { setMsg('先输入房间号哦', true); input.focus(); return; }
    input.value = code;
    const candidates = matchingGames(code);
    if (games.length && candidates.length === 0) {
      setMsg('房间号格式不对：应为 6 位字母或数字（不含 0、O、1、I）', true);
      return;
    }
    busy(true);
    try {
      const res = await fetch(`/lobby-api/resolve?code=${encodeURIComponent(code)}`, { cache: 'no-store' });
      if (res.status === 429) { setMsg('操作太频繁了，稍等几秒再试', true); return; }
      if (!res.ok) throw new Error(String(res.status));
      const r = await res.json();
      if (r.ok) { go(r.url, r.name); return; }
      if (r.reason === 'not_found') setMsg(`没有找到房间 ${code}，可能已经结束了。核对一下房间号，或者自己开一桌吧。`, true);
      else if (r.reason === 'unavailable') setMsg('这个游戏正在维护，暂时无法加入，请稍后再试', true);
      else setMsg('房间号格式不对', true);
    } catch {
      // 大厅后端不可用：只有一个游戏能匹配这个房间号时直接前往，由游戏自己判断房间是否存在
      const live = candidates.filter((g) => g.status !== 'maintenance');
      if (live.length === 1) go(live[0].roomUrl.replace('{code}', encodeURIComponent(code)), live[0].name);
      else setMsg('暂时无法查询房间，请检查网络后重试', true);
    } finally {
      busy(false);
    }
  });
  input.addEventListener('input', () => { if (form.classList.contains('error')) setMsg(''); });

  // 支持 /?join=ABCDEF 预填
  const pre = new URLSearchParams(location.search).get('join');
  if (pre) input.value = normalizeCode(pre);

  /* ------------------------------ 指针光斑 ------------------------------ */
  grid.addEventListener('pointermove', (e) => {
    if (reduceMotion.matches || e.pointerType !== 'mouse') return;
    const card = e.target.closest('a.card');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  });

  /* ------------------------------ 主题 ------------------------------ */
  const themeBtn = $('#theme-btn');
  const THEMES = [null, 'light', 'dark'];
  const LABEL = { null: '主题：跟随系统', light: '主题：浅色', dark: '主题：深色' };
  function applyTheme(t) {
    if (t) document.documentElement.setAttribute('data-theme', t);
    else document.documentElement.removeAttribute('data-theme');
    themeBtn.title = LABEL[t];
    themeBtn.setAttribute('aria-label', `${LABEL[t]}（点击切换）`);
  }
  applyTheme(store.get('lobby-theme'));
  themeBtn.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    store.set('lobby-theme', next);
    applyTheme(next);
  });

  /* ------------------------------ PWA ------------------------------ */
  let deferredPrompt = null;
  const installBtn = $('#install-btn');
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBtn.hidden = false;
  });
  installBtn.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => null);
    deferredPrompt = null;
    installBtn.hidden = true;
  });
  addEventListener('appinstalled', () => { installBtn.hidden = true; });
  if ('serviceWorker' in navigator) {
    addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {}); });
  }

  /* ------------------------------ 启动 ------------------------------ */
  load();
  // 在线房间数：页面可见时每 20 秒刷新一次
  setInterval(() => { if (document.visibilityState === 'visible') load(); }, 20_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
})();
