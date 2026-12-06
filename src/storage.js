import { findLesson, makeId, STORAGE_KEY } from './study.js';
import { LOCAL_PROFILE, noteContent, sameNoteContent, upgradeWorkspace } from './library.js';
import { database } from './storageDatabase.js';
import { applyEdit } from './workspaceEdits.js';

const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('qiming-workspaces') : null;

export class WorkspaceEditConflict extends Error {
  constructor(workspace) {
    super('学习记录已更新，请核对后重试。');
    this.workspace = workspace;
  }
}

export function subscribeWorkspace(listener, profileId = LOCAL_PROFILE) {
  const handler = event => {
    if (event.data === profileId) listener();
  };
  channel?.addEventListener('message', handler);
  return () => channel?.removeEventListener('message', handler);
}

function readLegacy(profileId) {
  if (profileId !== LOCAL_PROFILE) return null;
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
}

const editPrefix = profileId => `qiming-workspace-edit:${encodeURIComponent(profileId)}:`;
// Array keys keep recovery points separate from string profile IDs without a schema upgrade.
const restorePointKey = profileId => ['before-restore', profileId];

function pendingEdits(profileId) {
  let storage;
  try { storage = localStorage; } catch { return []; }
  const prefix = editPrefix(profileId);
  const edits = [];
  for (const key of Object.keys(storage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const edit = JSON.parse(storage.getItem(key));
      if (Number.isFinite(edit?.queuedAt) && Number.isFinite(edit.savedAt)) edits.push({ ...edit, key });
    } catch { /* Ignore an unreadable journal entry. */ }
  }
  return edits.sort((first, second) => first.queuedAt - second.queuedAt || first.key.localeCompare(second.key));
}

function clearEdit(key) {
  try { localStorage.removeItem(key); } catch { /* An applied entry is safe to replay. */ }
}

async function transact(profileId, change, operation = 'update') {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite');
    const store = transaction.objectStore('workspaces');
    const pointKey = restorePointKey(profileId);
    const point = operation === 'restore' ? store.get(pointKey) : null;
    const request = store.get(profileId);
    let next;
    let failure;
    let pending = [];
    let changed = false;
    request.onsuccess = () => {
      try {
        const stored = request.result;
        // Record journal IDs in the same transaction as the edits so recovery cannot apply them twice.
        const { appliedEditIds = [], ...workspace } = stored || upgradeWorkspace(readLegacy(profileId), profileId);
        const applied = new Set(Array.isArray(appliedEditIds) ? appliedEditIds : []);
        pending = pendingEdits(profileId);
        let current = workspace;
        for (const edit of pending) {
          if (!applied.has(edit.key)) current = applyEdit(current, edit);
        }
        const revised = point ? point.result?.workspace : (change ? change(current) : current);
        if (!revised) throw new Error('没有可用的恢复点。');
        next = revised === current ? current : { ...revised, profileId };
        changed = current !== workspace || revised !== current;
        if (operation !== 'update') store.put({ profileId: pointKey, workspace: current });
        if (!stored || changed) {
          store.put(pending.length ? { ...next, appliedEditIds: pending.map(edit => edit.key) } : next);
        }
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => {
      for (const { key } of pending) clearEdit(key);
      if (changed) channel?.postMessage(profileId);
      resolve(next);
    };
    transaction.onabort = () => reject(failure || transaction.error || new Error('保存失败。'));
    transaction.onerror = () => reject(failure || transaction.error || new Error('保存失败。'));
  });
}

export function loadProfile(profileId = LOCAL_PROFILE) {
  return transact(profileId);
}

export function commitProfile(change, profileId = LOCAL_PROFILE) {
  return transact(profileId, change);
}

export function replaceProfile(incoming, profileId = LOCAL_PROFILE) {
  const { appliedEditIds: _discard, ...workspace } = incoming;
  return transact(profileId, () => workspace, 'replace');
}

export function restoreProfilePoint(profileId = LOCAL_PROFILE) {
  return transact(profileId, null, 'restore');
}

export async function hasProfileRestorePoint(profileId = LOCAL_PROFILE) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction('workspaces').objectStore('workspaces').getKey(restorePointKey(profileId));
    request.onsuccess = () => resolve(request.result !== undefined);
    request.onerror = () => reject(request.error);
  });
}

async function saveEdit(edit, profileId) {
  const key = editPrefix(profileId) + makeId();
  const draft = { ...edit, savedAt: Date.now(), queuedAt: performance.timeOrigin + performance.now() };
  // A reload can abort IndexedDB before it commits. Save enough to replay the edit synchronously.
  try {
    localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // IndexedDB can still work when the browser's synchronous journal is full or blocked.
    return commitProfile(current => applyEdit(current, draft), profileId);
  }
  try {
    return await loadProfile(profileId);
  } catch (error) {
    clearEdit(key);
    throw error;
  }
}

export async function saveNote(id, values, profileId = LOCAL_PROFILE, base, createId) {
  const noteId = id || createId || makeId();
  const expected = base ? noteContent(base) : undefined;
  const next = await saveEdit({ kind: 'note', id: noteId, creating: !id, values, expected }, profileId);
  if ((expected || createId) && !sameNoteContent(next.notes.find(note => note.id === noteId), values)) {
    throw new WorkspaceEditConflict(next);
  }
  return next;
}

export async function saveLessonEdit({ course, chapter, lesson }, edit, profileId = LOCAL_PROFILE) {
  const next = await saveEdit({ ...edit, courseId: course.id, chapterId: chapter.id, lessonId: lesson.id }, profileId);
  if (edit.kind === 'lessonNotes'
    && findLesson(next.courses, lesson.id, course.id, chapter.id)?.lesson.notes !== edit.notes) {
    throw new WorkspaceEditConflict(next);
  }
  return next;
}

export async function saveReviewSubmission(round, itemId, values, draftVersion, profileId = LOCAL_PROFILE) {
  const submissionId = makeId();
  const next = await saveEdit({
    kind: 'reviewSubmission', type: round.type, roundId: round.id, itemId, submissionId, values, draftVersion,
  }, profileId);
  const updated = next.reviewRounds?.find(record => record.id === round.id);
  return { workspace: next, recorded: updated?.lastSubmissionId === submissionId };
}
