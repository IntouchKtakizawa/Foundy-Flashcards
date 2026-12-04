import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CheckSquare,
  ChevronDown,
  Copy,
  Ellipsis,
  Flag,
  FolderInput,
  GripVertical,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import { useDeck, useDeckCards, useDecks } from '@/state/data';
import { usePreferences } from '@/state/preferences';
import { useToast } from '@/state/toast';
import { deleteCards, duplicateCard, moveCardsToDeck, reorderCards, resetCardProgress, setCardFlag, touchDeckOpened } from '@/db/repo';
import { summariseCards } from '@/lib/analytics/stats';
import { masteryLevel, MASTERY_LABELS } from '@/lib/srs/fsrs';
import { studyHref } from '@/lib/study/links';
import { stripMarkdown } from '@/lib/markdown/render';
import { cn, formatRelative, plural } from '@/lib/utils';
import { STUDY_MODE_LABELS, type Flashcard, type StudyMode } from '@/types';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Field';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { Menu } from '@/components/ui/Menu';
import { Badge, Checkbox, EmptyState, Progress, Skeleton } from '@/components/ui/misc';
import { DeckGlyph } from '@/components/deck/deckVisuals';
import { useDeckActions } from '@/components/deck/useDeckActions';
import { MarkdownView } from '@/components/card/MarkdownView';
import { ShareDialog } from '@/components/deck/ShareDialog';

type CardFilter = 'all' | 'due' | 'new' | 'flagged' | 'mastered';

const MASTERY_TONE = { new: 'neutral', learning: 'warning', familiar: 'accent', mastered: 'success' } as const;

export function DeckDetailPage() {
  const { deckId } = useParams();
  const [params] = useSearchParams();
  const highlight = params.get('card');
  const deck = useDeck(deckId);
  const cards = useDeckCards(deckId);
  const allDecks = useDecks();
  const { prefs } = usePreferences();
  const toast = useToast();
  const navigate = useNavigate();
  const { itemsFor, dialogs } = useDeckActions();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<CardFilter>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(highlight);
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);

  useEffect(() => {
    if (deckId) void touchDeckOpened(deckId);
  }, [deckId]);

  useEffect(() => {
    if (highlight && cards?.length) {
      setExpanded(highlight);
      setTimeout(() => document.getElementById(`card-${highlight}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
    }
  }, [highlight, cards?.length]);

  const summary = useMemo(() => summariseCards(cards ?? []), [cards]);

  const visible = useMemo(() => {
    if (!cards) return [];
    const q = query.trim().toLowerCase();
    const now = Date.now();
    return cards.filter((c) => {
      const level = masteryLevel(c.srs);
      if (filter === 'due' && (level === 'new' || c.due > now)) return false;
      if (filter === 'new' && level !== 'new') return false;
      if (filter === 'flagged' && !c.flagged) return false;
      if (filter === 'mastered' && level !== 'mastered') return false;
      if (q && ![c.question, c.answer, c.hint, c.explanation, ...c.tags].some((s) => s.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [cards, query, filter]);

  const canReorder = filter === 'all' && !query.trim();

  if (deck === undefined || cards === undefined) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading deck">
        <Skeleton className="h-10 w-72" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (deck === null) {
    return (
      <EmptyState
        icon={<Layers className="h-5 w-5" />}
        title="Deck not found"
        description="It may have been deleted or merged into another deck."
        action={<Button onClick={() => navigate('/decks')}>Back to decks</Button>}
      />
    );
  }

  const move = async (index: number, dir: -1 | 1) => {
    const ids = cards.map((c) => c.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    await reorderCards(deck.id, ids);
  };

  const dropOn = async (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const ids = cards.map((c) => c.id).filter((id) => id !== dragId);
    const idx = ids.indexOf(targetId);
    ids.splice(idx, 0, dragId);
    setDragId(null);
    await reorderCards(deck.id, ids);
  };

  const toggle = (id: string, v: boolean) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (v) n.add(id);
      else n.delete(id);
      return n;
    });

  const allVisibleSelected = visible.length > 0 && visible.every((c) => selected.has(c.id));
  const otherDecks = (allDecks ?? []).filter((d) => d.id !== deck.id);
  const modes: StudyMode[] = ['srs', 'classic', 'written', 'choice', 'match', 'exam'];

  return (
    <div>
      <Link to="/decks" className="-ml-2 mb-2 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm text-muted hover:text-fg coarse:min-h-11">
        <ArrowLeft className="h-4 w-4" aria-hidden /> My decks
      </Link>

      <div className="mb-5 flex min-w-0 items-start gap-4">
        <DeckGlyph icon={deck.icon} color={deck.color} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-xl font-semibold sm:text-2xl">{deck.name}</h1>
          {deck.description && <p className="mt-1 max-w-2xl text-sm text-muted">{deck.description}</p>}
          {deck.origin && (
            <p className="mt-1 text-xs text-muted">
              Saved from{' '}
              <Link to={`/deck/${deck.origin.slug}`} className="font-medium text-accent hover:underline">
                {deck.origin.title}
              </Link>{' '}
              by {deck.origin.authorName} · your own copy with its own progress
            </p>
          )}
          {(deck.archived || deck.tags.length > 0 || (deck.share && deck.share.visibility !== 'private')) && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {deck.share && deck.share.visibility !== 'private' ? (
                <Badge tone="accent">{deck.share.visibility === 'public' ? 'Public' : 'Link sharing'}</Badge>
              ) : null}
              {deck.archived ? <Badge tone="warning">Archived</Badge> : null}
              {deck.tags.map((t) => (
                <Badge key={t}>#{t}</Badge>
              ))}
            </div>
          )}
        </div>
        <Button variant="outline" icon={<Share2 className="h-4 w-4" />} onClick={() => setShareOpen(true)} className="shrink-0 coarse:h-11" aria-label="Share deck">
          <span className="hidden sm:inline">Share</span>
        </Button>
        <Menu
          label="Deck actions"
          items={itemsFor(deck)}
          trigger={(p) => (
            <button {...p} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:bg-subtle hover:text-fg coarse:h-11 coarse:w-11">
              <Ellipsis className="h-4 w-4" aria-hidden />
            </button>
          )}
        />
      </div>

      {/* Primary actions: Study first, then the two ways to add cards. */}
      <div className="mb-5 grid gap-2 sm:flex sm:flex-wrap sm:items-center">
        <div className="flex">
          <Button size="lg" className="flex-1 rounded-r-none sm:flex-none sm:px-8" icon={<BookOpen className="h-5 w-5" />} disabled={!cards.length} onClick={() => navigate(studyHref({ deckIds: [deck.id], mode: summary.due || summary.newCount ? 'srs' : prefs.defaultStudyMode }))}>
            {summary.due ? `Study · ${summary.due} to review` : 'Study'}
          </Button>
          <Menu
            label="Other ways to study"
            items={modes.map((m) => ({ label: STUDY_MODE_LABELS[m], onSelect: () => navigate(studyHref({ deckIds: [deck.id], mode: m })) })).concat(
              summary.flagged ? [{ label: `Marked cards only (${summary.flagged})`, onSelect: () => navigate(studyHref({ deckIds: [deck.id], mode: 'classic', flaggedOnly: true })) }] : [],
            )}
            trigger={(p) => (
              <button {...p} disabled={!cards.length} className="inline-flex h-12 w-12 items-center justify-center rounded-r-xl border-l border-accent-fg/20 bg-accent text-accent-fg hover:bg-accent-strong disabled:opacity-50">
                <ChevronDown className="h-5 w-5" aria-hidden />
              </button>
            )}
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => navigate(`/decks/${deck.id}/cards/new`)}>
            Add card
          </Button>
          <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => navigate(`/import?deck=${deck.id}`)}>
            Import
          </Button>
        </div>
      </div>

      {cards.length > 0 && (
        <div className="panel mb-6 p-4">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
            <span>
              <span className="font-semibold tabular-nums">{summary.total}</span> <span className="text-muted">{summary.total === 1 ? 'card' : 'cards'}</span>
            </span>
            <span>
              <span className="font-semibold tabular-nums">{summary.due}</span> <span className="text-muted">to review</span>
            </span>
            <span>
              <span className="font-semibold tabular-nums">{summary.newCount}</span> <span className="text-muted">new</span>
            </span>
            {summary.flagged > 0 && (
              <span>
                <span className="font-semibold tabular-nums">{summary.flagged}</span> <span className="text-muted">marked</span>
              </span>
            )}
            <span className="ml-auto text-xs text-muted">Studied {formatRelative(deck.lastStudiedAt).toLowerCase()}</span>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Progress value={summary.masteryPct} label="Deck mastery" size="sm" className="flex-1" />
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted">{summary.masteryPct}% learned</span>
          </div>
        </div>
      )}

      {cards.length === 0 ? (
        <EmptyState
          icon={<Plus className="h-5 w-5" />}
          title="This deck is empty"
          description="Add cards one at a time, or paste lots at once with Import."
          action={
            <>
              <Button icon={<Plus className="h-4 w-4" />} onClick={() => navigate(`/decks/${deck.id}/cards/new`)}>
                Add a card
              </Button>
              <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => navigate(`/import?deck=${deck.id}`)}>
                Import cards
              </Button>
            </>
          }
        />
      ) : (
        <section aria-label="Cards">
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input value={query} onChange={(e) => setQuery(e.target.value)} type="search" className="input-base pl-9" placeholder="Search cards in this deck" aria-label="Search cards in this deck" />
            </div>
            <div className="flex gap-2">
            <Select aria-label="Filter cards" value={filter} onChange={(e) => setFilter(e.target.value as CardFilter)} wrapClassName="min-w-0 flex-1 sm:flex-none" className="w-full sm:w-auto">
              <option value="all">All cards ({cards.length})</option>
              <option value="due">To review ({summary.due})</option>
              <option value="new">New ({summary.newCount})</option>
              <option value="flagged">Marked for revision ({summary.flagged})</option>
              <option value="mastered">Mastered ({summary.mastered})</option>
            </Select>
            <Button
              variant={selecting ? 'soft' : 'outline'}
              icon={<CheckSquare className="h-4 w-4" />}
              aria-pressed={selecting}
              onClick={() => {
                setSelecting((v) => !v);
                setSelected(new Set());
              }}
            >
              {selecting ? 'Done' : 'Select'}
            </Button>
            </div>
          </div>

          <div className="panel overflow-hidden">
            {selecting ? (
              <div className="flex flex-wrap items-center gap-3 border-b border-border bg-accent-soft/60 px-4 py-2.5 text-xs text-muted">
                <Checkbox
                  checked={allVisibleSelected}
                  indeterminate={!allVisibleSelected && visible.some((c) => selected.has(c.id))}
                  onChange={(v) => setSelected(v ? new Set(visible.map((c) => c.id)) : new Set())}
                  label="Select all visible cards"
                />
                <span className="font-medium text-fg">{selected.size ? `${selected.size} selected` : 'Select cards'}</span>
                <div className="flex flex-1 flex-wrap items-center justify-end gap-1">
                  <Button size="sm" variant="ghost" disabled={!selected.size} icon={<BookOpen className="h-3.5 w-3.5" />} onClick={() => navigate(studyHref({ deckIds: [deck.id], mode: 'classic', cardIds: [...selected] }))}>
                    Study
                  </Button>
                  <Button size="sm" variant="ghost" icon={<FolderInput className="h-3.5 w-3.5" />} disabled={!selected.size || !otherDecks.length} onClick={() => { setMoveTarget(otherDecks[0]?.id ?? ''); setMoveOpen(true); }}>
                    Move
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!selected.size} icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={async () => { await resetCardProgress([...selected]); toast.success('Progress reset', `${plural(selected.size, 'card')} will be treated as new.`); }}>
                    Reset
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!selected.size} className="text-danger hover:text-danger" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setConfirmDelete([...selected])}>
                    Delete
                  </Button>
                </div>
              </div>
            ) : (
              (canReorder || visible.length !== cards.length) && (
                <p className="border-b border-border bg-subtle/60 px-4 py-2.5 text-xs text-muted">
                  {canReorder ? <span className="coarse:hidden">Drag the handle to reorder cards, or use each card’s menu.</span> : `${visible.length} of ${cards.length} cards shown`}
                  {canReorder && <span className="hidden coarse:inline">Tap a card to see its answer. Use ⋯ to reorder, mark or delete.</span>}
                </p>
              )
            )}
            {visible.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted">No cards match this search or filter.</p>
            ) : (
              <ol className="divide-y divide-border">
                {visible.map((card) => {
                  const index = cards.indexOf(card);
                  return (
                    <CardRow
                      key={card.id}
                      card={card}
                      index={index}
                      total={cards.length}
                      selected={selected.has(card.id)}
                      onSelect={selecting ? (v) => toggle(card.id, v) : undefined}
                      expanded={expanded === card.id}
                      highlighted={highlight === card.id}
                      onToggleExpand={() => setExpanded((e) => (e === card.id ? null : card.id))}
                      canReorder={canReorder}
                      onMove={(d) => move(index, d)}
                      dragging={dragId === card.id}
                      onDragStart={() => setDragId(card.id)}
                      onDrop={() => dropOn(card.id)}
                      onEdit={() => navigate(`/decks/${deck.id}/cards/${card.id}`)}
                      onDuplicate={async () => {
                        await duplicateCard(card.id);
                        toast.success('Card duplicated');
                      }}
                      onFlag={() => setCardFlag(card.id, !card.flagged)}
                      onDelete={() => setConfirmDelete([card.id])}
                    />
                  );
                })}
              </ol>
            )}
          </div>
        </section>
      )}

      <ShareDialog open={shareOpen} onClose={() => setShareOpen(false)} deck={deck} cards={cards} />
      {dialogs}

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        destructive
        title={confirmDelete && confirmDelete.length > 1 ? `Delete ${confirmDelete.length} cards?` : 'Delete card?'}
        confirmLabel="Delete"
        description="The card and its study history will be permanently removed. This can’t be undone."
        onConfirm={async () => {
          if (!confirmDelete) return;
          await deleteCards(confirmDelete);
          toast.success(confirmDelete.length > 1 ? `${confirmDelete.length} cards deleted` : 'Card deleted');
          setSelected((s) => new Set([...s].filter((id) => !confirmDelete.includes(id))));
          setConfirmDelete(null);
        }}
      />

      <Dialog
        open={moveOpen}
        onClose={() => setMoveOpen(false)}
        title={`Move ${plural(selected.size, 'card')}`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setMoveOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!moveTarget}
              onClick={async () => {
                await moveCardsToDeck([...selected], moveTarget);
                toast.success('Cards moved', undefined, { label: 'Open deck', onClick: () => navigate(`/decks/${moveTarget}`) });
                setSelected(new Set());
                setMoveOpen(false);
              }}
            >
              Move cards
            </Button>
          </>
        }
      >
        <Select label="Destination deck" value={moveTarget} onChange={(e) => setMoveTarget(e.target.value)}>
          {otherDecks.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      </Dialog>
    </div>
  );
}

interface RowProps {
  card: Flashcard;
  index: number;
  total: number;
  selected: boolean;
  onSelect?: (v: boolean) => void;
  expanded: boolean;
  highlighted: boolean;
  onToggleExpand: () => void;
  canReorder: boolean;
  onMove: (dir: -1 | 1) => void;
  dragging: boolean;
  onDragStart: () => void;
  onDrop: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onFlag: () => void;
  onDelete: () => void;
}

function CardRow(p: RowProps) {
  const { card } = p;
  const level = masteryLevel(card.srs);
  const [over, setOver] = useState(false);
  return (
    <li
      id={`card-${card.id}`}
      className={cn('group transition-colors', p.highlighted && 'bg-accent-soft/50', p.dragging && 'opacity-40', over && 'shadow-[inset_0_2px_0_rgb(var(--accent))]')}
      onDragOver={(e) => {
        if (!p.canReorder) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        p.onDrop();
      }}
    >
      <div className="flex items-center gap-2 py-1.5 pl-4 pr-2 sm:gap-3">
        {p.onSelect && <Checkbox checked={p.selected} onChange={p.onSelect} label={`Select card ${p.index + 1}`} />}
        {p.canReorder && !p.onSelect && (
          <span
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              p.onDragStart();
            }}
            className="hidden cursor-grab text-muted/60 hover:text-muted sm:inline coarse:!hidden"
            aria-hidden
          >
            <GripVertical className="h-4 w-4" />
          </span>
        )}
        <button
          onClick={p.onSelect ? () => p.onSelect!(!p.selected) : p.onToggleExpand}
          className="min-w-0 flex-1 py-2 text-left"
          aria-expanded={p.onSelect ? undefined : p.expanded}
          aria-controls={p.onSelect ? undefined : `card-body-${card.id}`}
        >
          <div className="flex items-baseline gap-2">
            <span className="w-6 shrink-0 text-xs tabular-nums text-muted">{p.index + 1}</span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{stripMarkdown(card.question) || '(image question)'}</span>
              {!p.expanded && <span className="block truncate text-sm text-muted">{stripMarkdown(card.answer)}</span>}
            </span>
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          {card.flagged ? (
            <span className="text-warning" title="Marked for revision">
              <Flag className="h-3.5 w-3.5" aria-label="Marked for revision" />
            </span>
          ) : null}
          <Badge tone={MASTERY_TONE[level]} className="hidden sm:inline-flex">
            {MASTERY_LABELS[level]}
          </Badge>
          <button onClick={p.onEdit} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg coarse:h-11 coarse:w-11" aria-label="Edit card">
            <Pencil className="h-4 w-4" />
          </button>
          <Menu
            label={`More actions for card ${p.index + 1}`}
            items={[
              { label: card.flagged ? 'Unmark' : 'Mark for revision', icon: <Flag className="h-4 w-4" />, onSelect: p.onFlag },
              { label: 'Duplicate', icon: <Copy className="h-4 w-4" />, onSelect: p.onDuplicate },
              ...(p.canReorder
                ? [
                    { label: 'Move up', icon: <ArrowUp className="h-4 w-4" />, onSelect: () => p.onMove(-1), disabled: p.index === 0 },
                    { label: 'Move down', icon: <ArrowDown className="h-4 w-4" />, onSelect: () => p.onMove(1), disabled: p.index === p.total - 1 },
                  ]
                : []),
              { label: 'Delete', icon: <Trash2 className="h-4 w-4" />, onSelect: p.onDelete, danger: true, separatorBefore: true },
            ]}
            trigger={(t) => (
              <button {...t} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg coarse:h-11 coarse:w-11">
                <Ellipsis className="h-4 w-4" aria-hidden />
              </button>
            )}
          />
        </div>
      </div>
      {p.expanded && (
        <div id={`card-body-${card.id}`} className="grid gap-4 border-t border-dashed border-border bg-subtle/30 px-4 py-4 sm:grid-cols-2 sm:pl-[4.75rem]">
          <div>
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Question</p>
            <MarkdownView source={card.question} image={card.questionImage} className="text-sm" />
          </div>
          <div>
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Answer</p>
            <MarkdownView source={card.answer} image={card.answerImage} className="text-sm" />
          </div>
          {(card.hint || card.explanation || card.tags.length > 0) && (
            <div className="space-y-2 text-sm sm:col-span-2">
              {card.hint && (
                <p>
                  <span className="font-medium">Hint: </span>
                  <span className="text-muted">{card.hint}</span>
                </p>
              )}
              {card.explanation && (
                <div>
                  <span className="font-medium">Explanation</span>
                  <MarkdownView source={card.explanation} className="text-muted" />
                </div>
              )}
              {card.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {card.tags.map((t) => (
                    <Badge key={t}>#{t}</Badge>
                  ))}
                </div>
              )}
            </div>
          )}
          <p className="text-xs text-muted sm:col-span-2">
            {card.srs.reps ? `Reviewed ${card.srs.reps}× · next review ${formatRelative(card.due)}` : 'Not reviewed with spaced repetition yet'} · {card.srs.lapses} lapses
          </p>
        </div>
      )}
    </li>
  );
}
