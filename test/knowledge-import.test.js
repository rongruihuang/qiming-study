import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knowledgeFileNotes } from '../src/knowledgeImport.js';

const notes = (name, content, signal) => knowledgeFileNotes(new File([content], name), '测试主题', signal);

test('knowledge import keeps a text or Markdown file together under its filename', async () => {
  const [text] = await notes('提纲.TXT', '\uFEFF# 纯文本\r\n*保留星号*');
  assert.deepEqual(text, { title: '提纲', body: '\\# 纯文本  \n\\*保留星号\\*', subject: '测试主题', tags: [] });
  const [markdown] = await notes('课程.markdown', '# 第一章\n\n正文\n\n# 第二章\n\n总结');
  assert.equal(markdown.body, '# 第一章\n\n正文\n\n# 第二章\n\n总结');
  const [gbk] = await notes('旧笔记.txt', Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4));
  assert.equal(gbk.body, '中文');
  const [utf16] = await notes('旧笔记.txt', Uint8Array.of(0xff, 0xfe, 0x2d, 0x4e));
  assert.equal(utf16.body, '中');
});

test('knowledge import preserves delimited cell positions and escapes Markdown table syntax', async () => {
  const [csv] = await notes('复习.csv', '概念,说明\r\n"A,B","值|列\n下一行"\r\nC');
  assert.equal(csv.body, '| 概念 | 说明 |\n| --- | --- |\n| A,B | 值\\|列 ↵ 下一行 |\n| C |  |');
  const [tsv] = await notes('复习.tsv', '题目\t答案\t备注\n标签\t\t=1+1');
  assert.match(tsv.body, /\| 标签 \| {2}\| =1\+1 \|$/);
});

test('knowledge import rejects empty, malformed, unsupported and oversized sources', async () => {
  await assert.rejects(notes('空.txt', '   '), /没有可导入/);
  await assert.rejects(notes('空.csv', ',\n,'), /没有可导入/);
  await assert.rejects(notes('坏.csv', '标题,"未关闭引号'), /表格格式有误/);
  await assert.rejects(notes('错.txt', '正文\u0000'), /不是可读取的文本/);
  await assert.rejects(notes('旧.doc', '旧文件'), /旧版 DOC、XLS/);
  await assert.rejects(notes('大.txt', '文'.repeat(300001)), /请拆分/);
  await assert.rejects(notes('过宽.csv', Array(257).fill('值').join(',')), /请拆分/);
  await assert.rejects(notes('取消.txt', '正文', AbortSignal.abort()), { name: 'AbortError' });
});
