import { completeLesson, findLesson, localDate, updateLesson } from './study.js';
import { newEntity, sameNoteContent } from './library.js';
import { lessonPlayback } from './courseMaterials.js';
import { applyReviewSubmission } from './reviewRounds.js';

export function applyEdit(workspace, edit) {
  const now = edit.day ? new Date(`${edit.day}T12:00:00`) : new Date(edit.savedAt);
  if (edit.kind === 'reviewSubmission') return applyReviewSubmission(workspace, edit, now);
  if (edit.kind === 'note' && edit.id && edit.values) {
    const { id, values } = edit;
    const day = localDate(now);
    const saved = workspace.notes.find(note => note.id === id);
    if (edit.creating) return saved ? workspace : { ...workspace, notes: [...workspace.notes, newEntity('notes', { ...values, id }, day)] };
    if (!saved || (edit.expected && !sameNoteContent(saved, edit.expected))) return workspace;
    const notes = workspace.notes.map(note => note.id === id ? { ...note, ...values, updatedOn: day } : note);
    return { ...workspace, notes };
  }
  const { courseId, chapterId, lessonId } = edit;
  if (edit.kind === 'lessonNotes' && typeof edit.notes === 'string') {
    const saved = findLesson(workspace.courses, lessonId, courseId, chapterId)?.lesson;
    if (!saved || saved.notes === edit.notes
      || (typeof edit.expectedNotes === 'string' && saved.notes !== edit.expectedNotes)) return workspace;
    return updateLesson(workspace, courseId, chapterId, lessonId, lesson => ({ ...lesson, notes: edit.notes }));
  }
  if (edit.kind === 'completeLesson') {
    return updateLesson(workspace, courseId, chapterId, lessonId, lesson => completeLesson(lesson, now));
  }
  if (edit.kind === 'playbackPosition' && Number.isSafeInteger(edit.seconds) && edit.seconds >= 0) {
    return updateLesson(workspace, courseId, chapterId, lessonId, lesson => {
      const player = lessonPlayback(lesson);
      const previous = lesson.playbackPosition;
      if (!player || player.key !== edit.sourceKey
        || (previous?.sourceKey === edit.sourceKey && previous.updatedAt > edit.savedAt)) return lesson;
      return { ...lesson, playbackPosition: { sourceKey: edit.sourceKey, seconds: edit.seconds, updatedAt: edit.savedAt } };
    });
  }
  return workspace;
}
