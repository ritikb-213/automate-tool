/** The three platform options. */
export default function PlatformTabs({ platforms, value, onChange }) {
  return (
    <div className="tabs" role="radiogroup" aria-label="Platform">
      {platforms.map((p) => (
        <button key={p.key} type="button" role="radio" aria-checked={value === p.key} className={`tabs__item${value === p.key ? ' tabs__item--active' : ''}`} onClick={() => onChange(p.key)}>{p.name}</button>
      ))}
    </div>
  );
}
