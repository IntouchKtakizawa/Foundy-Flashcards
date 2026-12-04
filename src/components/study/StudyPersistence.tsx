import { createContext, useContext } from 'react';
import { applySrsReview, logReview, setCardFlag } from '@/db/repo';
import { schedule } from '@/lib/srs/fsrs';

/**
 * Where study modes record answers. Normally that is the learner's own
 * library (repo.ts). When studying somebody else's shared deck without
 * saving it, nothing is recorded: their cards are not in this library and
 * must not appear in personal statistics or schedules.
 */
export interface StudyWriter {
  logReview: typeof logReview;
  applySrsReview: typeof applySrsReview;
  setCardFlag: typeof setCardFlag;
  /** False when answers are not saved (shared-deck preview). */
  persistent: boolean;
}

export const libraryWriter: StudyWriter = { logReview, applySrsReview, setCardFlag, persistent: true };

export const previewWriter: StudyWriter = {
  logReview: async () => undefined,
  applySrsReview: async (card, grade, opts) => {
    const srs = schedule(card.srs, grade, opts.now ?? Date.now(), opts.retention);
    return { ...card, srs, due: srs.due };
  },
  setCardFlag: async () => undefined,
  persistent: false,
};

const StudyWriterContext = createContext<StudyWriter>(libraryWriter);

export const StudyWriterProvider = StudyWriterContext.Provider;

export function useStudyWriter(): StudyWriter {
  return useContext(StudyWriterContext);
}
