import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, LogOut, RefreshCw, UserRound } from 'lucide-react';
import { useAuth } from '@/state/auth';
import { useSync } from '@/state/sync';
import { cn } from '@/lib/utils';
import { Menu } from '@/components/ui/Menu';
import { Avatar } from './Avatar';
import { SignOutDialog } from './SignOutDialog';
import { SyncBadge } from './SyncIndicator';

/** Google "G" mark (brand colours are part of Google's sign-in guidelines). */
export function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z" />
    </svg>
  );
}

/**
 * Account entry point. Sidebar: full row (or avatar when collapsed).
 * Phone top bar: avatar only.
 */
export function AccountMenu({ variant, collapsed }: { variant: 'sidebar' | 'topbar'; collapsed?: boolean }) {
  const { cloudEnabled, status, user, signIn, signingIn } = useAuth();
  const { active, syncNow } = useSync();
  const navigate = useNavigate();
  const [signOutOpen, setSignOutOpen] = useState(false);

  if (!cloudEnabled) return null;

  if (status !== 'signedIn' || !user) {
    const loading = status === 'loading' || signingIn;
    if (variant === 'topbar') {
      return (
        <button
          onClick={signIn}
          disabled={loading}
          className="inline-flex h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-accent hover:bg-subtle disabled:opacity-60"
          aria-label="Sign in with Google"
        >
          <LogIn className="h-5 w-5" aria-hidden />
        </button>
      );
    }
    return (
      <button
        onClick={signIn}
        disabled={loading}
        title={collapsed ? 'Sign in with Google' : undefined}
        aria-label="Sign in with Google"
        className={cn(
          'flex min-h-10 w-full items-center gap-2.5 rounded-lg border border-border bg-bg px-2.5 text-sm font-medium text-fg transition-colors hover:border-accent/40 disabled:opacity-60 coarse:min-h-11',
          collapsed && 'justify-center px-0',
        )}
      >
        <GoogleMark className="h-[18px] w-[18px] shrink-0" />
        {!collapsed && <span className="truncate">{loading ? 'Signing in…' : 'Sign in to sync'}</span>}
      </button>
    );
  }

  const items = [
    { label: 'Account & sync', icon: <UserRound className="h-4 w-4" />, onSelect: () => navigate('/settings#account') },
    ...(active ? [{ label: 'Sync now', icon: <RefreshCw className="h-4 w-4" />, onSelect: () => void syncNow().catch(() => undefined) }] : []),
    { label: 'Sign out', icon: <LogOut className="h-4 w-4" />, onSelect: () => setSignOutOpen(true), separatorBefore: true },
  ];

  return (
    <>
      <Menu
        label="Account"
        align={variant === 'topbar' ? 'end' : 'start'}
        items={items}
        trigger={(props) =>
          variant === 'topbar' ? (
            <button {...props} className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-subtle">
              <Avatar name={user.displayName} photoURL={user.photoURL} size="sm" />
            </button>
          ) : (
            <button
              {...props}
              title={collapsed ? user.displayName : undefined}
              className={cn('flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left hover:bg-subtle', collapsed && 'justify-center px-0')}
            >
              <Avatar name={user.displayName} photoURL={user.photoURL} size="sm" />
              {!collapsed && (
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{user.displayName}</span>
                  <SyncBadge className="max-w-full" />
                </span>
              )}
            </button>
          )
        }
      />
      <SignOutDialog open={signOutOpen} onClose={() => setSignOutOpen(false)} />
    </>
  );
}
