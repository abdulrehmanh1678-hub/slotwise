import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import './styles.css';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BookingPage } from './booking/BookingPage';
import { ManagePage } from './booking/ManagePage';
import { usePath } from './router';
import { Link, Loading } from './ui';

// Customers never download the dashboard.
const Admin = lazy(() => import('./admin/Admin'));

function App() {
  const path = usePath();
  if (path === '/') return <BookingPage />;
  if (path.startsWith('/manage/')) return <ManagePage token={path.slice('/manage/'.length)} />;
  if (path === '/admin' || path.startsWith('/admin/')) {
    return (
      <Suspense fallback={<Loading what="the dashboard" />}>
        <Admin />
      </Suspense>
    );
  }
  return (
    <main className="narrow">
      <h1>Page not found</h1>
      <p>
        <Link href="/">Go to the booking page</Link>
      </p>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
