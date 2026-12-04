import { io, type Socket } from 'socket.io-client';
import type { AckResponse } from '@pt/shared';
import { withBase } from './base';

/** 同源连接：Socket.IO 路径带部署前缀（/swim/socket.io），Caddy 去掉前缀后转发 */
export const socket: Socket = io({
  path: withBase('socket.io'),
  transports: ['websocket', 'polling'],
  autoConnect: true,
  reconnection: true,
  reconnectionDelay: 500,
  reconnectionDelayMax: 4000,
});

// 服务端定期测往返延迟（抢铃时用来补偿网速差），收到就立刻回执
socket.on('net:ping', (ack?: () => void) => ack?.());

/** 带回执、超时的 emit */
export function request<T = unknown>(event: string, payload?: unknown, timeoutMs = 8000): Promise<AckResponse<T>> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ ok: false, error: { code: 'INTERNAL_ERROR', message: '网络不太好，请重试' } }), timeoutMs);
    const done = (res: AckResponse<T>) => {
      window.clearTimeout(timer);
      resolve(res);
    };
    if (payload === undefined) socket.emit(event, done);
    else socket.emit(event, payload, done);
  });
}
