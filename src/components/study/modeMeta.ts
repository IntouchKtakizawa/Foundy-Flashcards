import { Brain, Layers, ListChecks, PenLine, Puzzle, Timer, type LucideIcon } from 'lucide-react';
import type { StudyMode } from '@/types';

export interface ModeMeta {
  mode: StudyMode;
  label: string;
  description: string;
  icon: LucideIcon;
}

export const MODE_META: Record<StudyMode, ModeMeta> = {
  srs: { mode: 'srs', label: 'Spaced repetition', description: 'Review what’s due today. Best for remembering long-term.', icon: Brain },
  classic: { mode: 'classic', label: 'Classic flashcards', description: 'Flip cards and mark what you know.', icon: Layers },
  written: { mode: 'written', label: 'Written answers', description: 'Type the answer, then check it.', icon: PenLine },
  choice: { mode: 'choice', label: 'Multiple choice', description: 'Pick the right answer from a few options.', icon: ListChecks },
  match: { mode: 'match', label: 'Match', description: 'Pair questions with their answers, against the clock.', icon: Puzzle },
  exam: { mode: 'exam', label: 'Exam', description: 'A test with an optional timer. See your score at the end.', icon: Timer },
};

export const MODE_ORDER: StudyMode[] = ['srs', 'classic', 'written', 'choice', 'match', 'exam'];
