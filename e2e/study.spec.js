import { readFile } from 'node:fs/promises';
import { BlobReader, TextReader, TextWriter, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';
import { expect, test } from './fixtures.js';
import { legacyExampleWorkspace } from '../test/fixtures/exampleWorkspace.js';
import { STORAGE_KEY } from '../src/study.js';

const course = '启明验收课';
const lesson = '平均速度';
const cardFront = '120 米用 30 秒走完，平均速度是多少？';
const cardBack = '4 米/秒，计算方法是用路程除以用时。';
const question = '平均速度的分母是什么？';
const reason = '误把路程当成分母';
const firstDay = '2026-12-01';
const secondDay = '2026-12-02';
const note = (await readFile(new URL('../test/fixtures/first-lesson.md', import.meta.url), 'utf8')).trim();

const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) => page.getByRole('link', { name, exact: true });
const resume = page => link(page, '继续上次学习');
const lessonNotes = page => page.getByRole('textbox', { name: '学习材料', exact: true });
const recoverDraft = page => page.getByText(/^恢复未保存草稿（/);
const fixedTime = day => new Date(`${day}T02:00:00Z`);

async function openToday(page) {
  const menu = button(page, '菜单');
  if (await menu.isVisible()) await menu.click();
  await link(page, '今日学习').click();
}

async function visit(page, origin, path, title) {
  await page.goto(`${origin}/#${path}`);
  await expect(heading(page, title)).toBeVisible();
}

async function prepareContext(context, origin) {
  await context.addInitScript(({ origin, key, workspace }) => {
    if (location.origin === origin && localStorage.getItem(key) === null) {
      localStorage.setItem(key, JSON.stringify(workspace));
    }
  }, { origin, key: STORAGE_KEY, workspace: legacyExampleWorkspace(new Date(2026, 11, 1, 12)) });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/bilibili-link') return route.fulfill({ json: {} });
    return route.continue();
  });
}

async function createNote(page, title, body) {
  await button(page, '新建笔记').click();
  await page.getByLabel('主题', { exact: true }).fill(course);
  await page.getByLabel('标题', { exact: true }).fill(title);
  await page.getByLabel('Markdown 内容').fill(body);
  await button(page, '保存笔记').click();
  await expect(page.getByRole('heading', { name: '新建笔记', exact: true })).toBeHidden();
  await expect(page.getByRole('heading', { name: title, exact: true }).last()).toBeVisible();
}

test.beforeEach(async ({ page, origin }) => {
  await prepareContext(page.context(), origin);
  await page.clock.setFixedTime(fixedTime(firstDay));
});

const officeRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const relationshipsXml = entries => `<Relationships xmlns="${packageRelationships}">${entries.map(([id, type, path]) =>
  `<Relationship Id="${id}" Type="${officeRelationships}/${type}" Target="${path}"/>`).join('')}</Relationships>`;
const spreadsheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

async function officeFixture(name, mainPart, parts) {
  const archive = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  await archive.add('_rels/.rels', new TextReader(relationshipsXml([['main', 'officeDocument', mainPart]])));
  for (const [path, xml] of Object.entries(parts)) await archive.add(path, new TextReader(xml));
  return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(await archive.close()) };
}

test('从知识库选择 Word 和 Excel 文件，确认后保存正文和选中的工作表', async ({ page, origin }) => {
  const word = await officeFixture('讲义.docx', 'word/document.xml', {
    'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>速度定义</w:t></w:r></w:p>
      <w:p><w:r><w:t>Word 正文可搜索</w:t></w:r></w:p>
      <w:tbl><w:tr><w:tc><w:p><w:r><w:t>量</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>平均速度</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      </w:body></w:document>`,
  });
  const worksheet = rows => `<worksheet xmlns="${spreadsheetNamespace}"><sheetData>${rows}</sheetData></worksheet>`;
  const workbook = await officeFixture('练习.xlsx', 'xl/workbook.xml', {
    'xl/workbook.xml': `<workbook xmlns="${spreadsheetNamespace}" xmlns:r="${officeRelationships}"><sheets>
      <sheet name="公式" sheetId="1" r:id="details"/><sheet name="备注" sheetId="2" r:id="notes"/>
      <sheet name="空白" sheetId="3" r:id="empty"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationshipsXml([
      ['details', 'worksheet', '/xl/worksheets/detail.xml'], ['notes', 'worksheet', 'worksheets/notes.xml'],
      ['empty', 'worksheet', 'worksheets/empty.xml'], ['strings', 'sharedStrings', 'sharedStrings.xml'],
    ]),
    'xl/sharedStrings.xml': `<sst xmlns="${spreadsheetNamespace}"><si><r><t>学习</t></r><r><t>项目</t></r></si></sst>`,
    'xl/worksheets/detail.xml': worksheet(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>结果</t></is></c></row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>练习一</t></is></c><c r="C2"><f>2+3</f><v>5</v></c></row>`),
    'xl/worksheets/notes.xml': worksheet('<row r="1"><c r="A1" t="inlineStr"><is><t>另一个工作表</t></is></c></row>'),
    'xl/worksheets/empty.xml': worksheet('<row r="1"><c r="A1"/></row>'),
  });

  await visit(page, origin, '/notes', '知识库');
  await link(page, '导入文件').click();
  const file = page.getByLabel('选择知识库文件');
  await expect(button(page, '知识库文件')).toHaveAttribute('aria-pressed', 'true');
  await file.setInputFiles(word);
  await button(page, '生成导入预览').click();
  await expect(page.getByRole('heading', { name: '待导入 1 条笔记' })).toBeVisible();
  await button(page, '确认导入').click();
  await expect(page.getByRole('status').filter({ hasText: '已导入 1 条笔记' })).toBeVisible();

  await file.setInputFiles(workbook);
  await button(page, '生成导入预览').click();
  await expect(page.getByRole('heading', { name: '待导入 2 条笔记' })).toBeVisible();
  await page.getByRole('checkbox', { name: /练习 · 备注/ }).uncheck();
  await button(page, '确认导入').click();
  await expect(page.getByRole('status').filter({ hasText: '已导入 1 条笔记' })).toBeVisible();

  await link(page, '打开知识库').click();
  await page.reload();
  const wordNote = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '讲义', exact: true }) });
  await wordNote.getByText('打开笔记', { exact: true }).click();
  await expect(wordNote.getByRole('heading', { name: '速度定义' })).toBeVisible();
  await expect(wordNote.getByRole('cell', { name: '平均速度' })).toBeVisible();
  const sheetNote = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '练习 · 公式', exact: true }) });
  await sheetNote.getByText('打开笔记', { exact: true }).click();
  await expect(sheetNote.getByRole('columnheader')).toHaveText(['学习项目', '', '结果']);
  await expect(sheetNote.getByRole('cell')).toHaveText(['练习一', '', '5']);
  await expect(page.getByRole('heading', { name: /练习 · (备注|空白)/ })).toHaveCount(0);
});

test('各功能页面主标题旁的使用指南默认收起，可以开关且内容各不相同', async ({ page, origin }) => {
  const pages = [
    ['/', '今天想探索什么', '开始探索'],
    ['/cards', '闪卡', '填写正面和背面'],
    ['/notes', '知识库', '填写主题、标题和正文'],
    ['/questions', '刷题', '单选题'],
    ['/plan', '学习计划', '逾期未完成'],
    ['/courses', '课程目录', '章节中的小节'],
    ['/reviews', '复习计划', '新的安排'],
    ['/import', '导入资料', '选择粘贴文字'],
    ['/assistant', 'AI 学习助教', '粘贴自己的材料'],
    ['/settings', '设置', '默认 OCR 语言'],
  ];
  await page.setViewportSize({ width: 390, height: 800 });
  await visit(page, origin, pages[0][0], pages[0][1]);
  for (const [path, title, hint] of pages) {
    await visit(page, origin, path, title);
    const header = page.locator('header').filter({ has: heading(page, title) });
    const guide = button(header, '使用指南');
    const instructions = header.getByRole('region', { name: `${title}使用指南` });
    await expect(guide).toHaveAttribute('aria-expanded', 'false');
    await expect(instructions).toBeHidden();
    await guide.focus();
    await page.keyboard.press('Enter');
    await expect(guide).toHaveAttribute('aria-expanded', 'true');
    await expect(instructions.getByText(hint, { exact: false })).toBeVisible();
    if (path === '/cards') {
      await button(header, '新建闪卡').click();
      await expect(page.getByRole('heading', { name: '新建闪卡', exact: true })).toBeVisible();
    }
    await guide.click();
    await expect(guide).toHaveAttribute('aria-expanded', 'false');
    await expect(instructions).toBeHidden();
  }
});

test('同一个小节的学习页和复习页使用不同且独立的指南', async ({ page, origin }) => {
  const guide = button(page, '使用指南');
  await visit(page, origin, '/lesson/sample-functions', '函数的概念');
  await guide.click();
  const instructions = page.getByRole('region', { name: '函数的概念使用指南' });
  await expect(instructions.getByText(/点「标记学完」/)).toBeVisible();
  await visit(page, origin, '/review/sample-functions', '函数的概念');
  await expect(guide).toHaveAttribute('aria-expanded', 'false');
  await guide.click();
  await expect(instructions.getByText(/选择「会做」或「需再练」/)).toBeVisible();
});

test('助教和已保存闪卡都能打开来源笔记，笔记同名或改名时仍能定位', async ({ page, origin }) => {
  const title = '平均速度来源';
  const body = '平均速度是总路程除以总时间。';
  const otherBody = '这是同名的另一条笔记。';
  await visit(page, origin, '/notes', '知识库');
  await createNote(page, title, body);
  await createNote(page, title, otherBody);
  const sourceNote = page.getByRole('article').filter({ has: page.getByText(body, { exact: true }) });
  const otherNote = page.getByRole('article').filter({ has: page.getByText(otherBody, { exact: true }) });
  await sourceNote.getByText('打开笔记').click();
  await button(sourceNote, '问问学习助教').click();
  await link(page, '打开原始材料').click();
  await expect(heading(page, '知识库')).toBeVisible();
  await expect(sourceNote).toBeFocused();
  await expect(sourceNote.getByText(body)).toBeVisible();
  await expect(otherNote.getByText(otherBody)).toBeHidden();

  await button(sourceNote, '问问学习助教').click();
  await button(page.getByRole('group', { name: '助教任务' }), '生成闪卡').click();
  await button(page, '准备请求').click();
  await page.getByLabel('粘贴模型返回的 JSON').fill(JSON.stringify({
    reply: '已根据原文制卡。', cards: [{ front: cardFront, back: cardBack, sourceIds: ['S1'] }],
  }));
  await button(page, '预览并继续学习').click();
  await button(page, '加入闪卡（1）').click();
  await expect(page.getByText('已保存 1 条闪卡')).toBeVisible();

  await visit(page, origin, '/notes', '知识库');
  await button(sourceNote, `编辑${title}`).click();
  const renamed = '平均速度 · 已更名 & 补充';
  await page.getByLabel('标题', { exact: true }).fill(renamed);
  await button(page, '保存笔记').click();
  await expect(sourceNote.getByRole('heading', { name: renamed })).toBeVisible();

  await visit(page, origin, '/cards', '闪卡');
  await link(page, `来源：${title}`).click();
  await expect(sourceNote.getByRole('heading', { name: renamed })).toBeVisible();
  await expect(sourceNote).toBeFocused();
  await expect(sourceNote.getByText(body)).toBeVisible();

  await visit(page, origin, `/notes?q=${encodeURIComponent(renamed)}`, '知识库');
  await expect(page.getByRole('searchbox', { name: '搜索知识库' })).toHaveValue(renamed);
  await expect(sourceNote.getByText(body)).toBeVisible();
});

test('点击保存笔记后在同一事件循环刷新，标题和正文仍保留', async ({ page, origin }) => {
  await visit(page, origin, '/notes', '知识库');
  await createNote(page, '原笔记', '原正文');
  await button(page, '编辑原笔记').click();
  await page.getByLabel('标题', { exact: true }).fill('已修改标题');
  await page.getByLabel('Markdown 内容').fill('已修改正文');
  const unloaded = page.waitForEvent('domcontentloaded');
  await page.locator('.library-editor form').evaluate(form => {
    form.requestSubmit();
    location.reload();
  });
  await unloaded;
  const revised = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '已修改标题', exact: true }) });
  await revised.getByText('打开笔记').click();
  await expect(revised.getByText('已修改正文', { exact: true })).toBeVisible();
  await page.reload();
  await expect(revised).toHaveCount(1);
});

test('知识库新笔记的草稿可在刷新后恢复，保存时立即刷新仍只创建一次', async ({ page, origin }) => {
  await visit(page, origin, '/notes', '知识库');
  await button(page, '新建笔记').click();
  await page.getByLabel('主题', { exact: true }).fill(course);
  await page.getByLabel('标题', { exact: true }).fill('刷新前的知识库草稿');
  await page.getByLabel(/标签/).fill('复习，公式');
  await page.getByLabel('Markdown 内容').fill('草稿正文\n\n保留出口格式。');
  await page.reload();
  await recoverDraft(page).click();
  await button(page, '恢复草稿').click();
  await expect(page.getByLabel('标题', { exact: true })).toHaveValue('刷新前的知识库草稿');
  await expect(page.getByLabel('主题', { exact: true })).toHaveValue(course);
  await expect(page.getByLabel(/标签/)).toHaveValue('复习，公式');
  await expect(page.getByLabel('Markdown 内容')).toHaveValue('草稿正文\n\n保留出口格式。');

  const reloaded = page.waitForEvent('domcontentloaded');
  await page.locator('.library-editor form').evaluate(form => {
    form.requestSubmit();
    location.reload();
  });
  await reloaded;
  await expect(page.getByRole('heading', { name: '刷新前的知识库草稿' })).toHaveCount(1);
  await expect(recoverDraft(page)).toHaveCount(0);
});

test('知识库笔记冲突需核对最新版本，原笔记被移除时草稿可另存', async ({ page, origin }) => {
  await visit(page, origin, '/notes', '知识库');
  await createNote(page, '并发编辑样例', '初始正文');
  await button(page, '编辑并发编辑样例').click();
  await page.getByLabel('Markdown 内容').fill('本页草稿');
  const other = await page.context().newPage();
  try {
    await visit(other, origin, '/notes', '知识库');
    await button(other, '编辑并发编辑样例').click();
    await other.getByLabel('标题', { exact: true }).fill('另一页的标题');
    await other.getByLabel('Markdown 内容').fill('另一页的正文');
    await button(other, '保存笔记').click();
    await expect(page.getByRole('status').filter({ hasText: '这篇笔记已更新' })).toBeVisible();
    await expect(page.getByLabel('Markdown 内容')).toHaveValue('本页草稿');
    await expect(button(page, '保存笔记')).toBeDisabled();
    await page.getByText('查看最新保存的笔记', { exact: true }).click();
    await expect(page.getByRole('region', { name: '编辑笔记' }).getByText('另一页的正文', { exact: true })).toBeVisible();
    const confirm = page.getByLabel('已核对最新笔记，保存当前内容');
    await confirm.check();

    await button(other, '编辑另一页的标题').click();
    await other.getByLabel('Markdown 内容').fill('更新后的正文');
    await button(other, '保存笔记').click();
    await expect(confirm).not.toBeChecked();
    await expect(button(page, '保存笔记')).toBeDisabled();
    await expect(page.getByLabel('Markdown 内容')).toHaveValue('本页草稿');

    await page.getByLabel('标题', { exact: true }).fill('合并后的笔记');
    await page.getByLabel('Markdown 内容').fill('本页草稿\n更新后的正文');
    await confirm.check();
    await button(page, '保存笔记').click();
    await expect(other.getByRole('heading', { name: '合并后的笔记' })).toBeVisible();
    await button(page, '编辑合并后的笔记').click();
    await page.getByLabel('标题', { exact: true }).fill('另存的笔记');
    await page.getByLabel('Markdown 内容').fill('移除前正在编辑的正文');
    await button(other, '删除合并后的笔记').click();
    await button(other, '确认删除').click();
    await expect(page.getByRole('status').filter({ hasText: '原笔记已移除' })).toBeVisible();
    await button(page, '另存为新笔记').click();
    const article = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '另存的笔记' }) });
    await article.getByText('打开笔记').click();
    await expect(article.getByText('移除前正在编辑的正文', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '合并后的笔记' })).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test('保存小节笔记和标记学完后立即刷新，笔记及复习安排仍保留', async ({ page, origin }) => {
  await importLesson(page, origin);
  await lessonNotes(page).fill('这是刚保存的小节笔记。');
  const unloaded = page.waitForEvent('domcontentloaded');
  await button(page, '保存笔记').evaluate(save => {
    const complete = [...document.querySelectorAll('main button')].find(button => button.textContent.trim() === '标记学完');
    save.click();
    complete.click();
    location.reload();
  });
  await unloaded;
  await expect(lessonNotes(page)).toHaveValue('这是刚保存的小节笔记。');
  await expect(page.getByText('已学完', { exact: true })).toBeVisible();
  await expect(page.getByText(/^下次复习/)).toBeVisible();
  await openToday(page);
  await expect(resume(page)).toBeVisible();
});

test('小节笔记在多标签页同步，冲突时保留草稿并允许核对后合并', async ({ page, origin }) => {
  const hash = await importLesson(page, origin);
  const other = await page.context().newPage();
  try {
    await visit(other, origin, hash.slice(1), lesson);
    await lessonNotes(other).fill('第一版保存内容。');
    await button(other, '保存笔记').click();
    await expect(lessonNotes(page)).toHaveValue('第一版保存内容。');

    await lessonNotes(page).fill('我的未保存草稿。');
    await lessonNotes(other).fill('另一标签页新增内容。');
    await button(other, '保存笔记').click();
    await expect(page.getByRole('status').filter({ hasText: '这节课的笔记已更新' })).toBeVisible();
    await expect(lessonNotes(page)).toHaveValue('我的未保存草稿。');
    await expect(button(page, '保存笔记')).toBeDisabled();
    await expect(button(page, '保存并拆成闪卡')).toBeDisabled();
    await page.getByLabel('添加本地文件').setInputFiles({
      name: '补充笔记.txt', mimeType: 'text/plain', buffer: Buffer.from('最初导入的文本。'),
    });
    await button(page, '导入到本节').click();
    await expect(page.getByRole('alert').filter({ hasText: '请先处理笔记冲突' })).toBeVisible();
    await expect(lessonNotes(other)).toHaveValue('另一标签页新增内容。');

    await page.getByText('查看最新保存的笔记', { exact: true }).click();
    await expect(page.getByText('另一标签页新增内容。', { exact: true })).toBeVisible();
    const merged = '另一标签页新增内容。\n我的未保存草稿。';
    await lessonNotes(page).fill(merged);
    await button(page, '用当前草稿保存').click();
    await expect(lessonNotes(other)).toHaveValue(merged);
    await page.reload();
    await expect(lessonNotes(page)).toHaveValue(merged);
  } finally {
    await other.close();
  }
});

test('关闭标签页后可恢复小节草稿，已保存的新笔记仍可核对', async ({ page, origin }) => {
  const hash = await importLesson(page, origin);
  const context = page.context();
  const other = await context.newPage();
  try {
    await visit(other, origin, hash.slice(1), lesson);
    await lessonNotes(page).fill('准备恢复的离页草稿。');
    await lessonNotes(other).fill('另一个页面的新笔记。');
    await page.close();
    const draftCheck = await context.newPage();
    try {
      await visit(draftCheck, origin, hash.slice(1), lesson);
      await draftCheck.getByText('恢复未保存草稿（2）').click();
      await expect(draftCheck.getByText('准备恢复的离页草稿。', { exact: true })).toBeVisible();
      await expect(draftCheck.getByText('另一个页面的新笔记。', { exact: true })).toBeVisible();
    } finally { await draftCheck.close(); }
    await button(other, '保存笔记').click();
    await expect(other.getByText('笔记已保存。')).toBeVisible();
    const reopened = await context.newPage();
    try {
      await visit(reopened, origin, hash.slice(1), lesson);
      await expect(lessonNotes(reopened)).toHaveValue('另一个页面的新笔记。');
      await recoverDraft(reopened).click();
      await button(reopened, '恢复草稿').click();
      await expect(lessonNotes(reopened)).toHaveValue('准备恢复的离页草稿。');
      await expect(reopened.getByRole('status').filter({ hasText: '这节课的笔记已更新' })).toBeVisible();
      await button(reopened, '采用最新笔记').click();
      await expect(lessonNotes(reopened)).toHaveValue('另一个页面的新笔记。');
      await expect(recoverDraft(reopened)).toHaveCount(0);
    } finally { await reopened.close(); }
  } finally { await other.close(); }
});

test('浏览器草稿空间不足时提示，仍可手动保存小节笔记', async ({ page, origin }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('qiming-local-draft:v1:')) throw new DOMException('Test quota', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await importLesson(page, origin);
  await lessonNotes(page).fill('草稿空间不足时手动保存。');
  await expect(page.getByRole('alert').filter({ hasText: '无法保存恢复草稿' })).toBeVisible();
  await button(page, '保存笔记').click();
  await expect(page.getByText('笔记已保存。')).toBeVisible();
  await page.reload();
  await expect(lessonNotes(page)).toHaveValue('草稿空间不足时手动保存。');
});

async function importLesson(page, origin, attachment) {
  await visit(page, origin, '/courses', '课程目录');
  await link(page, '导入课程').click();
  await page.getByLabel('课程名称').fill(course);
  await page.getByLabel('章节名称').fill('运动入门');
  await page.getByLabel('小节名称').fill(lesson);
  await page.getByLabel('学习笔记').fill('学习目标：能计算平均速度。');
  if (attachment) await page.getByLabel('添加本地文件').setInputFiles(attachment);
  await button(page, '确认导入课程').click();
  await page.getByRole('link', { name: /平均速度/ }).click();
  await expect(heading(page, lesson)).toBeVisible();
  return new URL(page.url()).hash;
}

async function reviewCardFromDraft(page) {
  await lessonNotes(page).fill(note);
  await button(page, '保存并拆成闪卡').click();
  await expect(page.getByLabel('Markdown 或纯文本')).toHaveValue(note);
  await expect(page.getByLabel('主题', { exact: true })).toHaveValue(course);
  await button(page, '生成导入预览').click();
  await expect(page.getByRole('heading', { name: '待导入 1 条闪卡' })).toBeVisible();
  await button(page, '确认导入').click();
  await link(page, '打开闪卡').click();
  await page.getByLabel('筛选主题').selectOption(course);
  await button(page, '开始复习').click();
  await expect(heading(page, '复习闪卡')).toBeVisible();
  await expect(page.getByText(cardFront, { exact: true })).toBeVisible();
  await button(page, '翻面看答案').click();
  await expect(page.getByText(cardBack, { exact: true })).toBeVisible();
  await button(page, '重来').click();
  await expect(page.getByText('这一轮复习完成', { exact: true })).toBeVisible();
}

async function recordWrongAnswer(page, origin, prompt = question) {
  await visit(page, origin, '/questions', '刷题');
  await button(page, '新建题目').click();
  await page.getByLabel('主题', { exact: true }).fill(course);
  await page.getByLabel('题干', { exact: true }).fill(prompt);
  await page.getByLabel('参考答案', { exact: true }).fill('用时');
  await button(page, '保存题目').click();
  const row = page.getByRole('article').filter({ has: page.getByRole('heading', { name: prompt, exact: true }) });
  await button(row, '做这道题').click();
  await button(page, '查看答案与解析').click();
  await page.getByLabel(/错因或卡点/).fill(reason);
  await button(page, '记入错题本').click();
  await expect(page.getByText('这一轮练习完成', { exact: true })).toBeVisible();
}

test('多标签页练习同一道题时保留另一页较新的草稿', async ({ page, origin }) => {
  await recordWrongAnswer(page, origin);
  const other = await page.context().newPage();
  const answer = view => view.getByRole('textbox', { name: '你的答案或草稿' });
  const openQuestion = async view => {
    await visit(view, origin, '/questions/wrong', '刷题');
    const row = view.getByRole('article').filter({ has: view.getByRole('heading', { name: question }) });
    await button(row, '做这道题').click();
  };
  const saveDraft = async (view, text) => {
    await answer(view).fill(text);
    await heading(view, '练习题目').click();
  };
  try {
    await openQuestion(page);
    await openQuestion(other);
    await saveDraft(other, '另一页先保存的草稿');
    await expect(answer(page)).toHaveValue('另一页先保存的草稿');

    // Set input while leaving focus in the other tab so there is no blur save before the concurrent edit.
    await answer(page).evaluate(element => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setValue.call(element, '我的独立解答');
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await saveDraft(other, '另一页较新的草稿');
    await expect(page.getByRole('status').filter({ hasText: '这道题的草稿或作答记录已更新' })).toBeVisible();
    await expect(answer(page)).toHaveValue('我的独立解答');
    await button(page, '查看答案与解析').click();
    await button(page, '会做').click();
    await expect(page.getByText('本轮已完成 1 道题。')).toBeVisible();
    await expect(answer(other)).toHaveValue('另一页较新的草稿');
    await visit(other, origin, '/questions', '刷题');
    const row = other.getByRole('article').filter({ has: other.getByRole('heading', { name: question }) });
    await expect(row.getByText('已练 2 次', { exact: false })).toBeVisible();
    await button(row, '做这道题').click();
    await expect(answer(other)).toHaveValue('另一页较新的草稿');
  } finally {
    await other.close();
  }
});

test('主观题在输入尚未失焦时刷新，可以恢复并提交草稿', async ({ page, origin }) => {
  await recordWrongAnswer(page, origin);
  await visit(page, origin, '/questions/wrong', '刷题');
  await button(page, '重练错题').click();
  const answer = page.getByRole('textbox', { name: '你的答案或草稿' });
  await answer.evaluate(element => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(element, '平均速度用总路程除以总时间。');
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.reload();
  await expect(heading(page, '练习题目')).toBeVisible();
  await recoverDraft(page).click();
  await button(page, '恢复草稿').click();
  await expect(answer).toHaveValue('平均速度用总路程除以总时间。');
  await button(page, '查看答案与解析').click();
  await button(page, '会做').click();
  await expect(page.getByText('本轮已完成 1 道题。')).toBeVisible();
  await visit(page, origin, '/questions', '刷题');
  const row = page.getByRole('article').filter({ has: page.getByRole('heading', { name: question }) });
  await button(row, '做这道题').click();
  await expect(answer).toHaveValue('');
  await expect(recoverDraft(page)).toHaveCount(0);
});

async function exportBackup(page) {
  const pending = page.waitForEvent('download');
  await button(page, '导出完整备份').click();
  const file = await pending;
  const name = file.suggestedFilename();
  expect(name).toMatch(/\.(json|zip)$/i);
  return { name, mimeType: name.endsWith('.json') ? 'application/json' : 'application/zip', buffer: await readFile(await file.path()) };
}

async function readBackupManifest(backup) {
  if (backup.mimeType === 'application/json') return JSON.parse(backup.buffer.toString('utf8')).workspace;
  const reader = new ZipReader(new BlobReader(new Blob([backup.buffer])));
  try {
    const entries = await reader.getEntries();
    const manifest = entries.find(entry => entry.filename === 'workspace.json');
    expect(manifest, 'ZIP 必须包含 workspace.json').toBeDefined();
    return JSON.parse(await manifest.getData(new TextWriter())).workspace;
  } finally {
    await reader.close();
  }
}

test('闪卡轮次提交后立即刷新，退出并隔日重新打开仍从下一张继续', async ({ page, origin }) => {
  await visit(page, origin, '/cards', '闪卡');
  await button(page, '开始复习').click();
  await expect(page.getByText('1 / 3 张')).toBeVisible();
  const firstCard = await page.locator('.flash-front').innerText();
  await button(page, '翻面看答案').click();
  await button(page, '重来').evaluate(element => {
    element.click();
    location.reload();
  });
  await expect(page.getByText('2 / 3 张')).toBeVisible();
  await expect(page.locator('.flash-front')).not.toHaveText(firstCard);
  const nextCard = await page.locator('.flash-front').innerText();
  const roundUrl = page.url();
  await button(page, '退出复习').click();
  await expect(link(page, '继续闪卡复习')).toBeVisible();
  const reopened = await page.context().newPage();
  await reopened.clock.setFixedTime(fixedTime(secondDay));
  await page.close();
  await visit(reopened, origin, '/', '今天想探索什么');
  await link(reopened, '继续闪卡复习').click();
  await expect(reopened).toHaveURL(roundUrl);
  await expect(reopened.locator('.flash-front')).toHaveText(nextCard);
  for (let index = 0; index < 2; index += 1) {
    await button(reopened, '翻面看答案').click();
    await button(reopened, '记得').click();
  }
  await expect(reopened.getByText('本轮已复习 3 张闪卡。')).toBeVisible();
  await visit(reopened, origin, '/settings', '设置');
  const { activity, cards, reviewRounds } = await readBackupManifest(await exportBackup(reopened));
  expect(activity[firstDay].cards).toBe(1);
  expect(activity[secondDay].cards).toBe(2);
  const ratedAgain = cards.filter(card => card.lastRating === 'again');
  expect(ratedAgain).toHaveLength(1);
  expect(ratedAgain[0]).toMatchObject({ dueOn: secondDay, updatedOn: firstDay });
  expect(reviewRounds).toBeUndefined();
});

test('两个标签页同时提交同一轮错题只计一次，退出后接着做下一题', async ({ page, origin }) => {
  await recordWrongAnswer(page, origin);
  const otherPrompt = '跨页练习的第二道题';
  await button(page, '返回题库').click();
  await recordWrongAnswer(page, origin, otherPrompt);
  await visit(page, origin, '/questions/wrong', '刷题');
  await button(page, '重练错题').click();
  await expect(page.getByText('1 / 2 道')).toBeVisible();
  const roundUrl = page.url();
  const other = await page.context().newPage();
  await other.addInitScript(() => { window.BroadcastChannel = undefined; });
  await other.clock.setFixedTime(fixedTime(secondDay));
  await other.goto(roundUrl);
  await expect(other.locator('.question-prompt')).toHaveText(question);
  await button(page, '查看答案与解析').click();
  await button(other, '查看答案与解析').click();
  await Promise.all([button(page, '会做').click(), button(other, '会做').click()]);
  await expect(page.locator('.question-prompt')).toHaveText(otherPrompt);
  await expect(other.locator('.question-prompt')).toHaveText(otherPrompt);
  await button(other, '退出练习').click();
  await link(other, '继续错题重练').click();
  await expect(other).toHaveURL(roundUrl);
  await expect(other.getByText('2 / 2 道')).toBeVisible();
  await button(other, '查看答案与解析').click();
  await button(other, '会做').click();
  await expect(other.getByText('本轮已完成 2 道题。')).toBeVisible();
  await visit(other, origin, '/settings', '设置');
  const { activity, questions } = await readBackupManifest(await exportBackup(other));
  expect(activity[firstDay].questions + activity[secondDay].questions).toBe(4);
  for (const prompt of [question, otherPrompt]) {
    expect(questions.find(item => item.prompt === prompt).attempts.map(attempt => attempt.result)).toEqual(['wrong', 'correct']);
  }
  await other.close();
});

test('小节制卡后可以当天复习，并在次日重新到期', async ({ page, origin }) => {
  const lessonHash = await importLesson(page, origin);
  await reviewCardFromDraft(page);
  await button(page, '返回闪卡').click();
  await expect(page.getByRole('heading', { name: '0 张待复习' })).toBeVisible();
  await expect(button(page, '开始复习')).toBeDisabled();

  await page.clock.setFixedTime(fixedTime(secondDay));
  await page.reload();
  await page.getByLabel('筛选主题').selectOption(course);
  await expect(page.getByRole('heading', { name: '1 张待复习' })).toBeVisible();
  await button(page, '开始复习').click();
  await expect(heading(page, '复习闪卡')).toBeVisible();
  await expect(page.getByText(cardFront, { exact: true })).toBeVisible();
  await visit(page, origin, lessonHash.slice(1), lesson);
  await expect(lessonNotes(page)).toHaveValue(note);
});

test('小节可复习手动和助教闪卡、练习本节题目并从题卡返回', async ({ page, origin }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await importLesson(page, origin);
  await lessonNotes(page).fill(note);
  await button(page, '保存并拆成闪卡').click();
  await button(page, '生成导入预览').click();
  await button(page, '确认导入').click();
  await link(page, '返回小节').click();
  await expect(heading(page, lesson)).toBeVisible();
  await expect(page.getByText('1 张闪卡 · 1 张到期')).toBeVisible();

  const assistant = page.getByRole('region', { name: '学习助教' });
  const generatedFront = '路程和用时都翻倍时，平均速度怎样变化？';
  const generatedQuestion = '平均速度是否总等于两段速度的平均？';
  async function addGenerated(type, payload) {
    await button(assistant, '准备请求').click();
    await assistant.getByLabel('粘贴模型返回的 JSON').fill(JSON.stringify({ reply: '根据小节整理。', ...payload }));
    await button(assistant, '预览并继续学习').click();
    await button(assistant, type === 'cards' ? '加入闪卡（1）' : '加入题库（1）').click();
  }
  await button(assistant.getByRole('group', { name: '助教任务' }), '生成闪卡').click();
  await addGenerated('cards', { cards: [{ front: generatedFront, back: '保持不变', sourceIds: ['S1'] }] });
  await expect(page.getByText('2 张闪卡 · 2 张到期')).toBeVisible();
  await button(page, '让助教出题').click();
  await addGenerated('questions', { questions: [{ prompt: generatedQuestion, answer: '不一定，须按总路程和总时间计算。',
    explanation: '先相加得到总路程与总用时，再用总路程除以总用时。', sourceIds: ['S1'] }] });
  await expect(page.getByText('1 道题', { exact: true })).toBeVisible();

  await button(page, '复习本节闪卡').click();
  await expect(page.getByText('1 / 2 张')).toBeVisible();
  await expect(page.getByText(cardFront, { exact: true })).toBeVisible();
  await button(page, '翻面看答案').click();
  await button(page, '记得').click();
  await expect(page.getByText(generatedFront, { exact: true })).toBeVisible();
  await link(page, `${course} · ${lesson}`).click();
  await expect(heading(page, lesson)).toBeVisible();
  await link(page, '继续本节闪卡复习').click();
  await expect(page.getByText('2 / 2 张')).toBeVisible();
  await button(page, '退出复习').click();
  await button(page, '练习本节题目').click();
  await expect(page.getByText('1 / 1 道')).toBeVisible();
  await expect(page.getByText(generatedQuestion, { exact: true })).toBeVisible();
  await button(page, '查看答案与解析').click();
  await button(page, '会做').click();
  await expect(page.getByText('本轮已完成 1 道题。')).toBeVisible();
  await button(page, '返回小节').click();
  await expect(heading(page, lesson)).toBeVisible();

  await button(page, '编辑小节').click();
  const renamed = '平均速度（复习）';
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('小节名称').fill(renamed);
  await button(dialog, '保存').click();
  await expect(heading(page, renamed)).toBeVisible();
  await visit(page, origin, '/questions', '刷题');
  const row = page.getByRole('article').filter({ hasText: generatedQuestion });
  await expect(row.getByText('已练 1 次', { exact: false })).toBeVisible();
  await link(row, `${course} · ${renamed}`).click();
  await expect(heading(page, renamed)).toBeVisible();
});

test('ZIP 在新浏览器中恢复进度和附件，重复合并和坏备份不改变数据', async ({ page, browser, origin }) => {
  const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAskAAAAASUVORK5CYII=', 'base64');
  const attachment = { name: '课堂示意.png', mimeType: 'image/png', buffer };
  await importLesson(page, origin, attachment);
  await button(page, '标记学完').click();
  await expect(page.getByText('已学完', { exact: true })).toBeVisible();
  await reviewCardFromDraft(page);
  await recordWrongAnswer(page, origin);
  await visit(page, origin, '/settings', '设置');
  const original = await exportBackup(page);
  expect(original.mimeType).toBe('application/zip');
  const manifest = await readBackupManifest(original);
  expect(manifest.cards.find(card => card.front === cardFront)).toMatchObject({ dueOn: secondDay, lastRating: 'again' });
  expect(manifest.questions.find(item => item.prompt === question)?.attempts.at(-1)).toMatchObject({ result: 'wrong', reason });

  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
  try {
    await prepareContext(context, origin);
    const restored = await context.newPage();
    await restored.clock.setFixedTime(fixedTime(secondDay));
    await visit(restored, origin, '/', '今天想探索什么');
    await expect(resume(restored)).toHaveCount(0);
    await visit(restored, origin, '/settings', '设置');
    const upload = restored.getByLabel('选择备份 JSON 或 ZIP');
    await upload.setInputFiles(original);
    await expect(restored.getByText(/预计新增 [1-9]\d* 项/)).toBeVisible();
    await restored.getByLabel('恢复方式').selectOption('replace');
    await expect(button(restored, '确认恢复')).toBeDisabled();
    await restored.getByLabel('确认用此备份替换当前数据和设置').check();
    await button(restored, '确认恢复').click();
    await expect(restored.getByText('备份已恢复。', { exact: true })).toBeVisible();
    await upload.setInputFiles(original);
    await expect(restored.getByText(/预计新增 0 项，保留本机同 ID 记录/)).toBeVisible();
    await expect(button(restored, '确认恢复')).toBeEnabled();
    await expect(restored.getByText(/^查看同 ID 差异（/)).toHaveCount(0);
    await button(restored, '确认恢复').click();
    await expect(restored.getByText('备份已合并。', { exact: true })).toBeVisible();
    await expect(restored.getByText(/实际新增 0 项，保留本机同 ID 记录/)).toBeVisible();
    await upload.setInputFiles({ name: '损坏.json', mimeType: 'application/json', buffer: Buffer.from('{') });
    await expect(restored.getByRole('alert')).toHaveText('无法读取 JSON 备份。');
    expect(await readBackupManifest(await exportBackup(restored))).toEqual(manifest);

    await restored.reload();
    await button(restored, '切换到恢复点').click();
    await button(restored, '取消切换').click();
    expect(await readBackupManifest(await exportBackup(restored))).toEqual(manifest);
    await button(restored, '切换到恢复点').click();
    await button(restored, '确认切换到恢复点').click();
    await expect(restored.getByText(/已切换到恢复点/)).toBeVisible();
    await visit(restored, origin, '/', '今天想探索什么');
    await expect(resume(restored)).toHaveCount(0);
    await visit(restored, origin, '/settings', '设置');
    await button(restored, '切换到恢复点').click();
    await button(restored, '确认切换到恢复点').click();
    await expect(restored.getByText(/已切换到恢复点/)).toBeVisible();
    expect(await readBackupManifest(await exportBackup(restored))).toEqual(manifest);

    await visit(restored, origin, '/', '今天想探索什么');
    await resume(restored).click();
    await expect(heading(restored, lesson)).toBeVisible();
    await expect(lessonNotes(restored)).toHaveValue(note);
    await expect(restored.getByText('已学完', { exact: true })).toBeVisible();
    await expect(button(restored, '复习本节闪卡')).toBeEnabled();
    const image = restored.getByRole('img', { name: attachment.name });
    await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveJSProperty('naturalWidth', 1);
    const pending = restored.waitForEvent('download');
    await link(restored, `下载${attachment.name}`).click();
    expect(await readFile(await (await pending).path())).toEqual(buffer);

    await button(restored, '复习本节闪卡').click();
    await expect(restored.getByText(cardFront, { exact: true })).toBeVisible();
    await link(restored, `${course} · ${lesson}`).click();
    await expect(heading(restored, lesson)).toBeVisible();

    await visit(restored, origin, '/questions/wrong', '刷题');
    await expect(restored.getByRole('heading', { name: question })).toBeVisible();
    await button(restored, '重练错题').click();
    await button(restored, '查看答案与解析').click();
    await expect(restored.getByText(`上次错因 ${reason}`, { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('合并 JSON 前逐项核对同 ID 的课程笔记和闪卡差异', async ({ page, origin }) => {
  await visit(page, origin, '/settings', '设置');
  const pending = page.waitForEvent('download');
  await button(page, '导出完整备份').click();
  const downloaded = await pending;
  expect(downloaded.suggestedFilename()).toMatch(/\.json$/);
  const data = JSON.parse(await readFile(await downloaded.path(), 'utf8'));
  const [currentCourse] = data.workspace.courses;
  const [currentNote] = data.workspace.notes;
  const localTitle = currentNote.title;
  const [currentCard] = data.workspace.cards;
  currentCourse.chapters[0].lessons[0].notes = '来自旧设备的课程笔记。';
  currentNote.title = '备份里的旧标题';
  currentNote.body = '备份里的另一个正文。';
  currentCard.back = '备份里的闪卡背面。';
  data.workspace.notes.push({ ...currentNote, id: 'only-in-backup', title: '备份独有的新笔记' });

  await page.getByLabel('选择备份 JSON 或 ZIP').setInputFiles({
    name: '合成差异备份.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(page.getByText(/预计新增 1 项/)).toBeVisible();
  await page.getByText('查看同 ID 差异（3）', { exact: true }).click();
  await page.getByText('课程 · 高等数学', { exact: true }).click();
  await expect(page.getByText('函数与极限 · 函数的概念 · 学习笔记', { exact: true })).toBeVisible();
  await page.getByText('笔记 · 备份里的旧标题', { exact: true }).click();
  await expect(page.getByText('备份里的另一个正文。', { exact: true })).toBeVisible();
  await expect(page.getByText('差异项 · 标题、正文', { exact: true })).toBeVisible();
  await page.getByText(`闪卡 · ${currentCard.front}`, { exact: true }).click();
  await expect(page.getByText('备份里的闪卡背面。', { exact: true })).toBeVisible();
  await button(page, '确认恢复').click();
  await expect(page.getByText(/实际新增 1 项/)).toBeVisible();
  await visit(page, origin, '/notes', '知识库');
  await expect(page.getByRole('heading', { name: localTitle, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '备份独有的新笔记', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '备份里的旧标题', exact: true })).toHaveCount(0);
});

test('首页课程选择更新推荐，与课程目录同步并保留最近学习', async ({ page, origin }) => {
  await importLesson(page, origin);
  await openToday(page);
  const selection = page.getByRole('region', { name: '选择课程', exact: true });
  const imported = selection.getByRole('radio', { name: course, exact: true });
  const previous = selection.getByRole('radio', { name: '高等数学', exact: true });
  await expect(imported).toBeChecked();
  await expect(selection.getByText('已完成 0 / 1 节')).toBeVisible();
  const resumeHref = await resume(page).getAttribute('href');
  await selection.getByText('高等数学', { exact: true }).click();
  await expect(previous).toBeChecked();
  await expect(link(page, '开始学习')).toHaveAttribute('href', /lessonId=sample-sequences$/);
  await expect(resume(page)).toHaveAttribute('href', resumeHref);
  await page.reload();
  await expect(previous).toBeChecked();
  await link(selection, '管理课程').click();
  const picker = page.getByRole('combobox', { name: '切换课程' });
  await expect(picker).toHaveValue('sample-calculus');
  await picker.selectOption({ label: course });
  await expect(picker.locator('option:checked')).toHaveText(course);
  await openToday(page);
  await expect(imported).toBeChecked();
  await expect(resume(page)).toHaveAttribute('href', resumeHref);
});

test('首页刷新后可继续最近的小节，不覆盖下一节推荐', async ({ page, origin }) => {
  await visit(page, origin, '/', '今天想探索什么');
  await expect(resume(page)).toHaveCount(0);
  await link(page, '课程目录').click();
  await page.getByRole('link', { name: /函数极限的定义/ }).click();
  await expect(heading(page, '函数极限的定义')).toBeVisible();
  await openToday(page);
  await expect(resume(page)).toHaveAttribute('href', /lessonId=sample-function-limit$/);
  await page.reload();
  await expect(link(page, '开始学习')).toHaveAttribute('href', /lessonId=sample-sequences$/);
  await expect(resume(page)).toHaveAttribute('href', /lessonId=sample-function-limit$/);
  await expect(page.getByRole('region', { name: '今天待办' }).getByRole('link', { name: '复习 1 节课程' })).toHaveAttribute('href', '#/reviews');

  await page.goto(`${origin}/#/review/sample-functions`);
  await expect(heading(page, '函数的概念')).toBeVisible();
  await openToday(page);
  await expect(resume(page)).toHaveAttribute('href', /lessonId=sample-function-limit$/);
  await resume(page).click();
  await expect(heading(page, '函数极限的定义')).toBeVisible();
});

test('另一标签页已完成的小节复习会显示最新安排', async ({ page, origin }) => {
  const stale = await page.context().newPage();
  await stale.clock.setFixedTime(fixedTime(firstDay));
  await stale.addInitScript(() => {
    Object.defineProperty(window, 'BroadcastChannel', { configurable: true, value: undefined });
  });
  try {
    await visit(page, origin, '/review/sample-functions', '函数的概念');
    await visit(stale, origin, '/review/sample-functions', '函数的概念');
    const finish = page.getByRole('region', { name: '提交本节复习结果' });
    await button(finish, '会做').click();
    await expect(heading(page, '复习计划')).toBeVisible();
    await expect(page.getByText(/已记录复习结果/)).toBeVisible();
    const row = view => view.getByRole('region', { name: '即将到期' }).locator('.review-row').filter({ hasText: '函数的概念' });
    const nextReview = row(page);
    await expect(nextReview).toBeVisible();

    await button(stale, '需再练').click();
    await expect(heading(stale, '复习计划')).toBeVisible();
    await expect(stale.getByText('本节复习状态已更新，请查看当前计划。')).toBeVisible();
    await expect(row(stale).locator('.pill')).toHaveText(await nextReview.locator('.pill').innerText());
  } finally {
    await stale.close();
  }
});

test('窄屏首页直达闪卡和错题队列，结束后回到今日学习', async ({ page, origin }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await recordWrongAnswer(page, origin);
  await visit(page, origin, '/', '今天想探索什么');
  await link(page, '复习 3 张闪卡').click();
  await expect(heading(page, '复习闪卡')).toBeVisible();
  for (let i = 0; i < 3; i += 1) {
    const flip = button(page, '翻面看答案');
    if (i === 0) await flip.focus();
    await expect(flip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button(page, '重来')).toBeFocused();
    await button(page, '记得').click();
  }
  await expect(page.getByText('本轮已复习 3 张闪卡。')).toBeVisible();
  await expect(link(page, '返回今日学习')).toBeFocused();
  await link(page, '返回今日学习').click();
  await expect(page.getByRole('link', { name: /复习 \d+ 张闪卡/ })).toHaveCount(0);
  await link(page, '重练 1 道错题').click();
  await expect(heading(page, '练习题目')).toBeVisible();
  await button(page, '查看答案与解析').click();
  await expect(page.getByText(`上次错因 ${reason}`, { exact: true })).toBeVisible();
  await button(page, '会做').click();
  await expect(page.getByText('本轮已完成 1 道题。')).toBeVisible();
  await link(page, '返回今日学习').click();
  await expect(page.getByRole('link', { name: /重练 \d+ 道错题/ })).toHaveCount(0);
});

test('课程导入位置在另一标签页被移除时保留资料并允许重选', async ({ page, origin }) => {
  await importLesson(page, origin);
  const other = await page.context().newPage();
  try {
    await visit(page, origin, '/courses/import', '导入课程');
    await page.getByLabel('导入到').selectOption({ label: course });
    await page.getByLabel('小节名称').fill('导入中的小节');
    await page.getByLabel('学习笔记').fill('导入中的笔记');
    await visit(other, origin, '/courses', '课程目录');
    await button(other, '删除课程').click();
    await button(other, '确认删除课程').click();
    await expect(page.getByRole('alert')).toHaveText(/导入位置已变更/);
    await expect(button(page, '确认导入课程')).toBeDisabled();
    await expect(page.getByLabel('学习笔记')).toHaveValue('导入中的笔记');
    await page.getByLabel('导入到').selectOption({ label: '新建课程' });
    await page.getByLabel('课程名称').fill('重新选择的课程');
    await button(page, '确认导入课程').click();
    await expect(page.getByRole('link', { name: /导入中的小节/ })).toBeVisible();
  } finally { await other.close(); }
});

test('首页按需加载页面，键盘进入知识库后焦点落在标题', async ({ page, origin }) => {
  const scripts = [];
  page.on('request', request => {
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname);
  });
  await visit(page, origin, '/', '今天想探索什么');
  expect(scripts.filter(path => /\/(?:Assistant|LibraryPage|WorkspacePages|ImportPage|pages)-/.test(path))).toEqual([]);
  const notesLink = link(page, '知识库');
  await notesLink.focus();
  await page.keyboard.press('Enter');
  await expect(heading(page, '知识库')).toBeFocused();
  await expect(page).toHaveTitle('知识库 · 启明');
  expect(scripts.some(path => /\/LibraryPage-/.test(path))).toBe(true);
});

test('浏览器空间暂时不可读时可重试，已有笔记仍在', async ({ page, origin }) => {
  await visit(page, origin, '/notes', '知识库');
  await createNote(page, '已保存的测试笔记', '这是需要保留的正文。');
  await page.addInitScript(() => {
    const original = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      IDBFactory.prototype.open = original;
      throw new DOMException('Test unavailable', 'InvalidStateError');
    };
  });
  await page.reload();
  await expect(heading(page, '无法打开学习空间')).toBeVisible();
  await expect(link(page, '设置')).toHaveCount(0);
  await button(page, '重新读取学习记录').click();
  await expect(heading(page, '知识库')).toBeVisible();
  await expect(page.getByRole('heading', { name: '已保存的测试笔记' })).toBeVisible();
});

test('站内视频保留续播位置和附件，更换播放源后从头开始', async ({ page, origin }) => {
  const buffer = await readFile(new URL('../test/fixtures/playback.webm', import.meta.url));
  const file = { name: '速度示例.webm', mimeType: 'video/webm', buffer };
  const lessonHash = await importLesson(page, origin, file);
  const dialog = page.getByRole('dialog');
  const player = page.locator('video.lesson-player');
  const time = () => player.evaluate(element => element.currentTime);
  await button(page, '编辑小节').click();
  await dialog.getByLabel('站内播放源').selectOption('local');
  await dialog.getByLabel('已导入的视频').selectOption({ label: file.name });
  await button(dialog, '保存').click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => player.evaluate(element => element.duration)).toBe(20);
  const source = await player.getAttribute('src');
  await player.evaluate(element => {
    const seeked = new Promise(resolve => element.addEventListener('seeked', resolve, { once: true }));
    element.currentTime = 9;
    return seeked;
  });
  await lessonNotes(page).fill('保存学习笔记时视频仍在原位置。');
  await button(page, '保存笔记').click();
  await expect(page.getByText('笔记已保存。')).toBeVisible();
  await expect(player).toHaveAttribute('src', source);
  expect(await time()).toBe(9);

  await page.reload();
  await expect(page.getByText('已定位到 0:09')).toBeVisible();
  await expect.poll(time).toBe(9);
  await visit(page, origin, '/settings', '设置');
  const manifest = await readBackupManifest(await exportBackup(page));
  const savedLesson = manifest.courses.find(item => item.title === course).chapters[0].lessons[0];
  expect(savedLesson.playbackPosition).toMatchObject({
    seconds: 9, sourceKey: `attachment:${savedLesson.playbackSource.attachmentId}`,
  });

  await visit(page, origin, lessonHash.slice(1), lesson);
  await button(page, '编辑小节').click();
  await dialog.getByLabel('上传视频文件').setInputFiles({ ...file, name: '新的速度示例.webm' });
  await button(dialog, '保存').click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => player.evaluate(element => element.duration)).toBe(20);
  expect(await time()).toBe(0);
  await expect(page.getByText('已定位到 0:09')).toHaveCount(0);
});

test('首页到期任务可直接完成逾期和当天任务，未来与已完成任务仍可查阅', async ({ page, origin }) => {
  await visit(page, origin, '/plan', '学习计划');
  for (const [title, date] of [['补做昨天的题', '2026-11-30'], ['今天复习错题', firstDay], ['明天阅读课程', secondDay]]) {
    await button(page, '新建计划').click();
    await page.getByLabel('计划名称').fill(title);
    await page.getByLabel('主题', { exact: true }).fill(course);
    await page.getByLabel('计划日期').fill(date);
    await button(page, '保存计划').click();
    await expect(page.getByRole('checkbox', { name: new RegExp(title) })).toBeVisible();
  }
  await openToday(page);
  await link(page, '查看 2 项到期任务').click();
  await expect(heading(page, '学习计划')).toBeVisible();
  await expect(link(page, '到期任务')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('checkbox', { name: /明天阅读课程/ })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /补做昨天的题/ }).click();
  await expect(page.getByRole('checkbox', { name: /补做昨天的题/ })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /今天复习错题/ }).click();
  await expect(page.getByText('当前没有到期任务')).toBeVisible();
  await link(page, '全部任务').click();
  await expect(page.getByRole('checkbox', { name: /补做昨天的题/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /明天阅读课程/ })).not.toBeChecked();
  await openToday(page);
  await expect(page.getByRole('link', { name: /查看 \d+ 项到期任务/ })).toHaveCount(0);
});

test('站内播放 B 站公开视频时不向 CDN 发送工作台地址', async ({ page, origin }) => {
  const source = 'https://upos-hz-mirrorakam.akamaized.net/qiming-fixture.mp4';
  await page.route('**/api/bilibili-link?*', route => route.fulfill({ json: { source } }));
  await page.route(source, route => route.abort());
  const requested = page.waitForRequest(source);
  await visit(page, origin, '/lesson/sample-functions', '函数的概念');
  const headers = await (await requested).allHeaders();
  expect(headers.referer).toBeUndefined();
});

test('导入 YouTube 和 Vimeo 后可在小节内打开播放器并访问原链接', async ({ page, origin }) => {
  const videos = [
    { title: 'YouTube 导学', url: 'https://youtu.be/M7lc1UVf-VE',
      embed: 'https://www.youtube.com/embed/M7lc1UVf-VE?playsinline=1' },
    { title: 'YouTube 播放列表', url: 'https://www.youtube.com/playlist?list=PLC77007E23FF423C6',
      embed: 'https://www.youtube.com/embed?listType=playlist&list=PLC77007E23FF423C6&playsinline=1' },
    { title: 'Vimeo 导学', url: 'https://vimeo.com/76979871', embed: 'https://player.vimeo.com/video/76979871' },
  ];
  await visit(page, origin, '/courses', '课程目录');
  await link(page, '导入课程').click();
  await page.getByLabel('课程名称').fill('多平台视频');
  for (const [index, { title, url }] of videos.entries()) {
    if (index > 0) await button(page, '添加小节').click();
    const section = page.getByRole('group', { name: `第 ${index + 1} 个小节` });
    await section.getByLabel('小节名称').fill(title);
    await section.getByLabel('视频链接').fill(url);
    await expect(section.getByRole('checkbox', { name: '补全视频选集' })).toBeDisabled();
  }
  await button(page, '确认导入课程').click();
  for (const { title, url, embed } of videos) {
    await visit(page, origin, '/courses', '课程目录');
    await page.getByRole('link', { name: title }).click();
    await expect(heading(page, title)).toBeVisible();
    await expect(page.locator('iframe.lesson-player')).toHaveAttribute('src', embed);
    await expect(link(page, '打开原链接')).toHaveAttribute('href', url);
  }
});

test('取消文件识别后可更换材料，迟到的旧预览不会覆盖新结果', async ({ page, origin }) => {
  const releaseOld = Promise.withResolvers();
  const finishOld = Promise.withResolvers();
  let reads = 0;
  await page.route('**/api/import?*', async route => {
    if (++reads === 1) {
      await releaseOld.promise;
      await route.fulfill({ json: { text: 'Q: 旧资料？\nA: 旧答案', pages: 1, scannedPages: 1 } }).catch(() => {});
      finishOld.resolve();
    } else {
      await route.fulfill({ json: { text: 'Q: 新资料？\nA: 新答案', pages: 1, scannedPages: 1 } });
    }
  });
  try {
    await visit(page, origin, '/import', '导入资料');
    await button(page, 'PDF / 图片').click();
    const file = page.getByLabel('选择 PDF 或图片');
    await file.setInputFiles({ name: '旧资料.png', mimeType: 'image/png', buffer: Buffer.from('old') });
    const requested = page.waitForRequest('**/api/import?*');
    await button(page, '识别并拆成卡片').click();
    await requested;
    await expect(file).toBeDisabled();
    await button(page, '停止读取').click();
    await expect(page.getByText(/已停止读取文件/)).toBeVisible();
    await file.setInputFiles({ name: '新资料.png', mimeType: 'image/png', buffer: Buffer.from('new') });
    await button(page, '识别并拆成卡片').click();
    await expect(page.getByText('新资料？', { exact: true })).toBeVisible();
    releaseOld.resolve();
    await finishOld.promise;
    await button(page, '确认导入').click();
    await link(page, '打开闪卡').click();
    await expect(page.getByRole('heading', { name: '新资料？' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '旧资料？' })).toHaveCount(0);
  } finally { releaseOld.resolve(); }
});

test('助教连接失败时保留问题，并可重试同一请求', async ({ page, origin }) => {
  await page.route('**/api/assistant/status', route => route.fulfill({ json: {
    status: 'ready', model: 'fixture-model', message: '本地测试模型已就绪。',
  } }));
  const requests = [];
  await page.route('**/api/assistant', async route => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) await route.abort('failed');
    else await route.fulfill({ json: { reply: '平均速度等于总路程除以总时间。' } });
  });
  await visit(page, origin, '/assistant', 'AI 学习助教');
  const prompt = page.getByLabel('向学习助教提问');
  await prompt.fill('怎样计算平均速度？');
  await button(page, '发送').click();
  await expect(page.getByRole('alert')).toHaveText(/未能连接学习助教服务/);
  await expect(prompt).toHaveValue('怎样计算平均速度？');
  await page.getByText('复制请求 / 手动导入结果').click();
  await expect(button(page, '复制完整请求')).toBeVisible();
  await button(page, '重试这次请求').click();
  await expect(page.getByRole('log').getByRole('paragraph').filter({ hasText: '平均速度等于总路程除以总时间。' })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
});

test('生产入口可重新验证，只有带内容哈希的构建文件可长期缓存', async ({ page, origin }) => {
  const home = await page.request.get(origin);
  expect(home.ok()).toBe(true);
  expect(home.headers()['cache-control']).toBe('no-cache');
  const entry = (await home.text()).match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
  expect(entry).toMatch(/^\/assets\/index-.+\.js$/);
  const script = await page.request.get(new URL(entry, origin).href);
  expect(script.ok()).toBe(true);
  expect(script.headers()['content-type']).toContain('javascript');
  expect(script.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  const api = await page.request.get(`${origin}/api/status`);
  expect(api.status()).toBe(200);
  expect((await page.request.get(`${origin}/api/auth/session`)).status()).toBe(404);
  expect(api.headers()['cache-control']).toBe('no-store');
});
