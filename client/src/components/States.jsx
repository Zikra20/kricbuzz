export function Loading({ label }) {
  return <p className="state" role="status"><span className="spinner" aria-hidden="true" /> {label}</p>;
}

export function Empty({ title, children }) {
  return (
    <div className="state">
      <strong>{title}</strong>
      <span>{children}</span>
    </div>
  );
}

export function ErrorNote({ message }) {
  return message ? <p className="error" role="alert">{message}</p> : null;
}

export function Retry({ message, onRetry }) {
  return (
    <div className="state">
      <ErrorNote message={message} />
      <button type="button" onClick={onRetry}>Retry</button>
    </div>
  );
}
