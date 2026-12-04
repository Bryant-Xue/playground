/**
 * 本地测试用机器人：加入指定房间、自动准备、轮到时出牌、随机揭牌/不揭、偶尔互动。
 * 用法：node scripts/bots.mjs <房间码> [人数=2] [服务器=http://localhost:3000]
 */
import { io } from 'socket.io-client';

const [code, countArg = '2', url = 'http://localhost:3000'] = process.argv.slice(2);
if (!code) {
  console.error('用法：node scripts/bots.mjs <房间码> [人数] [服务器]');
  process.exit(1);
}
const names = ['机器人乙', '机器人丙', '机器人丁', '机器人戊', '机器人己'];
const gifts = ['rose', 'cappuccino', 'egg', 'tomato', 'beer', 'bomb', 'slipper', 'kiss', 'thumb'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function bot(nickname) {
  const socket = io(url, { transports: ['websocket'] });
  let me = '';
  let acting = false;
  const call = (event, payload) =>
    new Promise((resolve) => (payload === undefined ? socket.emit(event, resolve) : socket.emit(event, payload, resolve)));

  socket.on('connect', async () => {
    const res = await call('room:join', { roomCode: code, nickname });
    if (!res.ok) return console.log(nickname, res.error.message);
    me = res.data.playerId;
    await sleep(500);
    await call('player:ready', { ready: true });
    console.log(nickname, '已准备');
  });
  socket.on('room:closed', ({ reason }) => {
    console.log(nickname, '房间关闭：', reason);
    process.exit(0);
  });
  socket.on('game:state', async (view) => {
    if (acting) return;
    if (view.canPlay) {
      acting = true;
      await sleep(1500 + Math.random() * 1500);
      const hand = view.yourHand;
      const n = Math.min(hand.length, 1 + Math.floor(Math.random() * 3));
      const claim = view.roundClaim ?? hand[0].rank ?? 'A';
      await call('game:play', { cardIds: hand.slice(0, n).map((c) => c.id), claimedRank: claim, requestId: `${Date.now()}${Math.random()}` });
      acting = false;
    } else if (view.canChallenge) {
      acting = true;
      await sleep(1200 + Math.random() * 2500);
      if (Math.random() < 0.3) await call('game:challenge');
      else await call('game:decline');
      acting = false;
    }
    if (Math.random() < 0.06 && view.order.length > 1) {
      const target = view.order.filter((id) => id !== me)[Math.floor(Math.random() * (view.order.length - 1))];
      await call('player:gift', { targetId: target, kind: gifts[Math.floor(Math.random() * gifts.length)] });
    }
    if (Math.random() < 0.04) await call('player:chat', { phrase: Math.floor(Math.random() * 8) });
  });
}

for (let i = 0; i < Number(countArg); i += 1) bot(names[i]);
