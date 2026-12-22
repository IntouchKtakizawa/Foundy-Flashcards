import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Copy, Eye, HelpCircle, Layers, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useCard, useDeck } from '@/state/data';
import { usePreferences } from '@/state/preferences';
import { useToast } from '@/state/toast';
import { createCard, deleteCards, duplicateCard, saveCardEdits } from '@/db/repo';
import { workspaceKey } from '@/db/database';
import { stripMarkdown } from '@/lib/markdown/render';
import { cn, formatRelative } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Field';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { Disclosure, EmptyState, Kbd, Segmented, Skeleton } from '@/components/ui/misc';
import { MarkdownView } from '@/components/card/MarkdownView';
import { FlipPanel } from '@/components/study/CardFace';
import { ImageField } from '@/components/card/ImageField';
import { clearDraft, draftKey, EMPTY, isValid, readDraft, rebase, changedFields, toForm, toInput, toPatch, writeDraft, type Draft, type Field, type FormState } from '@/components/card/draft';
import { DeckGlyph } from '@/components/deck/deckVisuals';
import { RECOVERABLE, toastDeleted } from '@/components/deck/undo';
import type { Flashcard } from '@/types';

/** `base` is what the card held when last loaded or saved; `form` is what is on screen. */
interface Doc {
  base: FormState;
  form: FormState;
}

const FIELD_NAMES: Record<Field, string> = { question: 'question', answer: 'answer', hint: 'hint', explanation: 'explanation', tags: 'tags', aliases: 'other accepted answers', questionImage: 'question image', answerImage: 'answer image' };

const readStored = (c: Flashcard) => toInput(toForm(c));

export function CardEditorPage() {
  const { deckId = '', cardId } = useParams();
  // One editor instance per card: text typed for one card can never be saved into another.
  return <Editor key={`${deckId}:${cardId ?? 'new'}`} deckId={deckId} cardId={cardId} />;
}

function Editor({ deckId, cardId }: { deckId: string; cardId?: string }) {
  const isEdit = !!cardId;
  const deck = useDeck(deckId);
  const card = useCard(cardId);
  const { prefs } = usePreferences();
  const toast = useToast();
  const navigate = useNavigate();
  const carriedTags = (useLocation().state as { tags?: string } | null)?.tags ?? '';
  const [workspace] = useState(() => workspaceKey());
  const [key] = useState(() => draftKey(workspace, deckId, cardId));

  const [doc, setDoc] = useState<Doc | null>(null);
  const docRef = useRef<Doc | null>(null);
  const update = (next: Doc) => {
    docRef.current = next;
    setDoc(next);
  };
  const initial = useRef<FormState>(EMPTY);
  const [pending, setPendingState] = useState<{ draft: Draft; newer: boolean } | null>(null);
  const pendingRef = useRef(false);
  const setPending = (p: { draft: Draft; newer: boolean } | null) => {
    pendingRef.current = !!p;
    setPendingState(p);
  };
  const [conflict, setConflictState] = useState<Field[]>([]);
  const conflictRef = useRef(false);
  const setConflict = (f: Field[]) => {
    conflictRef.current = !!f.length;
    setConflictState(f);
  };
  const [saveFailed, setSaveFailed] = useState(false);
  const [draftFailed, setDraftFailed] = useState(false);
  const [errors, setErrors] = useState<{ question?: string; answer?: string }>({});
  const [side, setSide] = useState<'question' | 'answer'>('question');
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState<Array<{ id: string; question: string }>>([]);
  const [showHelp, setShowHelp] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleted = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const extrasOpen = useRef(false);
  // The live preview is open beside the form on wide screens and folded away on phones.
  const [wide] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(min-width: 1024px)').matches);

  // Load once, then follow changes saved elsewhere in the fields not being edited.
  useEffect(() => {
    if (isEdit && !card) return;
    const current = docRef.current;
    if (!current) {
      const stored = card ? toForm(card) : { ...EMPTY, tags: carriedTags };
      initial.current = { ...stored };
      update({ base: stored, form: stored });
      setPending(readDraft(key, stored));
    } else if (card && !pendingRef.current) {
      const next = rebase(current.base, current.form, toForm(card));
      // "Revert edits" must never bring back text that was since replaced elsewhere.
      for (const k of changedFields(current.base, next.base)) Object.assign(initial.current, { [k]: next.base[k] });
      initial.current = { ...initial.current };
      update(next);
    }
  }, [card]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Save changed fields of an existing card. Saves run one at a time. */
  const persist = (): Promise<'saved' | 'invalid' | 'conflict' | 'missing' | 'failed'> => {
    const run = async () => {
      const d = docRef.current;
      if (!d || !cardId || deleted.current) return 'missing' as const;
      // The account changed under the editor: never write into the other library.
      // The draft stays and is offered again in the original one.
      if (workspaceKey() !== workspace) return 'failed' as const;
      if (pendingRef.current || conflictRef.current) return 'conflict' as const;
      if (!isValid(d.form)) return 'invalid' as const;
      const changed = changedFields(d.base, d.form);
      if (!changed.length) return 'saved' as const;
      try {
        const result = await saveCardEdits(cardId, toInput(d.base), toPatch(d.base, d.form), readStored);
        if (result.status === 'conflict') {
          setConflict(result.fields);
          return 'conflict' as const;
        }
        if (result.status === 'missing') return 'missing' as const;
        const latest = docRef.current!;
        const written = Object.fromEntries(changed.map((k) => [k, d.form[k]]));
        const next = { base: { ...latest.base, ...written }, form: latest.form };
        update(next);
        writeDraft(key, next.base, next.form);
        setSaveFailed(false);
        return 'saved' as const;
      } catch (e) {
        setSaveFailed(true);
        toast.error('Could not save the card', (e as Error).message);
        return 'failed' as const;
      }
    };
    const result = queue.current.then(run);
    queue.current = result;
    return result;
  };
  const persistRef = useRef(persist);
  persistRef.current = persist;

  // Autosave shortly after typing stops, when the tab is hidden, and on leaving.
  useEffect(() => {
    if (!isEdit || !doc || pending || conflict.length || !changedFields(doc.base, doc.form).length) return;
    const t = window.setTimeout(() => void persistRef.current(), 900);
    return () => window.clearTimeout(t);
  }, [isEdit, doc, pending, conflict]);
  useEffect(() => {
    if (!isEdit) return;
    const flush = () => {
      if (document.visibilityState === 'hidden') void persistRef.current();
    };
    document.addEventListener('visibilitychange', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      void persistRef.current();
    };
  }, [isEdit]);

  // Images are too large for drafts, so warn before closing a new card that has one.
  const unsavedImage = !isEdit && !!(doc?.form.questionImage || doc?.form.answerImage);
  useEffect(() => {
    if (!unsavedImage) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsavedImage]);

  const form = doc?.form ?? EMPTY;

  const apply = (next: Doc) => {
    update(next);
    setDraftFailed(!writeDraft(key, next.base, next.form));
  };
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    const d = docRef.current;
    if (!d) return;
    apply({ base: d.base, form: { ...d.form, [k]: v } });
    if (k === 'question' || k === 'answer' || k === 'questionImage' || k === 'answerImage') setErrors({});
  };

  const restoreDraft = () => {
    const d = docRef.current;
    if (!d || !pending) return;
    const next = { base: d.base, form: { ...d.form, ...pending.draft.values } };
    setPending(null);
    apply(next);
  };

  const resolveConflict = (keep: 'mine' | 'saved') => {
    const d = docRef.current;
    if (!d || !card) return;
    const stored = toForm(card);
    const theirs = Object.fromEntries(conflict.map((k) => [k, stored[k]]));
    setConflict([]);
    initial.current = { ...initial.current, ...theirs };
    apply({ base: { ...d.base, ...theirs }, form: keep === 'saved' ? { ...d.form, ...theirs } : d.form });
  };

  const validate = () => {
    const e: typeof errors = {};
    if (!form.question.trim() && !form.questionImage) e.question = 'Write a question (or add an image).';
    if (!form.answer.trim() && !form.answerImage) e.answer = 'Write an answer (or add an image).';
    setErrors(e);
    if (e.question) questionRef.current?.focus();
    else if (e.answer) document.getElementById('card-answer')?.focus();
    return !e.question && !e.answer;
  };

  const save = async (another: boolean) => {
    if (!deckId || saving || pending || !docRef.current || !validate()) return;
    setSaving(true);
    try {
      if (isEdit) {
        const result = await persist();
        if (result === 'conflict') document.getElementById('card-conflict')?.scrollIntoView({ block: 'center' });
        if (result !== 'saved') return;
        toast.success('Card saved');
        if (another) navigate(`/decks/${deckId}/cards/new`, { state: { tags: docRef.current.form.tags } });
        else navigate(`/decks/${deckId}?card=${cardId}`);
      } else {
        const sent = docRef.current.form;
        const created = await createCard(deckId, toInput(sent));
        clearDraft(key);
        const blank = { ...EMPTY, tags: sent.tags };
        update({ base: blank, form: blank });
        if (another) {
          setAdded((a) => [{ id: created.id, question: stripMarkdown(created.question) || '(image)' }, ...a].slice(0, 8));
          setSide('question');
          toast.success('Card added', 'Ready for the next one.');
          questionRef.current?.focus();
        } else {
          toast.success('Card added');
          navigate(`/decks/${deckId}`);
        }
      }
    } catch (e) {
      toast.error('Could not save the card', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // Keyboard shortcuts: Ctrl/⌘+Enter save, Ctrl/⌘+Shift+Enter save & new, Ctrl/⌘+P flip preview.
  useEffect(() => {
    if (!prefs.keyboardShortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        void save(e.shiftKey || !isEdit);
      } else if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setSide((s) => (s === 'question' ? 'answer' : 'question'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (deck === undefined || (isEdit && card === undefined) || (deck && card !== null && !doc)) {
    return (
      <div className="grid gap-6 lg:grid-cols-2" aria-busy="true" aria-label="Loading editor">
        <Skeleton className="h-[480px]" />
        <Skeleton className="h-[320px]" />
      </div>
    );
  }
  if (deck === null || (isEdit && card === null)) {
    return <EmptyState icon={<Layers className="h-5 w-5" />} title={deck === null ? 'Deck not found' : 'Card not found'} description="It may have been deleted." action={<Button onClick={() => navigate('/decks')}>Back to decks</Button>} />;
  }

  const unsaved = !!doc && changedFields(doc.base, doc.form).length > 0;
  const revertable = isEdit && !!doc && changedFields(initial.current, doc.form).length > 0;
  const status = !isEdit
    ? draftFailed
      ? 'This draft could not be stored on this device. Save the card to keep it.'
      : unsaved
        ? 'Draft kept on this device until you save.'
        : ''
    : conflict.length
      ? 'Not saved: changed elsewhere'
      : !isValid(form)
        ? 'Not saved: needs a question and an answer'
        : saveFailed
          ? 'Not saved'
          : unsaved
            ? 'Saving…'
            : 'All changes saved';

  // "More fields" opens automatically once the card uses any optional field, and stays open after that.
  if (form.hint || form.explanation || form.tags || form.aliases || form.questionImage || form.answerImage) extrasOpen.current = true;

  const preview = side === 'question' ? { text: form.question, image: form.questionImage } : { text: form.answer, image: form.answerImage };

  return (
    <div>
      <Link to={`/decks/${deck.id}`} className="mb-4 inline-flex min-h-9 max-w-full items-center gap-1.5 text-sm text-muted hover:text-fg coarse:min-h-11">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {deck.name}
      </Link>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <DeckGlyph icon={deck.icon} color={deck.color} />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">{isEdit ? 'Edit card' : 'Add a card'}</h1>
            <p className="min-h-5 text-sm text-muted" role="status">{status}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" icon={<HelpCircle className="h-3.5 w-3.5" />} onClick={() => setShowHelp((v) => !v)} aria-expanded={showHelp}>
            Formatting help
          </Button>
          {revertable && (
            <Button variant="ghost" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => apply({ base: docRef.current!.base, form: initial.current })}>
              Revert edits
            </Button>
          )}
          {isEdit && cardId && (
            <>
              <Button
                variant="outline"
                size="sm"
                icon={<Copy className="h-3.5 w-3.5" />}
                onClick={async () => {
                  if (!validate() || (await persist()) !== 'saved') return;
                  const copy = await duplicateCard(cardId);
                  if (copy) {
                    toast.success('Card duplicated', 'You are now editing the copy.');
                    navigate(`/decks/${deck.id}/cards/${copy.id}`);
                  }
                }}
              >
                Duplicate
              </Button>
              <Button variant="outline" size="sm" className="text-danger" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            </>
          )}
        </div>
      </div>

      {showHelp && (
        <div className="panel mb-6 grid gap-x-8 gap-y-1.5 p-4 text-sm sm:grid-cols-2">
          <p className="text-muted sm:col-span-2">Cards support Markdown and maths. Examples:</p>
          {[
            ['**bold**', 'bold'],
            ['*italic*', 'italic'],
            ['`code`', 'inline code'],
            ['- item', 'bullet list'],
            ['1. item', 'numbered list'],
            ['$E = mc^2$', 'inline maths'],
            ['$$\\int_0^1 x\\,dx$$', 'display maths'],
            ['[text](https://…)', 'link'],
          ].map(([code, what]) => (
            <div key={code} className="flex items-center justify-between gap-3">
              <code className="font-mono text-xs">{code}</code>
              <span className="text-muted">{what}</span>
            </div>
          ))}
        </div>
      )}

      {pending && (
        <div className="mb-5 rounded-xl border border-accent/40 bg-accent-soft p-4" role="alertdialog" aria-labelledby="draft-title">
          <h2 id="draft-title" className="text-sm font-semibold">You have unsaved text from {formatRelative(pending.draft.at).toLowerCase()}</h2>
          <p className="mt-1 text-sm text-muted">
            {pending.newer ? 'The saved card changed after this text was written. Restoring replaces the newer text in these fields.' : 'Restore it, or keep the card as it is.'}
          </p>
          <dl className="mt-2 space-y-1 text-sm">
            {Object.entries(pending.draft.values).map(([k, v]) => (
              <div key={k} className="flex min-w-0 gap-2">
                <dt className="shrink-0 font-medium first-letter:uppercase">{FIELD_NAMES[k as Field]}:</dt>
                <dd className="min-w-0 truncate text-muted">{String(v) || '(empty)'}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={restoreDraft}>Restore text</Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                clearDraft(key);
                setPending(null);
              }}
            >
              Discard it
            </Button>
          </div>
        </div>
      )}

      {conflict.length > 0 && card && (
        <div id="card-conflict" className="mb-5 scroll-mt-20 rounded-xl border border-warning/40 bg-warning/10 p-4" role="alert">
          <h2 className="text-sm font-semibold">This card was changed somewhere else</h2>
          <p className="mt-1 text-sm text-muted">
            Another tab or device saved a different {conflict.map((k) => FIELD_NAMES[k]).join(', ')}. Nothing has been overwritten.
          </p>
          <dl className="mt-2 space-y-1 text-sm">
            {conflict.map((k) => (
              <div key={k} className="flex min-w-0 gap-2">
                <dt className="shrink-0 font-medium first-letter:uppercase">Saved {FIELD_NAMES[k]}:</dt>
                <dd className="min-w-0 truncate text-muted">{k.endsWith('Image') ? 'a different image' : toForm(card)[k] || '(empty)'}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => resolveConflict('mine')}>Keep my version</Button>
            <Button size="sm" variant="outline" onClick={() => resolveConflict('saved')}>Use saved version</Button>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <form
          className="panel min-w-0 space-y-4 p-4 sm:p-5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save(!isEdit);
          }}
          aria-label={isEdit ? 'Edit card' : 'New card'}
        >
          <fieldset disabled={!!pending} className="min-w-0 space-y-4 disabled:opacity-60">
          <Textarea
            ref={questionRef}
            id="card-question"
            label="Question"
            required
            rows={3}
            autoFocus
            value={form.question}
            error={errors.question}
            placeholder="What is the powerhouse of the cell?"
            onFocus={() => setSide('question')}
            onChange={(e) => set('question', e.target.value)}
          />
          <Textarea
            id="card-answer"
            label="Answer"
            required
            rows={3}
            value={form.answer}
            error={errors.answer}
            placeholder="The mitochondrion."
            onFocus={() => setSide('answer')}
            onChange={(e) => set('answer', e.target.value)}
          />
          <Disclosure summary="More fields" hint="Hint, explanation, tags, images, other accepted answers" defaultOpen={extrasOpen.current} className="bg-subtle/30">
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Input label="Hint" value={form.hint} placeholder="Optional nudge" onChange={(e) => set('hint', e.target.value)} />
                <Input label="Tags" value={form.tags} placeholder="Cells, Organelles" hint="Comma separated" onChange={(e) => set('tags', e.target.value)} />
              </div>
              <Textarea label="Explanation" rows={3} value={form.explanation} placeholder="Shown after the answer is revealed" onFocus={() => setSide('answer')} onChange={(e) => set('explanation', e.target.value)} />
              <Input
                label="Other accepted answers"
                value={form.aliases}
                placeholder="mitochondria | the mitochondria"
                hint="Used when typing answers. Separate with |"
                onChange={(e) => set('aliases', e.target.value)}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <ImageField label="Question image" value={form.questionImage} onChange={(v) => set('questionImage', v)} />
                <ImageField label="Answer image" value={form.answerImage} onChange={(v) => set('answerImage', v)} />
              </div>
            </div>
          </Disclosure>
          </fieldset>
          {/* On phones the save buttons stick above the bottom navigation so they're always in thumb reach. */}
          <div className="-mx-4 flex flex-col gap-2 border-t border-border bg-surface px-4 py-3 max-md:sticky max-md:bottom-[calc(4rem+env(safe-area-inset-bottom))] max-md:z-20 sm:-mx-5 sm:flex-row sm:items-center sm:justify-between sm:px-5 md:pb-0">
            <p className="hidden text-xs text-muted lg:block">
              <Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> {isEdit ? 'done' : 'save & add another'} · <Kbd>Ctrl</Kbd> + <Kbd>P</Kbd> flip preview
            </p>
            <div className="grid grid-cols-2 gap-2 sm:ml-auto sm:flex">
              {isEdit ? (
                <>
                  <Button variant="outline" onClick={() => save(true)} loading={saving} disabled={!!pending}>
                    Save & new
                  </Button>
                  <Button type="submit" icon={<Save className="h-4 w-4" />} loading={saving} disabled={!!pending}>
                    Done
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" onClick={() => save(false)} loading={saving} disabled={!!pending}>
                    Save & close
                  </Button>
                  <Button type="submit" icon={<Check className="h-4 w-4" />} loading={saving} disabled={!!pending}>
                    <span className="sm:hidden">Save & next</span>
                    <span className="hidden sm:inline">Save & add another</span>
                  </Button>
                </>
              )}
            </div>
          </div>
        </form>

        <div className="min-w-0 space-y-4 lg:sticky lg:top-6 lg:self-start">
          <details className="group" open={wide}>
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Eye className="h-4 w-4 text-muted" aria-hidden /> Preview
              </h2>
              <span className="text-xs font-medium text-accent group-open:hidden">Show</span>
              <span className="hidden text-xs font-medium text-muted group-open:inline">Hide</span>
            </summary>
            <div className="mt-2 space-y-3">
              <Segmented
                size="sm"
                label="Preview side"
                value={side}
                onChange={setSide}
                options={[
                  { value: 'question', label: 'Question' },
                  { value: 'answer', label: 'Answer' },
                ]}
              />
              <FlipPanel action={side === 'question' ? 'Tap to show answer' : 'Tap to show question'} onFlip={() => setSide(side === 'question' ? 'answer' : 'question')} className={cn('shadow-pop', side === 'answer' && 'border-accent/40')}>
                <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted">{side}</p>
                {preview.text || preview.image ? (
                  <MarkdownView source={preview.text} image={preview.image} className="w-full text-base sm:text-lg" />
                ) : (
                  <p className="text-sm text-muted">Start typing to see your card.</p>
                )}
                {side === 'question' && form.hint && <p className="mt-4 text-xs text-muted">Hint available: {form.hint}</p>}
                {side === 'answer' && form.explanation && (
                  <div className="mt-4 w-full border-t border-border pt-3 text-left text-sm text-muted">
                    <MarkdownView source={form.explanation} />
                  </div>
                )}
              </FlipPanel>
            </div>
          </details>
          {added.length > 0 && (
            <div className="panel p-4">
              <h2 className="mb-2 text-sm font-semibold">Added this session ({added.length})</h2>
              <ul className="space-y-1.5 text-sm">
                {added.map((a) => (
                  <li key={a.id} className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
                    <Link to={`/decks/${deck.id}/cards/${a.id}`} className="min-w-0 truncate py-1 hover:text-accent">
                      {a.question}
                    </Link>
                  </li>
                ))}
              </ul>
              <Button variant="soft" size="sm" className="mt-3" onClick={() => navigate(`/decks/${deck.id}`)}>
                Done — view deck
              </Button>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        destructive
        title="Delete card?"
        confirmLabel="Delete"
        description={<>This card and its study history will be removed. {RECOVERABLE}</>}
        onConfirm={async () => {
          if (!cardId) return;
          // Let an in-flight save finish so the recoverable copy is current.
          await persist();
          deleted.current = true;
          try {
            const trashId = await deleteCards([cardId]);
            clearDraft(key);
            toastDeleted(toast, 'Card deleted', trashId);
            navigate(`/decks/${deck.id}`);
          } catch (e) {
            deleted.current = false;
            toast.error('Could not delete the card', (e as Error).message);
          }
        }}
      />
    </div>
  );
}
