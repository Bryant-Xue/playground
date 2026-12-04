/**
 * 站点部署前缀（Vite `base`），总是以 `/` 结尾，例如 `/bluff/`。
 *
 * 吹牛扑克部署在大厅站点的子路径下，所有「站内绝对路径」——
 * Socket.IO、/api、/music、邀请链接、地址栏同步——都必须经过这里拼接，
 * 不能再直接写死 `/xxx`。
 */
export const BASE: string = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

/** 把站内路径（可带或不带开头的 /）拼成带前缀的绝对路径 */
export function withBase(p: string): string {
  return BASE + p.replace(/^\/+/, '');
}

/** 去掉前缀后的路径（总以 / 开头），用于路由匹配 */
export function stripBase(pathname: string): string {
  const root = BASE.slice(0, -1);
  if (root && (pathname === root || pathname.startsWith(BASE))) {
    return '/' + pathname.slice(BASE.length);
  }
  return pathname;
}
