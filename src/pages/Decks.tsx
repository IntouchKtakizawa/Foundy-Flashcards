import { useDeferredValue, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, CheckSquare, Combine, Folder, FolderInput, FolderPlus, LayoutGrid, Layers, List, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useAllCards, useDecks, useFolders, groupByDeck } from '@/state/data';
import { usePreferences } from '@/state/preferences';
import { useToast } from '@/state/toast';
import { summariseCards, type DeckSummary } from '@/lib/analytics/stats';
import { studyHref } from '@/lib/study/links';
import { cn, plural } from '@/lib/utils';
import { createFolder, deleteFolderWithUndo, mergeDecksWithUndo, renameFolder, setDecksFolder } from '@/db/repo';
import type { Deck } from '@/types';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Field';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { EmptyState, PageHeader, Segmented, Skeleton } from '@/components/ui/misc';
import { DeckCard } from '@/components/deck/DeckCard';
import { useDeckActions } from '@/components/deck/useDeckActions';

type SortKey = 'recent' | 'name' | 'created' | 'cards' | 'mastery' | 'due' | 'studied';
type StatusFilter = 'active' | 'due' | 'archived' | 'all';

export function DecksPage() {
  const decks = useDecks();
  const cards = useAllCards();
  const folders = useFolders();
  const { prefs, update } = usePreferences();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const folderParam = params.get('folder') ?? 'all';
  // Search, filters and sorting live in the address so Back returns to the same view.
  const [query, setQuery] = useState(() => params.get('q') ?? '');
  const search = useDeferredValue(query);
  const tag = params.get('tag') ?? '';
  const status = (params.get('show') ?? 'active') as StatusFilter;
  const sort = (params.get('sort') ?? 'recent') as SortKey;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveFolder, setMoveFolder] = useState('');
  const [folderDialog, setFolderDialog] = useState<{ id: string | null; name: string } | null>(null);
  const [folderDelete, setFolderDelete] = useState<{ id: string; name: string } | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTarget, setMergeTarget] = useState('');
  const { itemsFor, dialogs } = useDeckActions();

  const summaries = useMemo(() => {
    const m = new Map<string, DeckSummary>();
    if (!cards || !decks) return m;
    const by = groupByDeck(cards);
    const now = Date.now();
    for (const d of decks) m.set(d.id, summariseCards(by.get(d.id) ?? [], now));
    return m;
  }, [cards, decks]);

  const allTags = useMemo(() => [...new Set((decks ?? []).flatMap((d) => d.tags))].sort((a, b) => a.localeCompare(b)), [decks]);
  const folderName = useMemo(() => new Map((folders ?? []).map((f) => [f.id, f.name])), [folders]);

  const visible = useMemo(() => {
    if (!decks) return [];
    const q = search.trim().toLowerCase();
    const list = decks.filter((d) => {
      if (status === 'active' && d.archived) return false;
      if (status === 'archived' && !d.archived) return false;
      if (status === 'due' && (d.archived || (summaries.get(d.id)?.due ?? 0) === 0)) return false;
      if (folderParam === 'none' && d.folderId) return false;
      if (folderParam !== 'all' && folderParam !== 'none' && d.folderId !== folderParam) return false;
      if (tag && !d.tags.includes(tag)) return false;
      if (q && ![d.name, d.description, folderName.get(d.folderId ?? '') ?? '', ...d.tags].some((s) => s.toLowerCase().includes(q))) return false;
      return true;
    });
    const s = (d: Deck) => summaries.get(d.id)!;
    const sorters: Record<SortKey, (a: Deck, b: Deck) => number> = {
      recent: (a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt),
      name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
      created: (a, b) => b.createdAt - a.createdAt,
      cards: (a, b) => s(b).total - s(a).total,
      mastery: (a, b) => s(b).masteryPct - s(a).masteryPct,
      due: (a, b) => s(b).due - s(a).due,
      studied: (a, b) => (b.lastStudiedAt ?? 0) - (a.lastStudiedAt ?? 0),
    };
    return list.sort(sorters[sort] ?? sorters.recent);
  }, [decks, search, status, folderParam, tag, sort, summaries, folderName]);

  const selectedDecks = (decks ?? []).filter((d) => selected.has(d.id));
  const toggle = (id: string, v: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (v) next.add(id);
      else next.delete(id);
      return next;
    });

  const setParam = (key: string, value: string, fallback: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === fallback) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
  const setFolder = (id: string) => setParam('folder', id, 'all');
  const onQuery = (v: string) => {
    setQuery(v);
    setParam('q', v, '');
  };

  const activeFilters = (folderParam !== 'all' ? 1 : 0) + (status !== 'active' ? 1 : 0) + (tag ? 1 : 0) + (query ? 1 : 0);
  const currentFolder = (folders ?? []).find((f) => f.id === folderParam);
  const resetFilters = () => {
    setQuery('');
    setParams({}, { replace: true });
  };

  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (e) {
      toast.error('That did not work', (e as Error).message);
    }
  };

  if (!decks || !cards || !folders) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading decks">
        <Skeleton className="h-8 w-40" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      </div>
    );
  }

  const view = prefs.deckView;

  return (
    <div>
      <PageHeader
        title="My decks"
        description={`${plural(decks.filter((d) => !d.archived).length, 'active deck')} · ${plural(cards.length, 'card')}`}
        actions={
          <>
            <Button variant="ghost" title="Recently deleted" icon={<Trash2 className="h-4 w-4" />} onClick={() => navigate('/trash')}>
              <span className="sr-only lg:not-sr-only">Recently deleted</span>
            </Button>
            <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => navigate('/import')}>
              Import cards
            </Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => navigate('/decks/new')}>
              New deck
            </Button>
          </>
        }
      />

      {decks.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-5 w-5" />}
          title="No decks yet"
          description="Create your first deck by hand, or paste a document with QuickImport to generate dozens of cards in seconds."
          action={
            <>
              <Button icon={<Plus className="h-4 w-4" />} onClick={() => navigate('/decks/new')}>
                Create deck
              </Button>
              <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => navigate('/import')}>
                Import cards
              </Button>
              <Button variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => navigate('/trash')}>
                Recently deleted
              </Button>
            </>
          }
        />
      ) : (
        <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start lg:gap-6">
        {/* Folders: a rail on wide screens, a scrolling row of chips on phones and tablets. */}
        <nav aria-label="Folders" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 lg:sticky lg:top-6 lg:mx-0 lg:mb-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0">
          {[
            { id: 'all', name: 'All decks', count: decks.length },
            ...folders.map((f) => ({ id: f.id, name: f.name, count: decks.filter((d) => d.folderId === f.id).length })),
            ...(folders.length ? [{ id: 'none', name: 'Not in a folder', count: decks.filter((d) => !d.folderId).length }] : []),
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFolder(f.id)}
              aria-current={folderParam === f.id ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-9 shrink-0 items-center gap-2 rounded-full border px-3 text-sm coarse:min-h-11 lg:w-full lg:rounded-lg lg:border-transparent',
                folderParam === f.id ? 'border-accent/40 bg-accent-soft font-medium text-accent' : 'border-border text-muted hover:bg-subtle hover:text-fg',
              )}
            >
              {f.id === 'all' ? <Layers className="h-4 w-4 shrink-0" aria-hidden /> : <Folder className="h-4 w-4 shrink-0" aria-hidden />}
              <span className="max-w-[10rem] truncate lg:max-w-none lg:flex-1 lg:text-left">{f.name}</span>
              <span className="text-xs tabular-nums opacity-70">{f.count}</span>
            </button>
          ))}
          <Button size="sm" variant="ghost" className="lg:justify-start" icon={<FolderPlus className="h-4 w-4" />} onClick={() => setFolderDialog({ id: null, name: '' })}>
            New folder
          </Button>
        </nav>

        <section aria-label="Decks" className="min-w-0">
          <div className="mb-3 flex flex-col gap-2 xl:flex-row xl:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search names, tags, folders" aria-label="Search decks" type="search" className="input-base pl-9" />
            </div>
            <div className="grid grid-cols-2 gap-2 xl:flex">
              <Select aria-label="Show" value={status} onChange={(e) => setParam('show', e.target.value, 'active')} wrapClassName="min-w-0" className="w-full">
                <option value="active">Active decks</option>
                <option value="due">Cards to review</option>
                <option value="archived">Archived</option>
                <option value="all">Everything</option>
              </Select>
              <Select aria-label="Sort by" value={sort} onChange={(e) => setParam('sort', e.target.value, 'recent')} wrapClassName="min-w-0" className="w-full">
                <option value="recent">Recent</option>
                <option value="studied">Recently studied</option>
                <option value="name">Name</option>
                <option value="created">Newest</option>
                <option value="cards">Most cards</option>
                <option value="due">Most to review</option>
                <option value="mastery">Most learned</option>
              </Select>
            </div>
          </div>

          {allTags.length > 0 && (
            <div className="-mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filter by tag">
              {allTags.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tag === t}
                  onClick={() => setParam('tag', tag === t ? '' : t, '')}
                  className={cn('min-h-8 shrink-0 rounded-full border px-2.5 text-xs font-medium coarse:min-h-11 coarse:px-3.5', tag === t ? 'border-accent/40 bg-accent-soft text-accent' : 'border-border bg-surface text-muted hover:text-fg')}
                >
                  #{t}
                </button>
              ))}
            </div>
          )}

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <p className="mr-auto text-xs text-muted" role="status">
              {plural(visible.length, 'deck')}
              {activeFilters > 0 && (
                <button type="button" onClick={resetFilters} className="ml-2 min-h-8 font-semibold text-accent hover:underline coarse:min-h-11">
                  Clear filters
                </button>
              )}
            </p>
            {currentFolder && (
              <>
                <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setFolderDialog({ id: currentFolder.id, name: currentFolder.name })}>
                  Rename folder
                </Button>
                <Button size="sm" variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setFolderDelete({ id: currentFolder.id, name: currentFolder.name })}>
                  Delete folder
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant={selecting ? 'soft' : 'outline'}
              icon={<CheckSquare className="h-4 w-4" />}
              onClick={() => {
                setSelecting((v) => !v);
                setSelected(new Set());
              }}
              aria-pressed={selecting}
            >
              {selecting ? 'Done' : 'Select'}
            </Button>
            <Segmented
              size="sm"
              label="Layout"
              value={view}
              onChange={(v) => update({ deckView: v })}
              options={[
                { value: 'grid', label: <span className="sr-only">Cards</span>, icon: <LayoutGrid className="h-4 w-4" aria-hidden /> },
                { value: 'list', label: <span className="sr-only">List</span>, icon: <List className="h-4 w-4" aria-hidden /> },
              ]}
            />
          </div>

          {/* Selection bar */}
          {selecting && (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-accent/30 bg-accent-soft px-3 py-2" role="region" aria-label="Selected decks">
              <span className="text-sm font-medium text-accent">{selected.size ? `${plural(selected.size, 'deck')} selected` : 'Tap decks to select them'}</span>
              <div className="ml-auto flex flex-wrap gap-2">
                <Button size="sm" icon={<BookOpen className="h-3.5 w-3.5" />} disabled={!selected.size} onClick={() => navigate(studyHref({ deckIds: [...selected], mode: prefs.defaultStudyMode }))}>
                  Study together
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Combine className="h-3.5 w-3.5" />}
                  disabled={selected.size < 2}
                  onClick={() => {
                    setMergeTarget([...selected][0]);
                    setMergeOpen(true);
                  }}
                >
                  Merge
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<FolderInput className="h-3.5 w-3.5" />}
                  disabled={!selected.size}
                  onClick={() => {
                    setMoveFolder('');
                    setMoveOpen(true);
                  }}
                >
                  Move to folder
                </Button>
              </div>
            </div>
          )}

          {visible.length === 0 ? (
            <EmptyState icon={<Search className="h-5 w-5" />} title="No decks match" description="Try a different search, folder or filter." action={<Button variant="outline" onClick={resetFilters}>Show all decks</Button>} />
          ) : view === 'grid' ? (
            <div className="grid gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visible.map((d) => (
                <DeckCard key={d.id} view="grid" deck={d} summary={summaries.get(d.id)!} folderName={d.folderId ? folderName.get(d.folderId) : undefined} menuItems={itemsFor(d)} selected={selected.has(d.id)} onSelect={selecting ? (v) => toggle(d.id, v) : undefined} />
              ))}
            </div>
          ) : (
            <div className="panel divide-y divide-border overflow-hidden">
              {visible.map((d) => (
                <DeckCard key={d.id} view="list" deck={d} summary={summaries.get(d.id)!} folderName={d.folderId ? folderName.get(d.folderId) : undefined} menuItems={itemsFor(d)} selected={selected.has(d.id)} onSelect={selecting ? (v) => toggle(d.id, v) : undefined} />
              ))}
            </div>
          )}
        </section>
        </div>
      )}

      {dialogs}

      <Dialog
        open={!!folderDialog}
        onClose={() => setFolderDialog(null)}
        title={folderDialog?.id ? 'Rename folder' : 'New folder'}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setFolderDialog(null)}>
              Cancel
            </Button>
            <Button
              disabled={!folderDialog?.name.trim()}
              onClick={async () => {
                if (!folderDialog) return;
                if (folderDialog.id) await renameFolder(folderDialog.id, folderDialog.name);
                else {
                  const f = await createFolder(folderDialog.name);
                  setFolder(f.id);
                }
                toast.success(folderDialog.id ? 'Folder renamed' : 'Folder created');
                setFolderDialog(null);
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <Input label="Folder name" value={folderDialog?.name ?? ''} maxLength={60} onChange={(e) => setFolderDialog((f) => (f ? { ...f, name: e.target.value } : f))} data-autofocus />
      </Dialog>

      <ConfirmDialog
        open={!!folderDelete}
        onClose={() => setFolderDelete(null)}
        title="Delete folder?"
        confirmLabel="Delete folder"
        destructive
        description={<>The folder “{folderDelete?.name}” will be removed. Its decks are kept, just no longer in a folder.</>}
        onConfirm={async () => {
          if (!folderDelete) return;
          await attempt(async () => {
            const undo = await deleteFolderWithUndo(folderDelete.id);
            if (folderParam === folderDelete.id) setFolder('all');
            toast.success('Folder deleted', undefined, { label: 'Undo', onClick: () => void attempt(undo) });
            setFolderDelete(null);
          });
        }}
      />

      <Dialog
        open={moveOpen}
        onClose={() => setMoveOpen(false)}
        title={`Move ${plural(selected.size, 'deck')}`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setMoveOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                attempt(async () => {
                  await setDecksFolder([...selected], moveFolder || null);
                  toast.success(moveFolder ? 'Decks moved to folder' : 'Decks removed from folders');
                  setSelected(new Set());
                  setSelecting(false);
                  setMoveOpen(false);
                })
              }
            >
              Move
            </Button>
          </>
        }
      >
        <Select label="Folder" value={moveFolder} onChange={(e) => setMoveFolder(e.target.value)}>
          <option value="">No folder</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
      </Dialog>

      <Dialog
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title="Merge decks"
        description="Cards and study history from the other selected decks move into the deck you choose, and the other decks are removed. Undo is offered for a few seconds; afterwards only the removed decks' names and details stay in Recently deleted, not their card membership. Shared links on removed decks are not switched off."
        footer={
          <>
            <Button variant="outline" onClick={() => setMergeOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                await attempt(async () => {
                  const { moved, undo } = await mergeDecksWithUndo(mergeTarget, [...selected]);
                  toast.success('Decks merged', `${plural(moved, 'card')} moved.`, {
                    label: 'Undo',
                    onClick: () => void attempt(async () => {
                      await undo();
                      toast.success('Merge undone');
                    }),
                  });
                  setSelected(new Set());
                  setSelecting(false);
                  setMergeOpen(false);
                });
              }}
            >
              Merge {selected.size} decks
            </Button>
          </>
        }
      >
        <Select label="Keep this deck" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
          {selectedDecks.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} ({summaries.get(d.id)?.total ?? 0} cards)
            </option>
          ))}
        </Select>
      </Dialog>
    </div>
  );
}
