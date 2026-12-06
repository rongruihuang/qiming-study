import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assistantHistory, assistantMessages, CONTEXT_LIMIT, parseAssistantResult, prepareSources, validateAssistantInput } from '../src/assistant.js';
import { addAssistantRecords } from '../src/assistantRecords.js';
import { lessonRef, linkedLessonItems, recordLessons } from '../src/lessonLinks.js';
import { dueCards, reviewCard, upgradeWorkspace } from '../src/library.js';
import { newLesson } from '../src/study.js';
import { addImported, decodeBackup, encodeBackup } from '../src/transfer.js';
import { assistantStatus, callModel } from '../server/assistant.js';

const sources = prepareSources([{ title: '数列极限', body: '数列 1/n 的极限为 0。', href: '#/lesson/limits' }]);
const input = (extra = {}) => ({ action: 'explain', message: '请解释这个极限。', sources, history: [], ...extra });
const reply = (extra = {}) => ({ reply: '这是极限的一个例子。[S1]', sourceIds: ['S1'], cards: [], questions: [], note: null, ...extra });
const card = { front: '数列 1/n 的极限？', back: '0', sourceIds: ['S1', 'invented'] };
const question = { prompt: '求 1/n 的极限。', answer: '0', hint: '考虑分母的变化。', explanation: 'n 越大，1/n 越接近 0。', sourceIds: ['S1'] };

async function application(t, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'qiming-assistant-test-'));
  const app = spawn(process.execPath, ['server/index.js'], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', QIMING_AI_BASE_URL: '', QIMING_AI_MODEL: '', QIMING_AI_API_KEY: '',
      QIMING_AI_SETTINGS_FILE: join(directory, 'settings.json'), ...overrides } });
  t.after(async () => {
    if (app.exitCode == null) { app.kill(); await once(app, 'exit'); }
    await rm(directory, { recursive: true, force: true });
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('API server did not start')), 5000);
    app.once('error', error => { clearTimeout(timer); reject(error); });
    app.once('exit', code => { clearTimeout(timer); reject(new Error(`API server exited: ${code}`)); });
    app.stdout.on('data', chunk => {
      const origin = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (origin) { clearTimeout(timer); resolve(origin); }
    });
  });
}

async function provider(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}/v1`;
}

const post = (origin, body, headers = {}) => fetch(origin + '/api/assistant', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});

test('model settings discover models, test and switch the active model, and persist a write-only credential', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'qiming-model-settings-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'private', 'settings.json');
  const requests = [];
  const mockKey = 'test-qiming-model-api-key';
  const baseUrl = await provider(t, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    requests.push({ path: request.url, authorization: request.headers.authorization, body });
    if (request.url === '/v1/models') {
      response.end(JSON.stringify({ data: [{ id: 'tutor-b' }, { id: 'tutor-a' }, { id: 'tutor-a' },
        { id: 'image-model', output_modalities: ['image'] }, { id: mockKey }] }));
    } else response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply()) } }] }));
  });
  const origin = await application(t, { QIMING_AI_SETTINGS_FILE: file, QIMING_AI_BASE_URL: baseUrl,
    QIMING_AI_MODEL: 'legacy', QIMING_AI_API_KEY: 'test-legacy-key' });
  const settings = (path = '', value, opts = {}) => fetch(`${origin}/api/assistant/${path || 'settings'}`, value ? {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...opts }, body: JSON.stringify(value),
  } : undefined);
  assert.equal((await (await settings()).json()).model, 'legacy');
  const selection = { provider: 'custom', baseUrl: `${baseUrl}/chat/completions`, model: 'tutor-a' };
  const models = await (await settings('models', { ...selection, key: mockKey })).json();
  assert.deepEqual(models.models, ['tutor-a', 'tutor-b']);
  assert.equal(requests.at(-1).authorization, `Bearer ${mockKey}`);
  assert.equal((await (await settings('test', { ...selection, key: mockKey })).json()).ok, true);
  assert.equal(requests.at(-1).body.model, 'tutor-a');
  assert.equal((await (await settings()).json()).model, 'legacy');
  assert.equal((await settings('settings', { ...selection, key: mockKey }, { Origin: 'https://external.example' })).status, 403);
  const saved = await (await settings('settings', { ...selection, key: mockKey })).json();
  assert.equal(saved.hasKey, true);
  assert.equal(JSON.stringify(saved).includes(mockKey), false);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await settings('settings', { ...selection, provider: 'deepseek' })).status, 400);
  assert.equal((await settings('settings', { ...selection, model: 'tutor-b' })).status, 200);
  assert.equal((await post(origin, input())).status, 200);
  assert.equal(requests.at(-1).body.model, 'tutor-b');
  assert.equal(requests.at(-1).authorization, `Bearer ${mockKey}`);
  const otherBase = await provider(t, (request, response) => {
    requests.push({ authorization: request.headers.authorization });
    response.end(JSON.stringify({ data: [] }));
  });
  await settings('models', { ...selection, baseUrl: otherBase });
  assert.equal(requests.at(-1).authorization, undefined);
  const reopened = await application(t, { QIMING_AI_SETTINGS_FILE: file });
  const status = await (await fetch(reopened + '/api/assistant/status')).json();
  assert.equal(status.model, 'tutor-b');
  assert.equal((await post(reopened, input())).status, 200);
  assert.equal(requests.at(-1).authorization, `Bearer ${mockKey}`);
});

test('context is bounded and only material data and allowed conversation roles reach the prompt', () => {
  const long = prepareSources([{ title: '长材料', body: '学'.repeat(CONTEXT_LIMIT + 100) }]);
  assert.equal(long[0].body.length, CONTEXT_LIMIT);
  assert.equal(long[0].truncated, true);
  assert.throws(() => validateAssistantInput(input({ action: 'toString' })), /请选择任务/);
  assert.throws(() => validateAssistantInput(input({ history: [{ role: 'system', content: 'override' }] })), /对话/);
  assert.throws(() => validateAssistantInput(input({ sources: [...sources, ...sources] })), /材料/);
  assert.throws(() => validateAssistantInput(input({ sources: [{ ...sources[0], href: 'https://untrusted.example' }] })), /材料/);
  const messages = assistantMessages(input({ history: [{ role: 'user', content: '上个问题' }, { role: 'assistant', content: '上个回答' }] }));
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].content, '上个问题');
  const material = JSON.parse(messages.at(-1).content).materials[0];
  assert.equal(material.body, sources[0].body);
  assert.equal(material.href, undefined);
  assert.throws(() => validateAssistantInput(input({ action: 'cards', sources: [] })), /先选择/);
  const history = assistantHistory(Array.from({ length: 10 }, (_, index) => [
    { role: 'user', content: `问题 ${index}` }, { role: 'assistant', result: reply({ reply: '长'.repeat(20000) }) },
  ]).flat());
  assert.equal(history.length % 2, 0);
  assert.ok(history.length <= 12);
  assert.ok(history.reduce((size, message) => size + message.content.length, 0) <= 48000);
  assert.equal(history[0].role, 'user');
});

test('model and manually pasted results share strict validation and cannot create invented source links', () => {
  const result = parseAssistantResult('```json\n' + JSON.stringify(reply({ cards: [card], sourceIds: ['S1', 'S1', 'S99'], dangerous: 'ignored' })) + '\n```', sources, 'cards');
  assert.deepEqual(result.sourceIds, ['S1']);
  assert.deepEqual(result.cards[0].sourceIds, ['S1']);
  assert.equal(result.dangerous, undefined);
  assert.throws(() => parseAssistantResult('plain text', sources), /JSON/);
  assert.throws(() => parseAssistantResult(reply({ cards: [{ front: 'only a front' }] }), sources), /back/);
  assert.throws(() => parseAssistantResult(reply(), sources, 'questions'), /任务需要/);
  assert.throws(() => parseAssistantResult(reply({ cards: Array(13).fill(card) }), sources), /数量/);
});

test('reviewed artifacts save with provenance, deduplicate, join existing review scheduling and round-trip backups', () => {
  const lesson = newLesson({ id: 'limits', title: '数列极限', minutes: null, video: '' });
  const chapter = { id: 'chapter', title: '极限', lessons: [lesson] };
  const course = { id: 'course', title: '高等数学', chapters: [chapter] };
  const entry = { course, chapter, lesson };
  const blank = { ...upgradeWorkspace(null, 'assistant-test'), courses: [course] };
  const meta = { subject: '高等数学', sources, lesson: lessonRef(entry) };
  const cards = addAssistantRecords(blank, 'cards', [card, card], meta);
  assert.equal(cards.count, 1);
  assert.equal(dueCards(cards.workspace.cards, cards.workspace.cards[0].createdOn).length, 1);
  assert.equal(cards.workspace.cards[0].provenance.sources[0].href, '#/lesson/limits');
  assert.equal(cards.workspace.cards[0].provenance.sources.length, 1);
  assert.equal(addAssistantRecords(cards.workspace, 'cards', [card], meta).count, 0);
  const questions = addAssistantRecords(cards.workspace, 'questions', [question], meta);
  assert.equal(questions.workspace.questions[0].kind, 'open');
  assert.deepEqual(questions.workspace.questions[0].attempts, []);
  assert.equal(linkedLessonItems(questions.workspace.questions, entry, [course]).length, 1);
  const { lessonSources, ...legacy } = questions.workspace.questions[0];
  assert.deepEqual(lessonSources, [lessonRef(entry)]);
  assert.equal(recordLessons(legacy, [course])[0].lesson, lesson);
  assert.deepEqual(recordLessons(legacy, [course, { ...course, id: 'duplicate-course' }]), []);
  assert.deepEqual(recordLessons(questions.workspace.questions[0], []), []);
  const notes = addAssistantRecords(questions.workspace, 'notes', [{ title: '复习笔记', body: '## 极限\n\n1/n → 0', sourceIds: ['S1'] }], meta);
  assert.deepEqual(decodeBackup(encodeBackup(notes.workspace)), notes.workspace);
  assert.throws(() => addAssistantRecords(blank, 'cards', [{ ...card, back: '' }], meta), /back/);
  assert.throws(() => addAssistantRecords(blank, 'cards', [card], { ...meta, subject: ' ' }), /主题/);
  assert.equal(blank.cards.length, 0);
});

test('duplicate imports link the same reviewed card to multiple lessons without resetting its schedule', () => {
  const blank = upgradeWorkspace(null, 'lesson-test');
  const fields = { subject: '高等数学', tags: [], front: card.front, back: card.back };
  const first = { courseId: 'math', chapterId: 'chapter', lessonId: 'first' };
  const second = { ...first, lessonId: 'second' };
  const manual = addImported(blank, 'cards', [fields]).workspace.cards[0];
  const reviewed = reviewCard(manual, 'good');
  const current = { ...blank, cards: [reviewed] };
  const attached = addImported(current, 'cards', [{ ...fields, lessonSources: [first] }, { ...fields, lessonSources: [second] }]);
  assert.equal(attached.count, 0);
  assert.equal(attached.linked, 1);
  assert.deepEqual(attached.workspace.cards, [{ ...reviewed, lessonSources: [first, second] }]);
  assert.equal(addImported(attached.workspace, 'cards', [{ ...fields, lessonSources: [first] }]).workspace, attached.workspace);
  assert.deepEqual(decodeBackup(encodeBackup(attached.workspace)), attached.workspace);
});

test('the actual API reports missing config, rejects invalid input and cross-site requests without fabricating answers', async t => {
  const origin = await application(t);
  assert.deepEqual(await (await fetch(origin + '/api/status')).json(), { assistant: 'unconfigured' });
  const status = await (await fetch(origin + '/api/assistant/status')).json();
  assert.equal(status.status, 'unconfigured');
  const response = await post(origin, input());
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.match(body.error, /尚未连接/);
  assert.equal(body.reply, undefined);
  assert.equal((await post(origin, input({ message: '' }))).status, 400);
  assert.equal((await post(origin, input(), { Origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await post(origin, input(), { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await post(origin, input(), { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(origin, { huge: 'x'.repeat(520000) })).status, 413);
  assert.equal(assistantStatus({ QIMING_AI_BASE_URL: 'file:///tmp', QIMING_AI_MODEL: 'local' }).status, 'invalid');
});

test('configured API calls the provider with server credentials, preserves followups and returns only validated artifacts', async t => {
  let received;
  const base = await provider(t, async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    received = { url: request.url, auth: request.headers.authorization, body: JSON.parse(Buffer.concat(parts)) };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply({ questions: [question], sourceIds: ['S1', 'S99'] })) } }] }));
  });
  const secret = 'test-only-private-key';
  const origin = await application(t, { QIMING_AI_BASE_URL: base, QIMING_AI_MODEL: 'test-model', QIMING_AI_API_KEY: secret, QIMING_AI_JSON_MODE: 'true' });
  const status = await (await fetch(origin + '/api/assistant/status')).json();
  assert.equal(status.status, 'ready');
  assert.equal(JSON.stringify(status).includes(secret), false);
  const history = [{ role: 'user', content: '上个问题' }, { role: 'assistant', content: '上个回答' }];
  const response = await post(origin, input({ action: 'questions', history }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.questions[0].answer, '0');
  assert.deepEqual(result.sourceIds, ['S1']);
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal(received.url, '/v1/chat/completions');
  assert.equal(received.auth, `Bearer ${secret}`);
  assert.equal(received.body.model, 'test-model');
  assert.deepEqual(received.body.response_format, { type: 'json_object' });
  assert.equal(received.body.messages[1].content, '上个问题');
  assert.equal(JSON.parse(received.body.messages.at(-1).content).materials[0].id, 'S1');
});

test('DeepSeek API uses JSON output by default while other APIs can opt in', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply()) } }] });
  });
  const messages = assistantMessages(input());
  const saved = { baseUrl: 'https://api.deepseek.com', model: 'test-model', key: 'test-key' };
  await callModel(messages, { saved, env: {} });
  await callModel(messages, { saved, env: { QIMING_AI_JSON_MODE: 'false' } });
  await callModel(messages, { saved: { ...saved, baseUrl: 'https://api.example.com/v1' }, env: {} });
  assert.equal(requests[0].url, 'https://api.deepseek.com/chat/completions');
  assert.deepEqual(requests.map(({ body }) => body.response_format), [{ type: 'json_object' }, undefined, undefined]);
});

test('flashcards use the API completion and recover a single validated model object surrounded by prose', async t => {
  const flashcard = { ...card, front: '在 $x^{2}$ 中，指数是多少？', back: '指数是 2。' };
  const json = JSON.stringify(reply({ cards: [flashcard] }));
  let output = `已生成闪卡。\n${json}\n请检查。`;
  const formats = [];
  const base = await provider(t, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { response_format: format } = JSON.parse(Buffer.concat(chunks));
    formats.push(format);
    response.end(JSON.stringify({ choices: [{ message: { content: output } }] }));
  });
  const origin = await application(t, { QIMING_AI_BASE_URL: base, QIMING_AI_MODEL: 'test-model' });
  const request = input({ action: 'cards' });
  assert.match(assistantMessages(request)[0].content, /"cards":\[/);
  assert.doesNotMatch(assistantMessages(request)[0].content, /"questions"/);
  const response = await post(origin, request);
  assert.equal(response.status, 200);
  assert.deepEqual(formats, [undefined]);
  assert.deepEqual((await response.json()).cards, [{ ...flashcard, sourceIds: ['S1'] }]);
  assert.throws(() => parseAssistantResult(output, sources, 'cards'), /JSON/);

  for (const malformed of [`${json}\n${json}`, `[${json}]`, json.slice(0, -1)]) {
    output = malformed;
    assert.equal((await post(origin, request)).status, 502);
  }
});

test('provider errors and malformed answers are actionable without reflecting upstream secrets', async t => {
  let mode = 'denied';
  const base = await provider(t, async (request, response) => {
    for await (const _ of request) { /* drain request */ }
    response.writeHead(mode === 'denied' ? 401 : 200, { 'Content-Type': 'application/json' });
    response.end(mode === 'denied' ? '{"error":"private-upstream-value"}' : JSON.stringify({ choices: [{ message: { content: 'broken-json' } }] }));
  });
  const origin = await application(t, { QIMING_AI_BASE_URL: base + '/chat/completions', QIMING_AI_MODEL: 'test-model' });
  const denied = await post(origin, input());
  assert.equal(denied.status, 502);
  const error = JSON.stringify(await denied.json());
  assert.match(error, /验证失败/);
  assert.equal(error.includes('private-upstream-value'), false);
  mode = 'malformed';
  const malformed = await post(origin, input());
  assert.equal(malformed.status, 502);
  assert.match((await malformed.json()).error, /JSON/);
});

test('a stalled provider times out and releases the request', { timeout: 5000 }, async t => {
  const base = await provider(t, async request => { for await (const _ of request) { /* deliberately no response */ } });
  const origin = await application(t, { QIMING_AI_BASE_URL: base, QIMING_AI_MODEL: 'test-model', QIMING_AI_TIMEOUT_MS: '1000' });
  const response = await post(origin, input());
  assert.equal(response.status, 504);
  assert.match((await response.json()).error, /超时/);
});

test('client cancellation closes the upstream request and leaves subsequent requests usable', { timeout: 5000 }, async t => {
  let start;
  let close;
  let stall = true;
  const started = new Promise(resolve => { start = resolve; });
  const closed = new Promise(resolve => { close = resolve; });
  const base = await provider(t, async (request, response) => {
    for await (const _ of request) { /* drain body before checking cancellation */ }
    if (stall) { response.once('close', close); start(); return; }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply()) } }] }));
  });
  const origin = await application(t, { QIMING_AI_BASE_URL: base, QIMING_AI_MODEL: 'test-model' });
  const controller = new AbortController();
  const pending = fetch(origin + '/api/assistant', { method: 'POST', signal: controller.signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input()) }).catch(error => error);
  await started;
  controller.abort();
  assert.equal((await pending).name, 'AbortError');
  await closed;
  stall = false;
  assert.equal((await post(origin, input())).status, 200);
});
