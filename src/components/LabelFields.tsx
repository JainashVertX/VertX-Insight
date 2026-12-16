'use client';

import { PURPOSES, TIME_DIMENSIONS, type TimeDimension } from '@/lib/types';

export function LabelFields({
  timeDimension,
  purpose,
  onChange,
}: {
  timeDimension: TimeDimension;
  purpose?: string;
  onChange: (v: { timeDimension: TimeDimension; purpose?: string }) => void;
}) {
  return (
    <div className="stack">
      <div>
        <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>
          TIJDSDIMENSIE <span className="muted">(verplicht)</span>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {TIME_DIMENSIONS.map((t) => (
            <button
              key={t}
              type="button"
              className={`chip chip-toggle ${timeDimension === t ? 'on' : ''}`}
              onClick={() => onChange({ timeDimension: t, purpose })}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>
          DOEL <span className="muted">(optioneel)</span>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {PURPOSES.map((p) => (
            <button
              key={p}
              type="button"
              className={`chip chip-toggle ${purpose === p ? 'on' : ''}`}
              onClick={() => onChange({ timeDimension, purpose: purpose === p ? undefined : p })}
            >
              {p}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
