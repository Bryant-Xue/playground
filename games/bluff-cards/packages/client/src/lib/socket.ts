/**
 * 与后端建立 Socket.IO 连接的唯一入口。
 *
 * 要点：
 *  - 使用相对路径连接，因此开发环境（Vite 代理）与生产环境（同源部署）
 *    走的是同一套代码，不需要按环境切换 URL。
 *  - 自动重连由 Socket.IO 负责；房间里「谁是谁」由 sessionToken 决定，
 *    重连后前端会调用 resume 恢复席位。
 */

import { io, type Socket } from 'socket.io-client';
import { withBase } from './base';
import type {
  AckResponse,
  ClientToServerEvents,
  ServerToClientEvents,
} from '@bluff-cards/shared';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: AppSocket | null = null;

/** 允许通过 VITE_SERVER_URL 指定独立后端（前后端分域部署时使用） */
const SERVER_URL: string | undefined = import.meta.env.VITE_SERVER_URL || undefined;

export function getSocket(): AppSocket {
  if (!socket) {
    socket = io(SERVER_URL ?? '/', {
      // 子路径部署：/bluff/socket.io（反向代理去掉前缀后转给服务端的 /socket.io）
      path: SERVER_URL ? '/socket.io' : withBase('socket.io'),
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 600,
      reconnectionDelayMax: 6000,
      reconnectionAttempts: Number.POSITIVE_INFINITY,
      timeout: 12_000,
      autoConnect: true,
    });
  }
  return socket;
}

/** 统一的「带 ack 的请求」封装：超时保护 + 错误不吞掉 */
export function request<T>(
  event: string,
  payload?: unknown,
  timeoutMs = 12_000,
): Promise<AckResponse<T>> {
  const active = getSocket();
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: '请求超时，请检查网络后重试' },
      });
    }, timeoutMs);

    const done = (response: AckResponse<T>) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(response);
    };

    const emitter = active as unknown as {
      emit: (eventName: string, ...args: unknown[]) => void;
    };
    if (payload === undefined) {
      emitter.emit(event, done);
    } else {
      emitter.emit(event, payload, done);
    }
  });
}

export function disconnectSocket(): void {
  socket?.disconnect();
  socket = null;
}
