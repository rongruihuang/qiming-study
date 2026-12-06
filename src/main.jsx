import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Asterisk, BookOpen, CalendarCheck, CircleHelp, Database, FileText, History, Layers3, Menu, Settings, Sparkles, Sun, Upload, X } from 'lucide-react';
import { TodayPage } from './TodayPage.jsx';
import { deleteCourse, importCourseLessons, lessonPlayback } from './courseMaterials.js';
import { Button, EditDialog, Empty, PageHeading } from './ui.jsx';
import { addAssistantRecords } from './assistantRecords.js';
import { loadProfile, commitProfile, replaceProfile, restoreProfilePoint, saveLessonEdit, saveNote, saveReviewSubmission, subscribeWorkspace, WorkspaceEditConflict } from './storage.js';
import { newEntity, sameQuestionDraft } from './library.js';
import { resolveLessonRef } from './lessonLinks.js';
import { openReviewRound, recordQuestionAttempt, reviewRoundHref } from './reviewRounds.js';
import { addImported, restoreWorkspace, summarizeWorkspaceMerge } from './transfer.js';
import {
  findLesson, formatDate, listReviews, localDate,
  makeId, moveItem, newLesson, rememberLesson, submitReview,
  updateChapter, updateCourse, updateLesson,
} from './study.js';
import './styles.css';

const lazyPage = (load, name) => lazy(async () => ({ default: (await load())[name] }));
const coursePages = () => import('./pages.jsx');
const workspacePages = () => import('./WorkspacePages.jsx');
const CoursesPage = lazyPage(coursePages, 'CoursesPage');
const LessonPage = lazyPage(coursePages, 'LessonPage');
const ReviewPage = lazyPage(coursePages, 'ReviewPage');
const ReviewsPage = lazyPage(coursePages, 'ReviewsPage');
const PlanPage = lazyPage(workspacePages, 'PlanPage');
const SettingsPage = lazyPage(workspacePages, 'SettingsPage');
const CourseImportPage = lazyPage(() => import('./CourseManagement.jsx'), 'CourseImportPage');
const LibraryPage = lazyPage(() => import('./LibraryPage.jsx'), 'LibraryPage');
const ImportPage = lazyPage(() => import('./ImportPage.jsx'), 'ImportPage');
const AssistantPage = lazyPage(() => import('./Assistant.jsx'), 'AssistantPage');

const navItems = [
  { label: '今日学习', route: '/', icon: Sun },
  { label: '闪卡', route: '/cards', icon: Layers3 },
  { label: '知识库', route: '/notes', icon: FileText },
  { label: '刷题', route: '/questions', icon: CircleHelp },
  { label: '学习计划', route: '/plan', icon: CalendarCheck },
  { label: '课程目录', route: '/courses', icon: BookOpen },
  { label: '课程复习', route: '/reviews', icon: History },
  { label: '导入资料', route: '/import', icon: Upload },
  { label: 'AI 学习助教', route: '/assistant', icon: Sparkles },
  { label: '设置', route: '/settings', icon: Settings },
];

function currentRoute() {
  return window.location.hash.slice(1) || '/';
}

function Sidebar({ section }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <aside className="sidebar">
      <a href="#/" className="brand" aria-label="启明学习工作台首页">
        <span className="brand-mark"><Asterisk size={31} strokeWidth={2.15} aria-hidden="true" /></span>
        <span className="brand-copy"><strong>启明</strong><small>学习工作台</small></span>
      </a>
      <Button variant="secondary" className="mobile-menu" aria-expanded={expanded} aria-controls="workbench-navigation" onClick={() => setExpanded(value => !value)}>
        <Menu size={19} aria-hidden="true" /> 菜单
      </Button>
      <nav id="workbench-navigation" className={`main-nav ${expanded ? 'is-expanded' : ''}`} aria-label="主导航">
        {navItems.map(({ label, route, icon: Icon }) => (
          <a key={route} href={`#${route}`} className={section === route ? 'active' : ''} aria-current={section === route ? 'page' : undefined} onClick={() => setExpanded(false)}>
            <Icon size={20} strokeWidth={1.8} aria-hidden="true" /> <span>{label}</span>
          </a>
        ))}
      </nav>
      <div className="sidebar-footer"><Database size={17} aria-hidden="true" /><div><strong>本地学习空间</strong><span>数据保存在当前浏览器</span></div></div>
    </aside>
  );
}

function RouteFocus({ main, route, lastRoute }) {
  useEffect(() => {
    const heading = main.current?.querySelector('h1');
    document.title = heading ? `${heading.textContent} · 启明` : '启明 · 学习工作台';
    const target = main.current?.querySelector('[data-route-focus], [data-note-source]');
    if (target) {
      target.focus();
    } else if (lastRoute.current !== route) {
      window.scrollTo(0, 0);
      heading?.focus({ preventScroll: true });
    }
    lastRoute.current = route;
  }, [main, route, lastRoute]);
  return null;
}

class RouteBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return <>
      <PageHeading title="无法打开此页面" guide="pageError" />
      <div className="panel"><Empty icon={CircleHelp} title="页面加载失败" action={
        <Button onClick={() => window.location.reload()}>重新加载</Button>
      }>请刷新页面，或检查应用文件是否完整。</Empty></div>
    </>;
  }
}

function App({ initial }) {
  const [workspace, setWorkspace] = useState(initial);
  const [route, setRoute] = useState(currentRoute);
  const [today, setToday] = useState(localDate);
  const [transferDraft, setTransferDraft] = useState(null);
  const [assistantDraft, setAssistantDraft] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [editor, setEditor] = useState(null);
  const main = useRef(null);
  const lastRoute = useRef(route);
  const [path] = route.split('?', 1);
  const search = route.slice(path.length);
  const [, kind, lessonId] = path.split('/');
  const query = new URLSearchParams(search);
  let entry = null;
  if (kind === 'lesson' && !lessonId && query.has('lessonId') && query.has('courseId') && query.has('chapterId')) {
    entry = findLesson(workspace.courses, query.get('lessonId'), query.get('courseId'), query.get('chapterId'));
  } else if (kind === 'lesson' || kind === 'review') {
    entry = findLesson(workspace.courses, lessonId);
  }
  const openedCourseId = kind === 'lesson' ? entry?.course.id : undefined;
  const openedLessonId = kind === 'lesson' ? entry?.lesson.id : undefined;

  useEffect(() => {
    const onHashChange = () => {
      const next = currentRoute();
      setRoute(next);
      if (next !== '/reviews') setFeedback('');
      if (next !== '/import') setTransferDraft(null);
      if (next !== '/assistant') setAssistantDraft(null);
    };
    const refresh = () => loadProfile().then(setWorkspace).catch(() => {});
    const onFocus = () => { setToday(localDate()); void refresh(); };
    const unsubscribe = subscribeWorkspace(refresh);
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(() => { if (!document.hidden) onFocus(); }, 15000);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('focus', onFocus);
      unsubscribe();
      window.clearInterval(timer);
    };
  }, []);

  const save = useCallback(async persist => {
    try {
      const next = await persist();
      setWorkspace(next);
      setError('');
      return true;
    } catch (failure) {
      if (failure instanceof WorkspaceEditConflict) setWorkspace(failure.workspace);
      setError(failure.message || '保存失败，请检查浏览器的存储权限和剩余空间。');
      return false;
    }
  }, []);
  const commit = useCallback(change => save(() => commitProfile(change)), [save]);

  useEffect(() => {
    if (openedCourseId && openedLessonId) {
      void commit(current => rememberLesson(current, openedCourseId, openedLessonId));
    }
  }, [commit, openedCourseId, openedLessonId]);

  function commitChecked(change) {
    return save(async () => {
      let conflicted = false;
      const next = await commitProfile(current => {
        const updated = change(current);
        conflicted = updated === null;
        return updated ?? current;
      });
      if (conflicted) throw new WorkspaceEditConflict(next);
      return next;
    });
  }

  function changeLesson({ course, chapter, lesson }, update, expectedNotes) {
    return commitChecked(current => {
      const saved = findLesson(current.courses, lesson.id, course.id, chapter.id)?.lesson;
      if (!saved || (expectedNotes !== undefined && saved.notes !== expectedNotes)) return null;
      const updated = update(saved);
      return updated === saved ? current : updateLesson(current, course.id, chapter.id, lesson.id, () => updated);
    });
  }

  function updateEntity(current, type, id, change) {
    return { ...current, [type]: current[type].map(item => item.id === id ? change(item) : item) };
  }

  function openCardImport(source, subject, lesson) {
    setTransferDraft({ id: makeId(), source, subject, type: 'cards', lesson });
    window.location.hash = '/import';
  }

  const actions = {
    saveEntity(type, id, values, base, createId) {
      if (type === 'notes') return save(() => saveNote(id, values, undefined, base, createId));
      return commit(current => id
        ? updateEntity(current, type, id, item => ({ ...item, ...values, updatedOn: localDate() }))
        : { ...current, [type]: [...current[type], newEntity(type, values)] });
    },
    removeEntity: (type, id) => commit(current => ({ ...current, [type]: current[type].filter(item => item.id !== id) })),
    async startReviewRound(options) {
      const requestRoute = currentRoute();
      let round;
      const saved = await commit(current => {
        const result = openReviewRound(current, options);
        round = result.round;
        return result.workspace;
      });
      if (saved && round && currentRoute() === requestRoute) window.location.hash = reviewRoundHref(round);
      return saved && Boolean(round);
    },
    async submitReviewRound(round, itemId, values, draftVersion) {
      let recorded;
      const saved = await save(async () => {
        const result = await saveReviewSubmission(round, itemId, values, draftVersion);
        recorded = result.recorded;
        return result.workspace;
      });
      return saved ? (recorded ? 'recorded' : 'skipped') : null;
    },
    async recordQuestion(id, values, draftVersion) {
      let recorded = false;
      const saved = await commit(current => {
        const question = current.questions.find(item => item.id === id);
        if (!question) return current;
        recorded = true;
        return recordQuestionAttempt(current, question, values, draftVersion, new Date());
      });
      return saved ? (recorded ? 'recorded' : 'skipped') : null;
    },
    saveDraft: (id, draft, version) => commitChecked(current => {
      const question = current.questions.find(item => item.id === id);
      if (!question) return null;
      if (question.draft === draft) return current;
      if (!sameQuestionDraft(question, version)) return null;
      return updateEntity(current, 'questions', id, item => ({ ...item, draft }));
    }),
    toggleTask: id => commit(current => updateEntity(current, 'tasks', id, item => ({
      ...item, completedOn: item.completedOn ? null : localDate(), updatedOn: localDate(),
    }))),
    checkIn: () => commit(current => ({ ...current, checkIns: [...new Set([...current.checkIns, localDate()])].sort() })),
    saveSettings: settings => commit(current => ({ ...current, settings: { ...current.settings, ...settings } })),
    async restore(incoming, mode) {
      if (mode === 'replace') return await save(() => replaceProfile(incoming)) ? {} : null;
      let summary;
      const saved = await commit(current => {
        const merged = restoreWorkspace(current, incoming, mode);
        summary = summarizeWorkspaceMerge(current, incoming, merged);
        return merged;
      });
      return saved ? { summary } : null;
    },
    restorePrevious: () => save(() => restoreProfilePoint()),
    async importRecords(type, items, lesson) {
      let summary;
      const ok = await commit(current => {
        const linked = resolveLessonRef(current.courses, lesson);
        const values = linked ? items.map(item => ({ ...item, lessonSources: [lesson] })) : items;
        const result = addImported(current, type, values);
        summary = { count: result.count, linked: result.linked, lessonLinked: Boolean(linked) };
        return result.workspace;
      });
      return ok ? summary : null;
    },
    async saveAssistantRecords(type, items, meta) {
      let summary;
      // Validate before the transaction so the UI can display the actual error.
      addAssistantRecords(workspace, type, items, meta);
      const saved = await commit(current => {
        const result = addAssistantRecords(current, type, items, meta);
        summary = { count: result.count, linked: result.linked };
        return result.workspace;
      });
      return saved ? summary : null;
    },
    openCardImport,
    transferFromNote: item => openCardImport(`# ${item.title}\n\n${item.body}`, item.subject),
    assist(material, action, context = {}) {
      setAssistantDraft({ id: makeId(), material, action, ...context });
      window.location.hash = '/assistant';
    },
    selectCourse: id => commit(current => current.courses.some(item => item.id === id)
      ? { ...current, activeCourseId: id } : current),
    deleteCourse: id => commit(current => deleteCourse(current, id)),
    async importCourse(destination, entries) {
      const saved = await commit(current => importCourseLessons(current, destination, entries));
      if (saved) window.location.hash = '/courses';
      return saved;
    },
    editCourse(item, openOnSave = false) {
      setEditor({
        kind: '课程', item,
        async save(values) {
          const saved = await commit(current => {
            if (item) return updateCourse(current, item.id, course => ({ ...course, ...values }));
            const course = { id: makeId(), ...values, chapters: [] };
            return { ...current, activeCourseId: course.id, courses: [...current.courses, course] };
          });
          if (saved && openOnSave && currentRoute() === '/') window.location.hash = '/courses';
          return saved;
        },
      });
    },
    editChapter(course, item) {
      setEditor({
        kind: '章节', item,
        save: values => commit(current => {
          if (item) return updateChapter(current, course.id, item.id, chapter => ({ ...chapter, ...values }));
          return updateCourse(current, course.id, target => ({
            ...target, chapters: [...target.chapters, { id: makeId(), ...values, lessons: [] }],
          }));
        }),
      });
    },
    editLesson(course, chapter, item) {
      setEditor({
        kind: '小节', item,
        save: (values, attachment) => commit(current => {
          if (item) return updateLesson(current, course.id, chapter.id, item.id, lesson => {
            const updated = { ...lesson, ...values,
              ...(attachment && { attachments: [...(lesson.attachments || []), attachment] }) };
            if (lessonPlayback(updated)?.key !== lessonPlayback(lesson)?.key) updated.playbackPosition = null;
            return updated;
          });
          return updateChapter(current, course.id, chapter.id, target => ({
            ...target, lessons: [...target.lessons, newLesson(attachment ? { ...values, attachments: [attachment] } : values)],
          }));
        }),
      });
    },
    moveChapter(courseId, chapterId, step) {
      commit(current => updateCourse(current, courseId, target => ({
        ...target, chapters: moveItem(target.chapters, target.chapters.findIndex(item => item.id === chapterId), step),
      })));
    },
    moveLesson(courseId, chapterId, lessonId, step) {
      commit(current => updateChapter(current, courseId, chapterId, target => ({
        ...target, lessons: moveItem(target.lessons, target.lessons.findIndex(item => item.id === lessonId), step),
      })));
    },
    complete: entry => save(() => saveLessonEdit(entry, { kind: 'completeLesson' })),
    saveLessonNotes: (entry, notes, expectedNotes) => save(() => saveLessonEdit(entry, { kind: 'lessonNotes', notes, expectedNotes })),
    saveVideoPosition: (entry, sourceKey, seconds) => save(() => saveLessonEdit(entry, {
      kind: 'playbackPosition', sourceKey, seconds,
    })),
    changeLesson,
    rateQuestion: (entry, questionId, result) => changeLesson(entry, current => ({
      ...current, questions: current.questions.map(question => question.id === questionId ? { ...question, result } : question),
    })),
    async review(entry, result) {
      const requestRoute = currentRoute();
      const base = entry.lesson.review;
      let review;
      const saved = await changeLesson(entry, lesson => {
        review = undefined;
        if (!base || lesson.review?.stage !== base.stage || lesson.review?.dueOn !== base.dueOn) return lesson;
        const updated = submitReview(lesson, result);
        if (updated !== lesson) review = updated.review;
        return updated;
      });
      if (!saved || currentRoute() !== requestRoute) return;
      if (!review) setFeedback('本节复习状态已更新，请查看当前计划。');
      else setFeedback(review.dueOn
        ? `已记录复习结果。下次复习为 ${formatDate(review.dueOn)}。`
        : '已完成这节课的全部复习。');
      window.location.hash = '/reviews';
    },
  };

  const course = workspace.courses.find(item => item.id === workspace.activeCourseId) || workspace.courses[0];
  const reviews = listReviews(workspace);
  let section = '/';
  let page;

  if (['/notes', '/cards', '/questions', '/questions/wrong'].includes(path)) {
    section = `/${kind}`;
    const startWrong = path === '/questions/wrong';
    const startSession = (path === '/cards' && query.get('session') === 'due')
      || (startWrong && query.get('session') === 'practice');
    page = <LibraryPage key={route} type={kind} path={path} startWrong={startWrong} startSession={startSession} roundId={query.get('round')}
      initialFilters={query}
      noteLink={path === '/notes' ? query : null}
      workspace={workspace} today={today} actions={actions} />;
  } else if (path === '/plan') {
    section = '/plan';
    page = <PlanPage workspace={workspace} today={today} actions={actions}
      dueOnly={new URLSearchParams(search).get('tasks') === 'due'} />;
  } else if (path === '/import') {
    section = path;
    const startInNotes = query.get('target') === 'notes';
    const draft = startInNotes ? null : transferDraft;
    page = <ImportPage key={draft?.id || route} workspace={workspace} initial={draft} startInNotes={startInNotes} onImport={actions.importRecords} />;
  } else if (path === '/settings') {
    section = '/settings';
    page = <SettingsPage workspace={workspace} actions={actions} focusModel={query.get('section') === 'model'} />;
  } else if (route === '/assistant') {
    section = route;
    page = <AssistantPage key={assistantDraft?.id || 'assistant'} initial={assistantDraft} workspace={workspace} actions={actions} />;
  } else if (route === '/courses/import') {
    section = '/courses';
    page = <CourseImportPage courses={workspace.courses} onImport={actions.importCourse} />;
  } else if (route === '/courses') {
    section = '/courses';
    page = <CoursesPage courses={workspace.courses} course={course} actions={actions} />;
  } else if (route === '/reviews') {
    section = '/reviews';
    page = <ReviewsPage reviews={reviews} today={today} feedback={feedback} />;
  } else if (kind === 'lesson' || kind === 'review') {
    section = kind === 'lesson' ? '/courses' : '/reviews';
    if (entry) page = kind === 'lesson'
      ? <LessonPage key={JSON.stringify([entry.course.id, entry.chapter.id, entry.lesson.id])} entry={entry} actions={actions} workspace={workspace} today={today} />
      : <ReviewPage key={lessonId} entry={entry} today={today} actions={actions} workspace={workspace} />;
    else page = <>
      <PageHeading title="找不到这个小节" guide="lessonMissing" />
      <div className="panel"><Empty icon={BookOpen} title="请从课程目录重新打开。"
        action={<a className="button button-primary" href="#/courses">课程目录</a>} /></div>
    </>;
  } else {
    page = <TodayPage workspace={workspace} course={course} reviews={reviews} today={today}
      onSelectCourse={actions.selectCourse} onCreateCourse={() => actions.editCourse(null, true)} />;
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main" onClick={event => { event.preventDefault(); main.current.focus(); }}>跳到主要内容</a>
      <Sidebar key={section} section={section} />
      <main className="main-content" id="main" ref={main} tabIndex="-1">
        {error && <div className="global-error" role="alert">{error}<Button variant="quiet" aria-label="关闭提示" onClick={() => setError('')}><X size={18} /></Button></div>}
        <RouteBoundary key={section}>
          <Suspense fallback={<div className="initial-loading" role="status">正在打开页面…</div>}>
            {page}
            <RouteFocus main={main} route={route} lastRoute={lastRoute} />
          </Suspense>
        </RouteBoundary>
      </main>
      {editor && <EditDialog config={editor} onClose={() => setEditor(null)} />}
    </div>
  );
}

const root = createRoot(document.getElementById('root'));

async function openWorkspace() {
  root.render(<div className="initial-loading" role="status">正在打开学习工作台…</div>);
  try {
    root.render(<App initial={await loadProfile()} />);
  } catch {
    document.title = '无法打开学习空间 · 启明';
    root.render(<main className="main-content">
      <PageHeading title="无法打开学习空间" guide="workspaceError" />
      <section className="panel content-panel">
        <p role="alert">读取学习记录失败。请检查浏览器的站点存储权限，或关闭其他启明标签页后重试。</p>
        <Button onClick={openWorkspace}>重新读取学习记录</Button>
      </section>
    </main>);
  }
}

openWorkspace();
