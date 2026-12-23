import { type ReactNode, useEffect } from 'react';
import { api } from '../api';
import { applyAccent } from '../color';
import { useLoad } from '../hooks';
import type { Shop } from '../types';
import { Button, ErrorNote, Link, Loading } from '../ui';

/** Header and footer of the customer pages, with the business loaded. */
export function Shell({ title, children }: { title: string; children: (shop: Shop) => ReactNode }) {
  const { data, error, reload } = useLoad(() => api<Shop>('GET', '/business'), 'business');
  useEffect(() => {
    if (!data) return;
    applyAccent(data.business.accent);
    document.title = `${title} | ${data.business.name}`;
  }, [data, title]);

  if (error && !data) {
    return (
      <main className="narrow">
        <ErrorNote error={error} />
        <Button onClick={reload}>Try again</Button>
      </main>
    );
  }
  if (!data) return <Loading what="the booking page" />;
  const { business } = data;
  return (
    <div className="shop">
      <header className="shop-head">
        <Link href="/" className="shop-name">{business.name}</Link>
        {business.tagline && <p>{business.tagline}</p>}
      </header>
      <main>{children(data)}</main>
      <footer className="shop-foot">
        {business.address && <span>{business.address}</span>}
        <Link href="/admin">Owner sign-in</Link>
      </footer>
    </div>
  );
}
