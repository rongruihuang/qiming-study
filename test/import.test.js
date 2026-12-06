import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { materialItems } from '../src/transfer.js';

const run = promisify(execFile);
const runImports = process.env.QIMING_TEST_IMPORTS === '1';

test('real uploads extract digital and scanned PDF text, Chinese image text, and legacy/modern Anki cards', { skip: !runImports, timeout: 95000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'qiming-import-test-'));
  let server;
  try {
    const python = process.env.QIMING_PYTHON || 'python3';
    await run(python, ['test/import_fixtures.py', directory], {
      env: { ...process.env, PYTHONPATH: [resolve('.qiming/python'), process.env.PYTHONPATH].filter(Boolean).join(delimiter) },
    });
    server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: '0', QIMING_AI_BASE_URL: '', QIMING_AI_MODEL: '',
      QIMING_AI_SETTINGS_FILE: join(directory, 'assistant-settings.json') }, stdio: ['ignore', 'pipe', 'inherit'] });
    const origin = await new Promise((resolve, reject) => {
      server.once('exit', code => reject(new Error(`测试服务器退出 ${code}`)));
      server.once('error', reject);
      server.stdout.on('data', chunk => {
        const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) resolve(match[0]);
      });
    });
    const upload = async (name, query) => {
      const response = await fetch(origin + '/api/import?' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await readFile(join(directory, name)),
      });
      return { status: response.status, payload: await response.json() };
    };
    const status = await fetch(origin + '/api/status');
    assert.equal((await status.json()).assistant, 'unconfigured');
    const oldAI = await fetch(origin + '/api/exercises', { method: 'POST' });
    assert.equal(oldAI.status, 404);

    const [digital, scan, image] = await Promise.all([
      upload('digital.pdf', 'format=pdf&language=eng'),
      upload('scanned.pdf', 'format=pdf&language=chi_sim%2Beng'),
      upload('study.png', 'format=png&language=chi_sim%2Beng'),
    ]);
    assert.equal(digital.status, 200, JSON.stringify(digital.payload));
    assert.match(digital.payload.text, /Velocity/);
    assert.equal(digital.payload.scannedPages, 0);
    assert.equal(scan.status, 200, JSON.stringify(scan.payload));
    assert.equal(scan.payload.scannedPages, 1);
    assert.match(scan.payload.text, /Photosynthesis/i);
    assert.equal(image.status, 200, JSON.stringify(image.payload));
    assert.match(image.payload.text, /学习目标|学习目[标朽]/);
    assert.match(image.payload.text, /Photosynthesis/i);
    assert.ok(materialItems(image.payload.text, 'cards', 'OCR').length >= 2);

    for (const name of ['modern.apkg', 'legacy.apkg']) {
      const anki = await upload(name, 'format=apkg');
      assert.equal(anki.status, 200, JSON.stringify(anki.payload).slice(0, 600));
      const [card] = anki.payload.items;
      assert.match(card.front, /allocate/);
      assert.match(card.back, /分配/);
      assert.equal(card.subject, 'English / Vocabulary');
      assert.match(card.media[0].src, /^data:image\/png;base64,/);
      assert.ok(card.tags.includes('english'));
    }
    assert.equal((await upload('digital.pdf', 'format=pdf&first=2')).status, 422);
  } finally {
    server?.kill();
    await rm(directory, { recursive: true, force: true });
  }
});
