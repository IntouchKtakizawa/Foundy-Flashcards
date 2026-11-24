import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, CheckSquare, Combine, Folder, FolderPlus, LayoutGrid, Layers, List, Pencil, Plus, Search, SlidersHorizontal, Trash2, Upload } from 'lucide-react';
import { useAllCards, useDecks, useFolders, groupByDeck } from '@/state/data';
import { usePreferences } from '@/state/preferences';
import { useToast } from '@/state/toast';
import { summariseCards, type DeckSummary } from '@/lib/analytics/stats';
import { studyHref } from '@/lib/study/links';
import { cn, plural } from '@/lib/utils';
import { createFolder, deleteFolder, mergeDecks, renameFolder } from '@/db/repo';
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
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [status, setStatus] = useState<StatusFilter>('active');
  const [sort, setSort] = useState<SortKey>('recent');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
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
    const q = query.trim().toLowerCase();
    const list = decks.filter((d) => {
      if (status === 'active' && d.archived) return false;
      if (status === 'archived' && !d.archived) return false;
      if (status === 'due' && (d.archived || (summaries.get(d.id)?.due ?? 0) === 0)) return false;
      if (folderParam === 'none' && d.folderId) return false;
      if (folderParam !== 'all' && folderParam !== 'none' && d.folderId !== folderParam) return false;
      if (tag && !d.tags.includes(tag)) return false;
      if (q && ![d.name, d.description, ...d.tags].some((s) => s.toLowerCase().includes(q))) return false;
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
    return list.sort(sorters[sort]);
  }, [decks, query, status, folderParam, tag, sort, summaries]);

  const selectedDecks = (decks ?? []).filter((d) => selected.has(d.id));
  const toggle = (id: string, v: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (v) next.add(id);
      else next.delete(id);
      return next;
    });

  const setFolder = (id: string) => {
    const next = new URLSearchParams(params);
    if (id === 'all') next.delete('folder');
    else next.set('folder', id);
    setParams(next, { replace: true });
  };

  const activeFilters = (folderParam !== 'all' ? 1 : 0) + (status !== 'active' ? 1 : 0) + (tag ? 1 : 0) + (sort !== 'recent' ? 1 : 0);
  const currentFolder = (folders ?? []).find((f) => f.id === folderParam);
  const resetFilters = () => {
    setQuery('');
    setTag('');
    setStatus('active');
    setSort('recent');
    setFolder('all');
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
            </>
          }
        />
      ) : (
        <section aria-label="Decks">
          {/* Toolbar: search is always visible; filters, folders and multi-select are tucked away. */}
          <div className="mb-3 flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search decks" aria-label="Search decks" type="search" className="input-base pl-9" />
            </div>
            <Button
              variant={filtersOpen || activeFilters ? 'soft' : 'outline'}
              icon={<SlidersHorizontal className="h-4 w-4" />}
              onClick={() => setFiltersOpen((o) => !o)}
              aria-expanded={filtersOpen}
              aria-controls="deck-filters"
            >
              <span className="hidden sm:inline">Filters</span>
              <span className="sr-only sm:hidden">Filters and sorting</span>
              {activeFilters > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-accent-fg">{activeFilters}</span>}
            </Button>
            <Button
              variant={selecting ? 'soft' : 'outline'}
              icon={<CheckSquare className="h-4 w-4" />}
              onClick={() => {
                setSelecting((v) => !v);
                setSelected(new Set());
              }}
              aria-pressed={selecting}
            >
              <span className="hidden sm:inline">{selecting ? 'Done' : 'Select'}</span>
              <span className="sr-only sm:hidden">{selecting ? 'Stop selecting' : 'Select decks'}</span>
            </Button>
          </div>

          {filtersOpen && (
            <div id="deck-filters" className="panel mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <Select label="Folder" value={folderParam} onChange={(e) => setFolder(e.target.value)}>
                <option value="all">All decks ({decks.length})</option>
                <option value="none">Not in a folder ({decks.filter((d) => !d.folderId).length})</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({decks.filter((d) => d.folderId === f.id).length})
                  </option>
                ))}
              </Select>
              <Select label="Show" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
                <option value="active">Active decks</option>
                <option value="due">Decks with cards to review</option>
                <option value="archived">Archived decks</option>
                <option value="all">Everything</option>
              </Select>
              <Select label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="recent">Recently opened</option>
                <option value="studied">Recently studied</option>
                <option value="name">Name</option>
                <option value="created">Newest</option>
                <option value="cards">Most cards</option>
                <option value="due">Most to review</option>
                <option value="mastery">Most learned</option>
              </Select>
              {allTags.length > 0 ? (
                <Select label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}>
                  <option value="">Any tag</option>
                  {allTags.map((t) => (
                    <option key={t} value={t}>
                      #{t}
                    </option>
                  ))}
                </Select>
              ) : (
                <div className="hidden lg:block" />
              )}
              <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
                <Segmented
                  label="Layout"
                  value={view}
                  onChange={(v) => update({ deckView: v })}
                  options={[
                    { value: 'grid', label: 'Cards', icon: <LayoutGrid className="h-4 w-4" aria-hidden /> },
                    { value: 'list', label: 'List', icon: <List className="h-4 w-4" aria-hidden /> },
                  ]}
                />
                <div className="ml-auto flex flex-wrap gap-2">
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
                  <Button size="sm" variant="outline" icon={<FolderPlus className="h-3.5 w-3.5" />} onClick={() => setFolderDialog({ id: null, name: '' })}>
                    New folder
                  </Button>
                  {activeFilters > 0 && (
                    <Button size="sm" variant="ghost" onClick={resetFilters}>
                      Reset
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Folder shortcuts — only when the person actually uses folders. */}
          {folders.length > 0 && !filtersOpen && (
            <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0" role="group" aria-label="Folders">
              {[{ id: 'all', name: 'All' }, ...folders.map((f) => ({ id: f.id, name: f.name })), { id: 'none', name: 'Not in a folder' }].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFolder(f.id)}
                  aria-pressed={folderParam === f.id}
                  className={cn(
                    'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm coarse:min-h-11',
                    folderParam === f.id ? 'border-accent/40 bg-accent-soft font-medium text-accent' : 'border-border bg-surface text-muted hover:text-fg',
                  )}
                >
                  {f.id !== 'all' && f.id !== 'none' && <Folder className="h-3.5 w-3.5" aria-hidden />}
                  {f.name}
                </button>
              ))}
            </div>
          )}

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
              </div>
            </div>
          )}

          {visible.length === 0 ? (
            <EmptyState icon={<Search className="h-5 w-5" />} title="No decks match" description="Try a different search, folder or filter." action={<Button variant="outline" onClick={resetFilters}>Show all decks</Button>} />
          ) : view === 'grid' ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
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
          {!selecting && decks.length > 1 && (
            <p className="mt-4 text-xs text-muted">
              Tip: use <span className="font-medium text-fg">Select</span> to study several decks together.
            </p>
          )}
        </section>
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
        description={<>The folder “{folderDelete?.name}” will be removed. Its decks are kept and moved to Unfiled.</>}
        onConfirm={async () => {
          if (!folderDelete) return;
          await deleteFolder(folderDelete.id);
          if (folderParam === folderDelete.id) setFolder('all');
          toast.success('Folder deleted');
          setFolderDelete(null);
        }}
      />

      <Dialog
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title="Merge decks"
        description="Cards from the other selected decks move into the deck you choose. The other decks are then deleted. Study history is kept."
        footer={
          <>
            <Button variant="outline" onClick={() => setMergeOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                const moved = await mergeDecks(mergeTarget, [...selected].filter((id) => id !== mergeTarget));
                toast.success('Decks merged', `${plural(moved, 'card')} moved.`);
                setSelected(new Set());
                setMergeOpen(false);
                navigate(`/decks/${mergeTarget}`);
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
