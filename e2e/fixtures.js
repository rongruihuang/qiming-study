import { spawn } from 'node:child_process';
import { cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base } from '@playwright/test';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));

async function serverOrigin(server) {
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('测试服务启动超时。')), 10_000);
      server.once('error', reject);
      server.once('exit', code => reject(new Error(`测试服务在启动时退出：${code}`)));
      let output = '';
      server.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) resolve(match[0]);
      });
    });
  } finally {
    clearTimeout(timer);
  }
}

export const test = base.extend({
  origin: [async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'qiming-e2e-'));
    let server;
    let closed;
    try {
      await Promise.all([
        ...['index.html', 'package.json', 'src', 'server'].map(name => cp(join(root, name), join(directory, name), { recursive: true })),
        symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'junction'),
      ]);
      await build({ root: directory, envDir: false, logLevel: 'error' });
      server = spawn(process.execPath, ['server/index.js'], {
        cwd: directory,
        env: {
          ...process.env,
          PORT: '0',
          QIMING_AI_BASE_URL: '',
          QIMING_AI_MODEL: '',
          QIMING_AI_API_KEY: '',
          QIMING_AI_SETTINGS_FILE: join(directory, 'model-settings.json'),
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      closed = new Promise(resolve => server.once('close', resolve));
      await use(await serverOrigin(server));
    } finally {
      server?.kill();
      await closed;
      await rm(directory, { recursive: true, force: true });
    }
  }, { scope: 'worker' }],
});

export { expect } from '@playwright/test';
