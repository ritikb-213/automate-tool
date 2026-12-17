/** The ticket's screenshots, and any that could not be read. */
export default function Screenshots({ items = [], unread = [] }) {
  if (!items.length && !unread.length) return null;
  return (
    <>
      {items.length > 0 && (
        <>
          <strong>Screenshots read ({items.length})</strong>
          <div className="shots">
            {items.map((s, i) => (
              <a key={s.url} className="shots__item" href={s.url} target="_blank" rel="noreferrer">
                <img src={s.url} alt={`Screenshot ${i + 1} (${s.source})`} />
                <span className="muted">{i + 1} · {s.source}</span>
              </a>
            ))}
          </div>
        </>
      )}
      {unread.length > 0 && (
        <div className="notice notice--warn">
          <strong>Could not be read. Open these yourself, or paste the picture into the ticket box:</strong>
          <ul>{unread.map((u) => <li key={u.url}>{u.url}: {u.reason}</li>)}</ul>
        </div>
      )}
    </>
  );
}
