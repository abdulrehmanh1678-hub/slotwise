import { api } from '../api';
import { dateTime } from '../format';
import { useLoad } from '../hooks';
import type { OutboxMessage } from '../types';
import { ErrorNote, Loading } from '../ui';
import type { Studio } from './Admin';

export function MessagesPage({ settings }: Studio) {
  const { data, error } = useLoad(() => api<OutboxMessage[]>('GET', '/owner/messages'), 'messages');
  return (
    <>
      <div className="page-head"><h1>Messages</h1></div>
      <p className="note">
        These are the messages Slotwise writes for each booking. They are kept here and not emailed. The README explains
        how to connect an email provider.
      </p>
      <ErrorNote error={error} />
      {!data && !error && <Loading what="messages" />}
      {data?.length === 0 && <p className="empty">Messages appear here after the first booking.</p>}
      <div className="messages">
        {data?.map((m) => (
          <details key={m.id}>
            <summary>
              <b>{m.subject}</b>
              <span>{m.recipient}</span>
              <time dateTime={m.createdAt}>{dateTime(m.createdAt, settings.timeZone)}</time>
            </summary>
            <pre>{m.body}</pre>
          </details>
        ))}
      </div>
    </>
  );
}
