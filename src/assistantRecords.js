import { parseAssistantResult } from './assistant.js';
import { resolveLessonRef } from './lessonLinks.js';
import { addImported } from './transfer.js';

// Uses the existing atomic workspace commit and import deduplication.
export function addAssistantRecords(workspace, type, candidates, meta) {
  if (!['cards', 'questions', 'notes'].includes(type) || !Array.isArray(candidates) || !candidates.length) throw new Error('请选择要保存的内容。');
  const subject = meta.subject?.trim();
  if (!subject || subject.length > 100) throw new Error('请输入不超过 100 字的保存主题。');
  const result = parseAssistantResult({ reply: '保存预览',
    cards: type === 'cards' ? candidates : [], questions: type === 'questions' ? candidates : [],
    note: type === 'notes' && candidates.length === 1 ? candidates[0] : null }, meta.sources);
  if (type === 'notes' && !result.note) throw new Error('每次只能保存一篇笔记。');
  const records = type === 'notes' ? [result.note] : result[type];
  const lesson = resolveLessonRef(workspace.courses, meta.lesson);
  const values = records.map(({ sourceIds, ...item }) => ({
    ...item, subject, tags: ['AI整理'],
    ...(lesson && type !== 'notes' ? { lessonSources: [meta.lesson] } : {}),
    provenance: { kind: 'assistant', lessonId: lesson?.lesson.id ?? meta.lessonId ?? null,
      sources: (meta.sources || []).filter(source => sourceIds.includes(source.id))
        .map(({ id, title, href, body }) => ({ id, title, href, excerpt: body.slice(0, 300) })) },
  }));
  return addImported(workspace, type, values);
}
