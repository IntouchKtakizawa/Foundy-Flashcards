import { pruneTrash } from '@/db/trash';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen, Search, Settings, WifiOff } from 'lucide-react';
import { NAV_ITEMS, SECONDARY_NAV } from './nav';
import { Wordmark, LogoMark } from './Logo';
import { GlobalSearch } from './GlobalSearch';
import { UpdatePrompt } from './UpdatePrompt';
import { ReminderBanner } from './ReminderBanner';
import { usePreferences } from '@/state/preferences';
import { cn, isTypingTarget } from '@/lib/utils';
import { Kbd } from '@/components/ui/misc';
import { AccountMenu } from '@/components/account/AccountMenu';
import { useAuth } from '@/state/auth';

function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function AppShell() {
  const { prefs, update } = usePreferences();
  const collapsed = prefs.sidebarCollapsed;
  const [searchOpen, setSearchOpen] = useState(false);
  const location = useLocation();
  const online = useOnline();
  const { cloudEnabled } = useAuth();
  // The phone bar has room for five destinations; Import is reachable from Home and Decks.
  const phoneNav = NAV_ITEMS.filter((i) => !(i as { hideOnPhone?: boolean }).hideOnPhone).slice(0, 5);
  // A study session is "focus mode" on phones: no top or bottom bars competing with the card.
  const isSession = location.pathname.startsWith('/study/session');
  // Expire old "Recently deleted" copies even if that page is never opened.
  useEffect(() => {
    void pruneTrash().catch(() => undefined);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === '/' && !isTypingTarget(e.target) && prefs.keyboardShortcuts && !isSession) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prefs.keyboardShortcuts, isSession]);

  const sideLink = (isActive: boolean) =>
    cn(
      'group flex min-h-10 items-center gap-3 rounded-lg px-2.5 text-sm font-medium coarse:min-h-11',
      collapsed && 'justify-center px-0',
      isActive ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-subtle hover:text-fg',
    );

  return (
    <div className="flex min-h-screen bg-bg safe-x">
      {/* HashRouter owns the URL hash, so move focus instead of following "#main". */}
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
        className="sr-only z-[70] rounded-lg bg-accent px-3 py-2 text-accent-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>

      {/* Tablet / desktop sidebar (hidden in a study session, which has its own exit) */}
      {!isSession && (
      <aside
        className={cn(
          'sticky top-0 hidden h-screen shrink-0 flex-col overflow-y-auto border-r border-border bg-surface transition-[width] duration-200 md:flex',
          collapsed ? 'w-[68px]' : 'w-56',
        )}
        aria-label="Primary"
      >
        <div className={cn('flex h-16 items-center border-b border-border', collapsed ? 'justify-center px-2' : 'px-4')}>
          <Link to="/" className="rounded-lg" aria-label="Foundy Flashcards home">
            <Wordmark collapsed={collapsed} />
          </Link>
        </div>
        <div className={cn('px-3 pt-3', collapsed && 'px-2')}>
          <button
            onClick={() => setSearchOpen(true)}
            className={cn(
              'flex h-10 w-full items-center gap-2 rounded-lg border border-border bg-bg text-sm text-muted transition-colors hover:border-accent/40 hover:text-fg coarse:h-11',
              collapsed ? 'justify-center' : 'px-2.5',
            )}
            aria-label="Search cards and decks (Ctrl+K)"
            title="Search (Ctrl+K)"
          >
            <Search className="h-4 w-4" aria-hidden />
            {!collapsed && (
              <>
                <span className="flex-1 text-left">Search</span>
                <Kbd>⌘K</Kbd>
              </>
            )}
          </button>
        </div>
        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} title={collapsed ? item.label : undefined} className={({ isActive }) => sideLink(isActive)}>
              <item.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
              {collapsed ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
            </NavLink>
          ))}
        </nav>
        <div className={cn('space-y-1 border-t border-border p-3', collapsed && 'px-2')}>
          {cloudEnabled && (
            <div className="pb-2">
              <AccountMenu variant="sidebar" collapsed={collapsed} />
            </div>
          )}
          {!online && !collapsed && (
            <div className="mb-2 flex items-center gap-2 rounded-lg bg-warning/10 px-2.5 py-2 text-xs font-medium text-warning">
              <WifiOff className="h-3.5 w-3.5" aria-hidden /> Offline — everything still works{cloudEnabled ? ', changes sync later' : ''}
            </div>
          )}
          {!online && collapsed && <WifiOff className="mx-auto h-4 w-4 text-warning" aria-label="Offline" />}
          {SECONDARY_NAV.map((item) => (
            <NavLink key={item.to} to={item.to} title={collapsed ? item.label : undefined} className={({ isActive }) => sideLink(isActive)}>
              <item.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
              {collapsed ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
            </NavLink>
          ))}
          <button
            onClick={() => update({ sidebarCollapsed: !collapsed })}
            className={cn('flex min-h-10 w-full items-center gap-3 rounded-lg px-2.5 text-sm text-muted hover:bg-subtle hover:text-fg coarse:min-h-11', collapsed && 'justify-center px-0')}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" aria-hidden /> : <PanelLeftClose className="h-[18px] w-[18px]" aria-hidden />}
            {!collapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phone top bar. Not sticky on short (landscape) screens, to leave room for content. */}
        {!isSession && (
          <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur safe-top md:hidden [@media(max-height:500px)]:static">
            <div className="flex h-14 items-center justify-between pl-4 pr-2">
              <Link to="/" className="flex min-h-11 items-center gap-2" aria-label="Foundy Flashcards home">
                <LogoMark className="h-7 w-7" />
                <span className="text-[15px] font-semibold tracking-tight">Foundy</span>
              </Link>
              <div className="flex items-center">
                {!online && <WifiOff className="mr-2 h-4 w-4 text-warning" aria-label="Offline" />}
                <button onClick={() => setSearchOpen(true)} className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg" aria-label="Search cards and decks">
                  <Search className="h-5 w-5" />
                </button>
                <NavLink
                  to="/settings"
                  className={({ isActive }) => cn('inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-subtle', isActive ? 'text-accent' : 'text-muted hover:text-fg')}
                  aria-label="Settings"
                >
                  <Settings className="h-5 w-5" />
                </NavLink>
                <AccountMenu variant="topbar" />
              </div>
            </div>
          </header>
        )}

        <main id="main" tabIndex={-1} className="flex-1 outline-none">
          <div
            className={cn(
              'mx-auto w-full px-4 sm:px-6 md:pb-10 md:pt-8 lg:px-8',
              isSession ? 'max-w-5xl pb-6 pt-[max(1rem,env(safe-area-inset-top))]' : 'max-w-6xl pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-5',
            )}
          >
            {!isSession && <ReminderBanner />}
            <Outlet />
          </div>
        </main>
      </div>

      {/* Phone bottom navigation (thumb zone). Hidden while studying. */}
      {!isSession && (
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 backdrop-blur safe-bottom safe-x md:hidden" aria-label="Main navigation">
          <div className="mx-auto grid max-w-lg grid-cols-5">
            {phoneNav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn('flex min-h-[60px] flex-col items-center justify-center gap-1 text-[11px] font-medium', isActive ? 'text-accent' : 'text-muted hover:text-fg')
                }
              >
                {({ isActive }) => (
                  <>
                    <span className={cn('flex h-7 w-12 items-center justify-center rounded-full', isActive && 'bg-accent-soft')}>
                      <item.icon className="h-5 w-5" aria-hidden />
                    </span>
                    {item.short ?? item.label}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </nav>
      )}

      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      <UpdatePrompt />
    </div>
  );
}
