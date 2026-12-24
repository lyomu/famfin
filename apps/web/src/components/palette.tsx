import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from './ui';

/** Ctrl/Cmd+K: jump to a page or search transactions. */
export function CommandPalette({
  pages,
  close,
}: {
  pages: readonly (readonly [string, string, ...unknown[]])[];
  close: () => void;
}) {
  const [query, setQuery] = useState(''),
    [index, setIndex] = useState(0),
    navigate = useNavigate();
  const term = query.trim();
  const results = [
    ...pages
      .filter(([, label]) => label.toLowerCase().includes(term.toLowerCase()))
      .map(([path, label]) => ({ to: path, label, hint: 'Page' })),
    ...(term
      ? [
          {
            to: `/transactions?q=${encodeURIComponent(term)}`,
            label: `Search transactions for “${term}”`,
            hint: 'Search',
          },
        ]
      : []),
  ];
  const active = Math.min(index, results.length - 1);
  function choose(to: string) {
    close();
    navigate(to);
  }
  return (
    <Modal title="Search and jump to" onClose={close}>
      <div className="palette-body">
        <input
          className="search"
          style={{ width: '100%' }}
          aria-label="Search pages and transactions"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={results[active] ? `palette-${active}` : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setIndex((active + step + results.length) % results.length);
            } else if (e.key === 'Enter' && results[active]) choose(results[active].to);
          }}
        />
        <div className="palette">
          <ul id="palette-results" role="listbox" aria-label="Results">
            {results.map((r, i) => (
              <li key={r.to} role="presentation">
                <button
                  type="button"
                  role="option"
                  id={`palette-${i}`}
                  aria-selected={i === active}
                  onClick={() => choose(r.to)}
                >
                  {r.label}
                  <small>{r.hint}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Modal>
  );
}
