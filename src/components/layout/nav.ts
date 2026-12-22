import { ChartColumn, Compass, GraduationCap, House, Info, Layers, Settings, Trash2, Upload, type LucideIcon } from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  /** Shorter label for the mobile bottom bar. */
  short?: string;
  icon: LucideIcon;
  end?: boolean;
  /** Left out of the phone bottom bar (which holds five items). */
  hideOnPhone?: boolean;
}

/**
 * The five places people actually go. "Create deck" lives on Home and Decks as a
 * button rather than a destination, which keeps the menu short.
 */
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/decks', label: 'My decks', short: 'Decks', icon: Layers },
  { to: '/study', label: 'Study', icon: GraduationCap },
  { to: '/explore', label: 'Explore', icon: Compass },
  { to: '/import', label: 'Import cards', short: 'Import', icon: Upload, hideOnPhone: true },
  { to: '/stats', label: 'Progress', icon: ChartColumn },
];

/** Shown smaller, at the bottom of the sidebar (phones reach these from the top bar and Settings). */
export const SECONDARY_NAV: NavItem[] = [
  { to: '/trash', label: 'Recently deleted', icon: Trash2 },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/about', label: 'About', icon: Info },
];
