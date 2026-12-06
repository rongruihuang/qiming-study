import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { receiveImport } from './import.js';
import { readBilibiliPlayback, readVideoSeries } from './bilibili.js';
import { assistantStatus, receiveAssistant, AssistantError } from './assistant.js';
import { isLocalSettingsRequest, openAssistantSettings } from './assistantSettings.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const build = resolve(root, 'dist');
const port = Number(process.env.PORT || 5173);
const host = '127.0.0.1';
const dev = process.argv.includes('--dev');
const assistantSettings = await openAssistantSettings();
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

function json(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function serveBuild(pathname, response) {
  const file = resolve(build, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(build + sep)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const contents = await readFile(file);
    const fingerprinted = /^\/assets\/[^/]+-[\w-]{8}\.[\w]+$/.test(pathname);
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(file)] || 'application/octet-stream',
      'Cache-Control': fingerprinted ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    response.end(contents);
  } catch {
    response.writeHead(404).end('Page not found');
  }
}

let vite;
const server = createServer(async (request, response) => {
  try {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    const localPort = server.address().port;
    const authority = request.headers.host;
    if (authority !== `${host}:${localPort}` && authority !== `localhost:${localPort}`) {
      json(response, 403, { error: '启明只接受本机地址的请求。' });
      return;
    }
    const url = new URL(request.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/api/') && (!isLocalSettingsRequest(request)
      || (request.headers.origin && request.headers.origin !== `http://${authority}`))) {
      json(response, 403, { error: '请从当前工作台发起请求。' });
      return;
    }
    if (pathname === '/api/status' && request.method === 'GET') {
      json(response, 200, { assistant: assistantStatus(process.env, assistantSettings.current()).status });
      return;
    }
    if (pathname === '/api/assistant/status' && request.method === 'GET') {
      json(response, 200, assistantStatus(process.env, assistantSettings.current()));
      return;
    }
    const settingsRoute = /^\/api\/assistant\/(settings|models|test)$/.exec(pathname)?.[1];
    const isAssistant = pathname === '/api/assistant' && request.method === 'POST';
    if (isAssistant || (settingsRoute && (request.method === 'POST' || (settingsRoute === 'settings' && request.method === 'GET')))) {
      const controller = new AbortController();
      const cancel = () => { if (!response.writableEnded) controller.abort(); };
      response.once('close', cancel);
      try {
        const result = isAssistant
          ? await receiveAssistant(request, { signal: controller.signal, saved: assistantSettings.current() })
          : await assistantSettings.request(request, settingsRoute, controller.signal);
        if (!response.destroyed) json(response, 200, result);
      } catch (error) {
        if (!response.destroyed) json(response, error instanceof AssistantError ? error.status : 500,
          { error: error instanceof AssistantError ? error.message : '学习助教暂时无法处理该请求。' });
      } finally { response.off('close', cancel); }
      return;
    }
    if (pathname === '/api/import' && request.method === 'POST') {
      const controller = new AbortController();
      const cancel = () => { if (!response.writableEnded) controller.abort(); };
      response.once('close', cancel);
      try {
        const result = await receiveImport(request, url.searchParams, controller.signal);
        if (!response.destroyed) json(response, 200, result);
      } catch (error) {
        if (!response.destroyed) json(response, 422, { error: error.message || '导入失败。' });
      } finally { response.off('close', cancel); }
      return;
    }
    if (request.method === 'GET' && (pathname === '/api/video-series' || pathname === '/api/bilibili-link')) {
      const resolveLink = pathname === '/api/video-series' ? readVideoSeries : readBilibiliPlayback;
      try {
        json(response, 200, await resolveLink(url.searchParams.get('url')));
      } catch (error) {
        json(response, 422, { error: error.message });
      }
      return;
    }
    if (pathname.startsWith('/api/')) {
      json(response, 404, { error: '请求的接口不存在。' });
      return;
    }
    if (vite) {
      vite.middlewares(request, response, () => response.writeHead(404).end());
    } else {
      await serveBuild(pathname, response);
    }
  } catch {
    if (!response.headersSent && !response.destroyed) json(response, 500, { error: '网站暂时无法处理该请求。' });
    else response.end();
  }
});

if (dev) {
  const { createServer: createViteServer } = await import('vite');
  vite = await createViteServer({
    root, envDir: false,
    server: {
      middlewareMode: true, hmr: { server },
      fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,token,sqlite,db}', '**/.git/**', '**/.qiming/**',
        ...(process.env.QIMING_AI_SETTINGS_FILE ? [resolve(process.env.QIMING_AI_SETTINGS_FILE)] : [])] },
    },
    appType: 'spa',
  });
}

server.listen(port, host, () => {
  console.log(`启明学习工作台  http://127.0.0.1:${server.address().port}/`);
});
