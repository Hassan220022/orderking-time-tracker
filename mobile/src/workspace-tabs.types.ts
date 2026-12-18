import type { ReactNode } from 'react';

export const workspaceTabs = [
  { key: 'clock', label: 'Clock' },
  { key: 'shifts', label: 'Shifts' },
  { key: 'history', label: 'History' },
  { key: 'profile', label: 'Profile' },
] as const;

export type Tab = (typeof workspaceTabs)[number]['key'];

export type WorkspaceTabsProps = {
  selected: Tab;
  onSelect: (tab: Tab) => void;
  screens: Record<Tab, ReactNode>;
};
