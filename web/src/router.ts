import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
window.addEventListener('popstate', notify);

export function navigate(path: string): void {
  history.pushState(null, '', path);
  window.scrollTo(0, 0);
  notify();
}

export const usePath = (): string =>
  useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => location.pathname,
  );
