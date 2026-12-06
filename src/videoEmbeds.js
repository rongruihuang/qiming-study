const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const YOUTUBE_PRIVATE_HOSTS = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com', 'player.vimeo.com']);
const VIMEO_COLLECTION_PREFIX = /^\/(?:channels\/[\w-]+|groups\/[\w-]+\/videos|(?:album|showcase)\/\d+\/video)\//;

function youtubeStart(value) {
  const [, hours = 0, minutes = 0, remainder = 0] = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i) || [];
  const seconds = /^\d+$/.test(value) ? Number(value) : hours * 3600 + minutes * 60 + Number(remainder);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
}

function youtubeEmbed(url) {
  const path = url.pathname.replace(/\/$/, '');
  const shortLink = url.hostname === 'youtu.be';
  const privacyEnhanced = YOUTUBE_PRIVATE_HOSTS.has(url.hostname);
  const embed = new URL(privacyEnhanced ? 'https://www.youtube-nocookie.com/embed' : 'https://www.youtube.com/embed');
  const listType = url.searchParams.get('listType');
  const playlistPath = !shortLink && (path === '/embed/videoseries'
    || (path === '/embed' && listType === 'playlist')
    || (!privacyEnhanced && path === '/playlist'));
  const list = url.searchParams.get('list') || '';
  const hasPlaylist = (!listType || listType === 'playlist') && /^[A-Za-z0-9_-]{2,128}$/.test(list);
  let videoId;
  if (shortLink) {
    videoId = path.slice(1);
  } else if (path === '/watch' && !privacyEnhanced) {
    videoId = url.searchParams.get('v');
  } else if (!playlistPath) {
    const videoPath = privacyEnhanced ? /^\/embed\/([^/]+)$/ : /^\/(?:embed|shorts|live)\/([^/]+)$/;
    videoId = path.match(videoPath)?.[1];
  }

  if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    embed.pathname += '/' + videoId;
  } else if (!playlistPath || !hasPlaylist) {
    return null;
  }

  if (hasPlaylist) {
    embed.searchParams.set('listType', 'playlist');
    embed.searchParams.set('list', list);
  }
  embed.searchParams.set('playsinline', '1');
  const start = youtubeStart(url.searchParams.get('t') || url.searchParams.get('start') || '');
  if (start) embed.searchParams.set('start', String(start));
  return { platform: 'YouTube', embedUrl: embed.href };
}

function vimeoEmbed(url) {
  const match = url.hostname === 'player.vimeo.com'
    ? url.pathname.match(/^\/video\/(\d{1,18})\/?$/)
    : url.pathname.replace(VIMEO_COLLECTION_PREFIX, '/').match(/^\/(\d{1,18})(?:\/([a-f0-9]{10}))?\/?$/i);
  if (!match) return null;
  const hash = match[2] || url.searchParams.get('h');
  if (hash !== null && !/^[a-f0-9]{10}$/i.test(hash)) return null;

  const embed = new URL(`https://player.vimeo.com/video/${match[1]}`);
  if (hash) embed.searchParams.set('h', hash);
  const timecode = url.hash.match(/^#t=((?:\d+h)?(?:\d+m)?(?:\d+s)?)$/)?.[1];
  if (timecode) embed.hash = `t=${timecode}`;
  return { platform: 'Vimeo', embedUrl: embed.href };
}

export function videoEmbed(url) {
  if (url.username || url.password || url.port) return null;
  const { hostname } = url;
  if (YOUTUBE_HOSTS.has(hostname) || YOUTUBE_PRIVATE_HOSTS.has(hostname) || hostname === 'youtu.be') {
    return youtubeEmbed(url);
  }
  if (VIMEO_HOSTS.has(hostname)) return vimeoEmbed(url);
  return null;
}
