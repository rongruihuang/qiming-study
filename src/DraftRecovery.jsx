import React, { useEffect, useRef, useState } from 'react';
import { makeId } from './study.js';
import { Button } from './ui.jsx';

const PREFIX = 'qiming-local-draft:v1:';
const CHANGED = 'qiming-local-drafts-changed';
const prefixFor = (kind, target) => `${PREFIX}${kind}:${target === undefined ? '' : encodeURIComponent(JSON.stringify(target)) + ':'}`;
const keyFor = ({ kind, target, id }) => prefixFor(kind, target) + id;
const previewDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function validData({ kind, target, data }) {
  if (kind === 'note') {
    const { fields, base } = data;
    return (target === null || typeof target === 'string')
      && fields && ['title', 'body', 'subject', 'tags'].every(key => typeof fields[key] === 'string')
      && (base === null || (base?.id === target && ['title', 'body', 'subject'].every(key => typeof base[key] === 'string')
        && Array.isArray(base.tags) && base.tags.every(tag => typeof tag === 'string')));
  }
  if (typeof target !== 'string' || typeof data.text !== 'string') return false;
  if (kind === 'lesson') return typeof data.base === 'string';
  return kind === 'question' && typeof data.base?.draft === 'string'
    && Number.isSafeInteger(data.base.attemptCount) && data.base.attemptCount >= 0;
}

function readDraft(key) {
  try {
    const record = JSON.parse(localStorage.getItem(key));
    if (record?.data && typeof record.id === 'string' && typeof record.revision === 'string'
      && Number.isFinite(record.updatedAt) && Number.isFinite(new Date(record.updatedAt).getTime())
      && keyFor(record) === key && validData(record)) return record;
  } catch { /* The browser may block access or have an unreadable draft. */ }
  return null;
}

function listDrafts(kind, target) {
  if (!kind) return [];
  try {
    return Object.keys(localStorage)
      .filter(key => key.startsWith(prefixFor(kind, target)))
      .map(readDraft)
      .filter(Boolean)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch { return []; }
}

function publish(kind) {
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: kind }));
}

function removeDraft(record) {
  const key = keyFor(record);
  const latest = readDraft(key);
  if (!latest || latest.revision !== record.revision) return false;
  try {
    localStorage.removeItem(key);
    publish(record.kind);
    return true;
  } catch { return false; }
}

export function useStoredDrafts(kind, target) {
  const [records, setRecords] = useState(() => listDrafts(kind, target));
  useEffect(() => {
    if (!kind) return;
    const refresh = () => setRecords(listDrafts(kind, target));
    const change = event => {
      if (event.detail === kind || event.key === null || event.key?.startsWith(prefixFor(kind, target))) refresh();
    };
    refresh();
    window.addEventListener('storage', change);
    window.addEventListener(CHANGED, change);
    return () => {
      window.removeEventListener('storage', change);
      window.removeEventListener(CHANGED, change);
    };
  }, [kind, target]);
  return records;
}

export function useEditorDraft(kind, target, restored = null) {
  const active = useRef(restored);
  const stored = useRef(restored);
  const source = useRef(restored);
  const writer = useRef(null);
  const [record, setRecord] = useState(restored);
  const [unavailable, setUnavailable] = useState(false);

  function restoreDraft(next) {
    active.current = next;
    stored.current = next;
    source.current = next;
    writer.current = null;
    setRecord(next);
    setUnavailable(false);
  }

  function setDraft(value) {
    const data = typeof value === 'function' ? value(active.current?.data ?? null) : value;
    if (data === null) {
      if (stored.current) removeDraft(stored.current);
      if (source.current && source.current.id !== stored.current?.id) removeDraft(source.current);
      restoreDraft(null);
      return;
    }
    if (data === active.current?.data) return;
    // A recovered draft gets a fresh slot on edit, so two tabs never write into the same slot.
    writer.current ??= makeId();
    const next = { kind, target, id: writer.current, revision: makeId(), data, updatedAt: Date.now() };
    active.current = next;
    setRecord(next);
    try {
      localStorage.setItem(keyFor(next), JSON.stringify(next));
      stored.current = next;
      setUnavailable(false);
    } catch { setUnavailable(true); }
  }

  return { record, draft: record?.data ?? null, setDraft, restoreDraft, unavailable };
}

export function DraftRecovery({ records, onRestore }) {
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState('');
  if (!records.length && !notice) return null;

  return <details className="recall-notes draft-recovery">
    <summary>恢复未保存草稿（{records.length}）</summary>
    {records.map(record => {
      const { fields, text } = record.data;
      const preview = fields ? (fields.title.trim() || fields.body.trim()) : text.trim();
      const confirming = pending?.id === record.id && pending.revision === record.revision;
      return <div className="draft-recovery-row" key={record.id}>
        <span>{preview.slice(0, 100) || '空白草稿'}</span>
        <small>{previewDate.format(record.updatedAt)}</small>
        <div className="study-actions">
          <Button variant="secondary" className="button-compact" onClick={() => {
            const latest = readDraft(keyFor(record));
            if (latest) onRestore(latest);
            else setNotice('这份草稿已处理，请重新选择。');
          }}>恢复草稿</Button>
          {confirming ? <Button variant="danger" className="button-compact" onClick={() => {
            setPending(null);
            setNotice(removeDraft(record) ? '' : '草稿已更新或无法移除，请重试。');
          }}>确认丢弃</Button> : <Button variant="quiet" className="button-compact" onClick={() => setPending(record)}>丢弃草稿</Button>}
        </div>
      </div>;
    })}
    {notice && <p className="inline-error" role="alert">{notice}</p>}
  </details>;
}

export function DraftStorageNotice({ unavailable }) {
  return unavailable && <p className="inline-error" role="alert">无法保存恢复草稿。请在离开此页前保存学习记录。</p>;
}
