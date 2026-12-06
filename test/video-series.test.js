import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBilibiliPlayback, readVideoSeries } from '../server/bilibili.js';
import { bilibiliPlayerUrl, parseBilibiliVideo } from '../src/bilibili.js';
import { importCourseLessons, prepareCourseImportEntry } from '../src/courseMaterials.js';
import { upgradeWorkspace } from '../src/library.js';
import { completeLesson, listLessons } from '../src/study.js';

const bvid = 'BV1Up4y1Y76a';
const aid = 969422474;
const episodeLink = page => `https://www.bilibili.com/video/${bvid}/?p=${page}`;
const pages = Array.from({ length: 170 }, (_, index) => ({
  page: index + 1, part: `第 ${index + 1} 集`, duration: 601,
}));
const catalogue = { code: 0, data: { bvid, aid, title: '高数课程', videos: pages.length, pages: pages.toReversed() } };

function sourceDraft(video, series = null) {
  return { video, series, title: '', minutes: '', notes: '', files: [] };
}

test('expands an individual Bilibili episode to all 170 episodes in source order', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.hostname, 'api.bilibili.com');
    assert.equal(url.searchParams.get('bvid'), bvid);
    assert.equal(options.redirect, 'error');
    return Response.json(catalogue);
  });
  const video = `${episodeLink(9)}&share_source=copy_web`;
  const detail = await readVideoSeries(video);
  assert.equal(detail.selectedPage, 9);
  assert.deepEqual(detail.episodes.map(part => part.video), pages.map(part => episodeLink(part.page)));
  assert.equal(detail.episodes[8].minutes, 11);
  const entry = await prepareCourseImportEntry({ ...sourceDraft(video, { data: detail }), notes: '第九集笔记' });
  const workspace = importCourseLessons(upgradeWorkspace(null, 'course-test'), { courseTitle: detail.title, chapterTitle: '选集' }, [entry]);
  const imported = listLessons(workspace.courses[0]).map(({ lesson }) => lesson);
  assert.equal(imported.length, 170);
  assert.equal(imported[8].notes, '第九集笔记');
  assert.equal(imported[0].notes, '');
  assert.equal(imported[169].video, episodeLink(170));
  assert.equal(fetch.mock.callCount(), 1);
});

test('completing a series in the same chapter preserves the previously imported episode and progress', async context => {
  context.mock.method(globalThis, 'fetch', async () => Response.json(catalogue));
  const video = `https://m.bilibili.com/video/av${aid}?p=9&share_medium=android`;
  const single = await prepareCourseImportEntry({ ...sourceDraft(video), title: '函数奇偶性', notes: '已学笔记' });
  const completed = completeLesson(single);
  const workspace = importCourseLessons(upgradeWorkspace(null, 'course-test'), { courseTitle: '高数', chapterTitle: '第一章' }, [completed]);
  const [course] = workspace.courses;
  const detail = await readVideoSeries(episodeLink(9));
  const entry = await prepareCourseImportEntry(sourceDraft(episodeLink(9), { data: detail }));
  const destination = { courseId: course.id, chapterId: course.chapters[0].id };
  const expanded = importCourseLessons(workspace, destination, [entry]);
  const repeated = importCourseLessons(expanded, destination, [entry]);
  const imported = listLessons(repeated.courses[0]).map(({ lesson }) => lesson);
  assert.equal(imported.length, 170);
  assert.equal(imported[0].video, episodeLink(1));
  assert.equal(imported[8].id, single.id);
  assert.equal(imported[8].notes, single.notes);
  assert.equal(imported[8].completedOn, completed.completedOn);
  assert.deepEqual(imported[8].review, completed.review);
});

test('checks short-link redirects and rejects incomplete episode lists', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://b23.tv/allowed') {
      assert.equal(options.redirect, 'manual');
      return new Response(null, { status: 302, headers: { Location: episodeLink(9) } });
    }
    if (url === 'https://b23.tv/rejected') {
      return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:5173/' } });
    }
    assert.equal(url.hostname, 'api.bilibili.com');
    return Response.json(catalogue);
  });
  assert.equal((await readVideoSeries('https://b23.tv/allowed')).selectedPage, 9);
  await assert.rejects(readVideoSeries('https://b23.tv/rejected'), /无法识别/);
  await assert.rejects(readVideoSeries('https://bilibili.com.example.org/video/' + bvid), /有效的 B 站/);
  assert.equal(fetch.mock.callCount(), 3);
  fetch.mock.mockImplementation(async () => Response.json({ ...catalogue, data: { ...catalogue.data, pages: pages.slice(0, 100) } }));
  await assert.rejects(readVideoSeries(episodeLink(9)), /选集不完整/);
});

test('reads public page metadata when the selected episode catalogue API returns 412', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.hostname === 'api.bilibili.com') {
      assert.equal(url.searchParams.get('aid'), String(aid));
      assert.equal(options.headers, undefined);
      return new Response(null, { status: 412 });
    }
    assert.equal(url.hostname, 'www.bilibili.com');
    if (url.pathname === `/video/av${aid}/`) {
      assert.equal(options.redirect, 'manual');
      return new Response(null, { status: 302, headers: { Location: episodeLink(9) } });
    }
    assert.equal(url.pathname, `/video/${bvid}/`);
    const state = JSON.stringify({ videoData: catalogue.data });
    return new Response(`<script>window.__INITIAL_STATE__=${state};(function(){})();</script>`);
  });
  const result = await readVideoSeries(`https://www.bilibili.com/video/av${aid}/?p=9`);
  assert.equal(result.title, catalogue.data.title);
  assert.equal(result.selectedPage, 9);
  assert.equal(result.aid, aid);
  assert.equal(result.episodes.length, 170);
  assert.equal(result.episodes[8].video, episodeLink(9));
  assert.equal(fetch.mock.callCount(), 3);
});

test('opens the correct embedded episode for both saved and shortened video links', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://b23.tv/share') {
      assert.equal(options.redirect, 'manual');
      return new Response(null, { status: 302, headers: { Location: episodeLink(9) } });
    }
    return Response.json(catalogue);
  });
  const { video, source } = await readBilibiliPlayback('https://b23.tv/share');
  assert.equal(video, episodeLink(9));
  assert.equal(source, '');
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(bilibiliPlayerUrl(parseBilibiliVideo(video)), `https://player.bilibili.com/player.html?bvid=${bvid}&p=9&autoplay=0`);
  const legacyVideo = `https://m.bilibili.com/video/av${aid}/?p=170&autoplay=1`;
  assert.equal(bilibiliPlayerUrl(parseBilibiliVideo(legacyVideo)), `https://player.bilibili.com/player.html?aid=${aid}&p=170&autoplay=0`);
  assert.equal(bilibiliPlayerUrl(parseBilibiliVideo('https://example.com/video/' + bvid)), '');
});

test('requests a public MP4 for the selected episode and ignores unavailable or unrelated sources', async context => {
  const mediaUrl = 'https://media.bilivideo.com/course/episode.mp4?deadline=1234';
  let track = { quality: 80, format: 'mp4', durl: [{ url: mediaUrl }] };
  context.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.hostname, 'api.bilibili.com');
    if (url.pathname === '/x/web-interface/view') {
      const pagesWithCid = pages.map(part => ({ ...part, cid: 1000 + part.page }));
      return Response.json({ ...catalogue, data: { ...catalogue.data, pages: pagesWithCid } });
    }
    assert.equal(url.pathname, '/x/player/playurl');
    assert.equal(url.searchParams.get('cid'), '1009');
    assert.equal(url.searchParams.get('qn'), '80');
    return Response.json({ code: 0, data: track });
  });
  assert.deepEqual(await readBilibiliPlayback(episodeLink(9)), { video: episodeLink(9), source: mediaUrl });
  track = { quality: 64, format: 'mp4720', durl: [{ url: 'https://other.example/primary.mp4', backup_url: [mediaUrl] }] };
  assert.equal((await readBilibiliPlayback(episodeLink(9))).source, mediaUrl);
  track = { ...track, durl: [{ url: 'https://bilivideo.com.example.net/video.mp4' }] };
  assert.equal((await readBilibiliPlayback(episodeLink(9))).source, '');
  track = { ...track, quality: 32, durl: [{ url: mediaUrl }] };
  assert.equal((await readBilibiliPlayback(episodeLink(9))).source, '');
});
