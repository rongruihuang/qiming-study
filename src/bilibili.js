export function parseBilibiliVideo(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;

  const rawPage = url.searchParams.get('p');
  const page = rawPage === null ? null : Number(rawPage);
  if (rawPage !== null && (!/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1)) return null;

  if (url.hostname === 'b23.tv') {
    const shortCode = url.pathname.match(/^\/([A-Za-z0-9]{1,32})\/?$/)?.[1];
    return shortCode ? { shortCode, page } : null;
  }
  if (!['www.bilibili.com', 'm.bilibili.com', 'bilibili.com'].includes(url.hostname)) return null;
  const id = url.pathname.match(/^\/(?:video\/)?(BV[A-Za-z0-9]{10}|av[0-9]+)\/?$/)?.[1];
  return id ? { id, page: page ?? 1 } : null;
}

export function bilibiliPlayerUrl(reference) {
  if (!reference?.id) return '';
  const url = new URL('https://player.bilibili.com/player.html');
  const usesBvid = reference.id.startsWith('BV');
  url.searchParams.set(usesBvid ? 'bvid' : 'aid', usesBvid ? reference.id : reference.id.slice(2));
  url.searchParams.set('p', reference.page);
  url.searchParams.set('autoplay', '0');
  return url.href;
}
