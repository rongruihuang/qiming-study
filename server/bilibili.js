import { parseBilibiliVideo } from '../src/bilibili.js';

class VideoSeriesError extends Error {}
const playbackHeaders = { Accept: 'application/json', Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' };

async function resolveVideo(reference, signal) {
  const requestedPage = reference.shortCode ? reference.page : null;
  for (let attempt = 0; reference?.shortCode && attempt < 3; attempt++) {
    const url = `https://b23.tv/${reference.shortCode}`;
    const response = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
    await response.body?.cancel();
    const location = response.headers.get('location');
    reference = response.status >= 300 && response.status < 400 && location
      ? parseBilibiliVideo(new URL(location, url).href)
      : null;
  }
  if (!reference?.id) throw new VideoSeriesError('无法识别这个 B 站分享链接，请复制视频播放页的网址。');
  return { ...reference, page: requestedPage ?? reference.page };
}

async function fetchVideoDetailsApi(reference, signal) {
  const url = new URL('https://api.bilibili.com/x/web-interface/view');
  if (reference.id.startsWith('BV')) url.searchParams.set('bvid', reference.id);
  else url.searchParams.set('aid', reference.id.slice(2));

  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const { code, data } = await response.json();
  if ([-403, -412, -352, -509].includes(code)) return null;
  if (code !== 0) throw new VideoSeriesError('未找到可导入的选集，请检查视频是否公开可访问。');
  return data;
}

async function fetchVideoDetailsPage(reference, signal) {
  const url = new URL(`/video/${reference.id}/`, 'https://www.bilibili.com');
  let response = await fetch(url, { redirect: 'manual', signal });
  const location = response.headers.get('location');
  if (!reference.id.startsWith('BV') && response.status >= 300 && response.status < 400 && location) {
    const next = parseBilibiliVideo(new URL(location, url).href);
    await response.body?.cancel();
    if (!next?.id?.startsWith('BV')) return null;
    response = await fetch(new URL(`/video/${next.id}/`, url), { redirect: 'error', signal });
  }
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  // Read the public player metadata as JSON. The page's scripts are never executed.
  const html = await response.text();
  const state = html.match(/\bwindow\.__INITIAL_STATE__\s*=\s*([\s\S]*?)<\/script>/i)?.[1].trim();
  if (!state) return null;
  const suffix = state.lastIndexOf(';(function');
  return JSON.parse(suffix < 0 ? state.replace(/;$/, '') : state.slice(0, suffix)).videoData;
}

async function fetchVideoDetails(reference, signal) {
  const apiSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  let data = await fetchVideoDetailsApi(reference, apiSignal).catch(error => {
    if (error instanceof VideoSeriesError) throw error;
    return null;
  });
  if (!data) data = await fetchVideoDetailsPage(reference, signal).catch(() => null);
  if (!data) throw new VideoSeriesError('暂时无法读取 B 站选集，请稍后重试。');
  const sameVideo = reference.id.startsWith('BV') ? data.bvid === reference.id : data.aid === Number(reference.id.slice(2));
  if (!sameVideo || !Array.isArray(data.pages) || !data.pages.length || !/^BV[A-Za-z0-9]{10}$/.test(data.bvid)) {
    throw new VideoSeriesError('未找到可导入的选集，请检查视频是否公开可访问。');
  }
  return data;
}

async function fetchVideoSeries(value) {
  const input = parseBilibiliVideo(value);
  if (!input) throw new VideoSeriesError('请输入有效的 B 站视频链接。');
  const signal = AbortSignal.timeout(12000);
  const reference = await resolveVideo(input, signal);
  const data = await fetchVideoDetails(reference, signal);

  const title = String(data.title || '').trim().slice(0, 100) || 'B 站视频选集';
  if (data.pages.some(part => !Number.isSafeInteger(part?.page))) {
    throw new VideoSeriesError('B 站返回的选集不完整，请稍后重试。');
  }
  const episodes = data.pages.map(part => ({
    page: part.page,
    title: String(part.part || '').trim().slice(0, 100) || `${title.slice(0, 85)} · 第 ${part.page} 集`,
    minutes: Number.isFinite(part.duration) && part.duration > 0 ? Math.ceil(part.duration / 60) : null,
    video: `https://www.bilibili.com/video/${data.bvid}/?p=${part.page}`,
  })).sort((first, second) => first.page - second.page);
  if (episodes.some((episode, index) => episode.page !== index + 1) || (data.videos && data.videos !== episodes.length)) {
    throw new VideoSeriesError('B 站返回的选集不完整，请稍后重试。');
  }
  if (reference.page > episodes.length) throw new VideoSeriesError('该链接指定的分集不存在，请检查视频地址。');

  return { title, bvid: data.bvid, aid: data.aid, selectedPage: reference.page, episodes };
}

export async function readVideoSeries(value) {
  try {
    return await fetchVideoSeries(value);
  } catch (error) {
    if (error instanceof VideoSeriesError) throw error;
    throw new Error('暂时无法连接 B 站，请稍后重试。');
  }
}

async function fetchPublicMp4(reference, signal) {
  const details = await fetchVideoDetails(reference, signal);
  const episode = details.pages.find(part => part.page === reference.page);
  if (!Number.isSafeInteger(episode?.cid) || episode.cid <= 0) return '';

  const url = new URL('https://api.bilibili.com/x/player/playurl');
  url.search = new URLSearchParams({ bvid: details.bvid, cid: episode.cid, qn: 80, platform: 'html5', high_quality: 1 });
  const response = await fetch(url, { redirect: 'error', signal, headers: playbackHeaders });
  if (!response.ok) {
    await response.body?.cancel();
    return '';
  }
  const { code, data } = await response.json();
  if (code !== 0 || !['mp4', 'mp4720', 'mp41080'].includes(data?.format) || ![64, 80].includes(data.quality)
    || !Array.isArray(data.durl) || data.durl.length !== 1) return '';
  const { url: primary, backup_url: mirrors } = data.durl[0];
  for (const value of [primary, ...(Array.isArray(mirrors) ? mirrors : [])]) {
    const media = typeof value === 'string' && URL.parse(value);
    if (media?.protocol !== 'https:' || media.port || media.username || media.password) continue;
    const biliCdn = /(^|\.)bilivideo\.(com|cn)$/.test(media.hostname) || media.hostname === 'upos-hz-mirrorakam.akamaized.net';
    if (biliCdn) return media.href;
  }
  return '';
}

export async function readBilibiliPlayback(value) {
  const input = parseBilibiliVideo(value);
  if (!input) throw new VideoSeriesError('请输入有效的 B 站视频链接。');
  try {
    const signal = AbortSignal.timeout(8000);
    const reference = await resolveVideo(input, signal);
    const { id, page } = reference;
    const source = await fetchPublicMp4(reference, signal).catch(() => '');
    return { video: `https://www.bilibili.com/video/${id}/?p=${page}`, source };
  } catch (error) {
    if (error instanceof VideoSeriesError) throw error;
    throw new Error('暂时无法连接 B 站，请稍后重试。');
  }
}
