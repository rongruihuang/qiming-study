import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteCourse, importCourseLessons, lessonPlayback, prepareImportedLesson } from '../src/courseMaterials.js';
import { upgradeWorkspace } from '../src/library.js';
import { completeLesson, listLessons, listReviews, rememberLesson } from '../src/study.js';
import { decodeBackup, encodeBackup } from '../src/transfer.js';
import { prepareWorkspaceBackup, readWorkspaceBackup } from '../src/workspaceBackup.js';

async function makeLesson() {
  return prepareImportedLesson({
    title: '视频导学', video: 'https://example.com/video', minutes: '12', notes: '我的笔记',
    files: [
      new File(['## 课堂摘要\n\n要点一'], '笔记.md', { type: 'text/markdown' }),
      new File([Uint8Array.of(1, 2, 3)], '现场.png', { type: 'image/png' }),
      new File([Uint8Array.of(4, 5, 6)], '课程.mp4', { type: 'video/mp4' }),
    ],
  });
}

test('imports lessons with file notes, links and local media into a new or existing course', async () => {
  const workspace = upgradeWorkspace(null, 'course-test');
  const lesson = await makeLesson();
  assert.equal(lesson.video, 'https://example.com/video');
  assert.equal(lesson.minutes, 12);
  assert.match(lesson.notes, /我的笔记[\s\S]*课堂摘要/);
  assert.deepEqual(lesson.attachments.map(asset => asset.kind), ['image', 'video']);
  const imported = importCourseLessons(workspace, { courseTitle: '物理', chapterTitle: '运动' }, [lesson]);
  const [course] = imported.courses;
  assert.equal(imported.activeCourseId, course.id);
  assert.equal(listLessons(course)[0].lesson.id, lesson.id);
  const next = await makeLesson();
  const appended = importCourseLessons(imported, { courseId: course.id, chapterId: course.chapters[0].id }, [next]);
  assert.deepEqual(listLessons(appended.courses[0]).map(entry => entry.lesson.id), [lesson.id, next.id]);
  assert.throws(() => importCourseLessons(imported, { courseId: 'deleted' }, [next]), /目标已变更/);
  await assert.rejects(prepareImportedLesson({
    title: '含 HTML', video: '', notes: '', files: [new File(['<script>'], 'unsafe.svg')],
  }), /格式暂不支持/);
});

test('uses YouTube embeds for video and playlist links', () => {
  const cases = [
    ['https://www.youtube.com/watch?v=M7lc1UVf-VE', 'https://www.youtube.com/embed/M7lc1UVf-VE?playsinline=1'],
    ['https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PLC77007E23FF423C6&index=2',
      'https://www.youtube.com/embed/M7lc1UVf-VE?listType=playlist&list=PLC77007E23FF423C6&playsinline=1'],
    ['https://youtu.be/M7lc1UVf-VE?si=share&t=1m30s', 'https://www.youtube.com/embed/M7lc1UVf-VE?playsinline=1&start=90'],
    ['https://m.youtube.com/shorts/M7lc1UVf-VE', 'https://www.youtube.com/embed/M7lc1UVf-VE?playsinline=1'],
    ['https://www.youtube-nocookie.com/embed/M7lc1UVf-VE', 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?playsinline=1'],
    ['https://www.youtube.com/playlist?list=PLC77007E23FF423C6',
      'https://www.youtube.com/embed?listType=playlist&list=PLC77007E23FF423C6&playsinline=1'],
    ['https://www.youtube.com/embed?listType=playlist&list=PLC77007E23FF423C6',
      'https://www.youtube.com/embed?listType=playlist&list=PLC77007E23FF423C6&playsinline=1'],
  ];
  for (const [video, embedUrl] of cases) {
    assert.equal(lessonPlayback({ video })?.embedUrl, embedUrl, video);
  }
});

test('uses Vimeo embeds for shared videos, keeping access hashes and start times', () => {
  const cases = [
    ['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'],
    ['https://vimeo.com/76979871/5e2d1c1e6d?share=copy#t=1m2s', 'https://player.vimeo.com/video/76979871?h=5e2d1c1e6d#t=1m2s'],
    ['https://player.vimeo.com/video/76979871?h=5e2d1c1e6d&autoplay=1',
      'https://player.vimeo.com/video/76979871?h=5e2d1c1e6d'],
    ['https://vimeo.com/channels/staffpicks/76979871', 'https://player.vimeo.com/video/76979871'],
    ['https://vimeo.com/groups/animation/videos/76979871', 'https://player.vimeo.com/video/76979871'],
    ['https://vimeo.com/album/12345/video/76979871', 'https://player.vimeo.com/video/76979871'],
    ['https://vimeo.com/showcase/12345/video/76979871', 'https://player.vimeo.com/video/76979871'],
  ];
  for (const [video, embedUrl] of cases) {
    assert.equal(lessonPlayback({ video })?.embedUrl, embedUrl, video);
  }
});

test('recognizes a copied YouTube videoseries embed as a playlist', () => {
  for (const host of ['www.youtube.com', 'www.youtube-nocookie.com']) {
    const url = `https://${host}/embed/videoseries?list=PLC77007E23FF423C6`;
    assert.equal(lessonPlayback({ video: url })?.embedUrl,
      `https://${host}/embed?listType=playlist&list=PLC77007E23FF423C6&playsinline=1`);
  }
});

test('keeps unrelated and malformed webpages as external links', () => {
  for (const video of [
    'https://youtube.com.example.org/watch?v=M7lc1UVf-VE',
    'https://www.youtube.com@elsewhere.example/watch?v=M7lc1UVf-VE',
    'https://www.youtube.com:8443/watch?v=M7lc1UVf-VE',
    'https://www.youtube.com/watch?v=M7lc1UVf-VE%2Fbad&list=PLABC123',
    'https://www.youtube.com/@example?list=PLABC123',
    'https://youtu.be/playlist?list=PLABC123',
    'https://player.vimeo.com.evil.example/video/76979871',
    'https://vimeo.com/showcase/12345',
    'https://vimeo.com/76979871?share=copy&h=invalid%2Fhash',
    'https://v.qq.com/x/page/example.html',
  ]) assert.equal(lessonPlayback({ video }), null, video);
});

test('an explicitly selected media file takes priority over the platform player', () => {
  const video = 'https://youtu.be/M7lc1UVf-VE';
  const url = 'https://example.com/lesson.webm';
  assert.deepEqual(lessonPlayback({ video, playbackSource: { url } }), { key: `url:${url}`, url });
});

test('deleting a course updates the active selection and course reviews', async () => {
  const blank = upgradeWorkspace(null, 'course-test');
  const a = importCourseLessons(blank, { courseTitle: '课程甲', chapterTitle: '第一章' }, [await makeLesson()]);
  const completed = completeLesson(await makeLesson(), new Date(2026, 10, 24));
  const both = importCourseLessons(a, { courseTitle: '课程乙', chapterTitle: '第一章' }, [completed]);
  assert.equal(listReviews(both).length, 1);
  const opened = rememberLesson(both, both.activeCourseId, completed.id);
  assert.deepEqual(deleteCourse(opened, a.activeCourseId).lastLesson, opened.lastLesson);
  const removed = deleteCourse(opened, both.activeCourseId);
  assert.deepEqual(removed.courses, a.courses);
  assert.equal(removed.activeCourseId, a.activeCourseId);
  assert.equal(listReviews(removed).length, 0);
  assert.equal(removed.lastLesson, null);
  assert.deepEqual(deleteCourse(removed, removed.activeCourseId).courses, []);
  assert.equal(deleteCourse(removed, removed.activeCourseId).activeCourseId, null);
});

test('course attachment backup round-trips through ZIP and accepts legacy JSON', async () => {
  const blank = upgradeWorkspace(null, 'course-test');
  const lesson = await makeLesson();
  const originalAttachments = lesson.attachments;
  const [image, { blob: videoBlob, ...video }] = originalAttachments;
  lesson.attachments = [image, { ...video, bytes: await videoBlob.arrayBuffer() }];
  lesson.playbackSource = { attachmentId: lesson.attachments.find(item => item.kind === 'video').id };
  lesson.playbackPosition = { sourceKey: `attachment:${lesson.playbackSource.attachmentId}`, seconds: 9, updatedAt: 1800000000000 };
  const imported = importCourseLessons(blank, { courseTitle: '物理', chapterTitle: '运动' }, [lesson]);
  const workspace = rememberLesson(imported, imported.activeCourseId, lesson.id);
  const { extension, data } = await prepareWorkspaceBackup(workspace);
  assert.equal(extension, 'zip');
  const restored = await readWorkspaceBackup(new File([data], '备份.zip', { type: 'application/zip' }));
  assert.deepEqual(restored.lastLesson, workspace.lastLesson);
  const [{ lesson: recovered }] = listLessons(restored.courses[0]);
  assert.equal(recovered.notes, lesson.notes);
  assert.deepEqual(recovered.playbackSource, lesson.playbackSource);
  assert.deepEqual(recovered.playbackPosition, lesson.playbackPosition);
  for (const [index, attachment] of recovered.attachments.entries()) {
    const original = originalAttachments[index];
    assert.equal(attachment.name, original.name);
    assert.equal(attachment.blob.type, original.blob.type);
    assert.deepEqual(await attachment.blob.bytes(), await original.blob.bytes());
  }
  assert.throws(() => decodeBackup(encodeBackup(workspace)), /无效记录/);
  const standard = await prepareWorkspaceBackup(blank);
  assert.equal(standard.extension, 'json');
  assert.deepEqual(await readWorkspaceBackup(new File([standard.data], '备份.json')), blank);
});

test('JSON backups round-trip imported lessons without file attachments', async () => {
  const blank = upgradeWorkspace(null, 'course-test');
  const lesson = await prepareImportedLesson({
    title: '纯笔记小节', video: '', minutes: '', notes: '这是没有附件的笔记', files: [],
  });
  const workspace = importCourseLessons(blank, { courseTitle: '物理', chapterTitle: '运动' }, [lesson]);
  assert.deepEqual(lesson.attachments, []);
  // Files already exported by 1.0 can explicitly store an empty list.
  assert.deepEqual(decodeBackup(encodeBackup(workspace)), workspace);
  const { extension, data } = await prepareWorkspaceBackup(workspace);
  assert.equal(extension, 'json');
  assert.deepEqual(await readWorkspaceBackup(new File([data], '备份.json')), workspace);
  const invalidExport = { ...workspace, activeCourseId: 'missing-course' };
  await assert.rejects(prepareWorkspaceBackup(invalidExport), /无效记录/);
});
