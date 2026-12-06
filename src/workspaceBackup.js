import { decodeBackup, encodeBackup, isBackupWorkspace } from './transfer.js';
import { readAttachmentBlob } from './courseMaterials.js';
import { attachmentData } from './storageDatabase.js';

const MANIFEST = 'workspace.json';
const MANIFEST_LIMIT = 100_000_000;

export class BackupExportError extends Error {}

function mapAttachments(workspace, transform) {
  return {
    ...workspace,
    courses: workspace.courses.map(course => ({
      ...course,
      chapters: course.chapters.map(chapter => ({
        ...chapter,
        lessons: chapter.lessons.map(lesson => lesson.attachments?.length
          ? { ...lesson, attachments: lesson.attachments.map(transform) }
          : lesson),
      })),
    })),
  };
}

export async function prepareWorkspaceBackup(workspace) {
  const attachments = workspace.courses.flatMap(course => course.chapters.flatMap(chapter =>
    chapter.lessons.flatMap(lesson => lesson.attachments || [])));
  const blobs = new Map();
  for (const attachment of attachments) blobs.set(attachment, await readAttachmentBlob(attachment));
  const stored = [];
  const manifest = mapAttachments(workspace, source => {
    const { blob: original, bytes, remoteId, ...attachment } = source;
    const blob = blobs.get(source);
    if (!blob?.size) throw new BackupExportError('课程附件缺失或为空，无法导出完整备份。');
    const path = `attachments/${stored.length}`;
    stored.push({ path, blob });
    return { ...attachment, path, size: blob.size };
  });
  if (!isBackupWorkspace(manifest, stored.length > 0)) {
    throw new BackupExportError('学习空间含无效记录，无法生成可恢复的备份。');
  }
  const json = new Blob([encodeBackup(manifest)], { type: 'application/json' });
  if (json.size > MANIFEST_LIMIT) throw new BackupExportError('备份中的学习记录超过 100 MB，无法生成可恢复的备份。');
  if (!stored.length) return { extension: 'json', data: json };
  const { BlobReader, BlobWriter, ZipWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'), { level: 0, useWebWorkers: false });
  await writer.add(MANIFEST, new BlobReader(json));
  for (const { path, blob } of stored) await writer.add(path, new BlobReader(blob));
  return { extension: 'zip', data: await writer.close() };
}

export async function readWorkspaceBackup(file) {
  if (!/\.zip$/i.test(file.name)) {
    if (file.size > MANIFEST_LIMIT) throw new Error('JSON 备份超过 100 MB。');
    return decodeBackup(await file.text());
  }
  const { BlobReader, BlobWriter, TextWriter, ZipReader } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false, checkSignature: true });
  try {
    const entries = new Map();
    for (const entry of await reader.getEntries()) {
      if (entry.directory) continue;
      if (entries.has(entry.filename)) throw new Error('备份中存在重复文件。');
      entries.set(entry.filename, entry);
    }
    const json = entries.get(MANIFEST);
    if (!json || json.encrypted || json.compressionMethod !== 0 || json.uncompressedSize > MANIFEST_LIMIT) {
      throw new Error('ZIP 中的工作台记录缺失或格式无效。');
    }
    const workspace = decodeBackup(await json.getData(new TextWriter()), { archive: true });
    const attachments = workspace.courses.flatMap(course => course.chapters.flatMap(chapter =>
      chapter.lessons.flatMap(lesson => lesson.attachments || [])
    ));
    const recovered = new Map();
    for (const { path, size, mime } of attachments) {
      const entry = entries.get(path);
      if (!entry || entry.encrypted || entry.compressionMethod !== 0 || entry.uncompressedSize !== size || recovered.has(path)) {
        throw new Error('ZIP 中包含缺失或损坏的课程附件。');
      }
      const blob = await entry.getData(new BlobWriter(mime));
      if (blob.size !== size) throw new Error('课程附件的大小与备份记录不一致。');
      recovered.set(path, await attachmentData(blob));
    }
    return mapAttachments(workspace, ({ path, size: _size, remoteId: _remoteId, ...attachment }) => ({
      ...attachment, ...recovered.get(path),
    }));
  } catch (error) {
    const message = error.message || '';
    if (/[\u4e00-\u9fff]/.test(message)) throw error;
    throw new Error('无法打开 ZIP 备份，请检查文件是否完整。');
  } finally {
    await reader.close();
  }
}
