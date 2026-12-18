import { useId } from 'react';

/** The TaskFixer mark: a rounded tile holding a check that turns into a spark. */
export function LogoMark({ size = 32 }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="TaskFixer" focusable="false">
      <defs>
        <linearGradient id={`g${id}`} x1="6" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#7c6cff" />
          <stop offset="0.55" stopColor="#5b3df0" />
          <stop offset="1" stopColor="#2f1fc2" />
        </linearGradient>
        <radialGradient id={`h${id}`} cx="0.25" cy="0.1" r="0.8">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.38" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="48" height="48" rx="14" fill={`url(#g${id})`} />
      <rect width="48" height="48" rx="14" fill={`url(#h${id})`} />
      <path d="M13.5 25.5l7 7L34 17" fill="none" stroke="#fff" strokeWidth="5.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M37.5 6.5l1.3 3.2 3.2 1.3-3.2 1.3-1.3 3.2-1.3-3.2L33 11l3.2-1.3z" fill="#5eead4" />
    </svg>
  );
}

export default function Logo({ size = 32, wordmark = true, className = '' }) {
  return (
    <span className={`logo ${className}`}>
      <LogoMark size={size} />
      {wordmark && <span className="logo__word">Task<b>Fixer</b></span>}
    </span>
  );
}
