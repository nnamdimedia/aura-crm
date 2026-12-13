import { tempColor, tierLabel, formatDate, daysSince, tempInfo } from '../lib/helpers';

const SIGNALS = {
  ACT_NOW:            { label: 'ACT NOW',       color: '#EF5350', icon: '⚡' },
  FOLLOW_UP_DUE:      { label: 'FOLLOW UP DUE', color: '#FFB74D', icon: '🚩' },
  RELATIONSHIP_CHECK: { label: 'CHECK IN',      color: '#81C784', icon: '🔄' },
};

const TRENDS = {
  up:   { arrow: '↗', color: '#03DAC6', title: 'Warming vs 7 days ago' },
  down: { arrow: '↘', color: '#CF6679', title: 'Cooling vs 7 days ago' },
  flat: { arrow: '→', color: '#666666', title: 'Steady vs 7 days ago' },
};

const chip = {
  fontSize: '.55rem',
  color: 'var(--text-muted)',
  background: 'var(--bg-primary)',
  border: '1px solid var(--border)',
  padding: '2px 6px',
  borderRadius: 3,
  fontWeight: 700,
};

function tally(days) {
  if (days === null || days === undefined) return '';
  if (days === 0) return 'today';
  return `${days} day${days === 1 ? '' : 's'}`;
}

export default function ContactCard({
  contact,
  signal,
  extraChips = [],
  showEntry = false,
  onDeepDive,
  onRefresh180,
  onClick,
}) {
  const c = contact;
  const computed = tempInfo(c);
  const sig = typeof signal === 'string' ? SIGNALS[signal] : signal || null;
  const tr = TRENDS[c.trend || computed.trend] || TRENDS.flat;
  const temp = Number(c.live_temp ?? computed.temp ?? c.current_temp ?? 0);
  const encounterCount = c.encounterCount ?? computed.encounterCount ?? 1;
  const isSnowflakeRefreshed = c.isSnowflakeRefreshed ?? computed.isSnowflakeRefreshed ?? false;
  const stage = c.retentionStage ?? computed.stage;
  const deepDiveEligible = c.deepDiveEligible ?? computed.deepDiveEligible;
  const daysOnFrozen = c.daysOnFrozen ?? computed.daysOnFrozen ?? 0;
  const entryDate = c.encounter_date || c.created_at;
  const hours = Number(c.window_hours_remaining);

  return (
    <div className="card" onClick={onClick}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: '.88rem' }}>{c.full_name}</div>
          {c.company_node && (
            <div style={{ fontSize: '.72rem', color: 'var(--accent-silver)', marginTop: 2 }}>
              {c.company_node}
            </div>
          )}
          {c.job_title && (
            <div style={{ fontSize: '.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
              {c.job_title}
            </div>
          )}
        </div>

        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          {sig && (
            <div
              style={{
                fontSize: '.52rem',
                fontWeight: 700,
                letterSpacing: '.8px',
                color: sig.color,
                marginBottom: 4,
                textTransform: 'uppercase',
              }}
            >
              {sig.icon} {sig.label}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'flex-end', gap: 5 }}>
            <span
              title={`Added / Encountered ${encounterCount} time${encounterCount === 1 ? '' : 's'}`}
              style={{ fontSize: '.65rem', color: 'var(--text-muted)', fontWeight: 700 }}
            >
              ↻ ({encounterCount})
            </span>
            {isSnowflakeRefreshed && (
              <span title="180-Day Decay Refresh Active" style={{ fontSize: '.8rem' }}>
                ❄️
              </span>
            )}
            <span title={tr.title} style={{ color: tr.color, fontWeight: 800, fontSize: '1rem', lineHeight: 1 }}>
              {tr.arrow}
            </span>
            <span style={{ fontWeight: 800, fontSize: '1.05rem', color: tempColor(temp) }}>
              {temp.toFixed(1)}°
            </span>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
        <span style={chip}>{tierLabel(c.contact_tier)}</span>

        {stage === 'frozen' && (
          <span
            style={{
              ...chip,
              color: '#4FC3F7',
              borderColor: 'rgba(79,195,247,.35)',
            }}
          >
            ❄️ Frozen · {daysOnFrozen}d
          </span>
        )}

        {stage === 'archive' && (
          <span
            style={{
              ...chip,
              color: '#FFB74D',
              borderColor: 'rgba(255,183,77,.35)',
            }}
          >
            Archive (180d+)
          </span>
        )}

        {showEntry && c.relationship_status && stage === 'active' && (
          <span style={{ ...chip, fontWeight: 600, textTransform: 'capitalize' }}>
            {c.relationship_status.replace(/_/g, ' ')}
          </span>
        )}

        {c.follow_up_at && <span style={chip}>↩ {formatDate(c.follow_up_at)}</span>}

        {c.outreach_window_active && hours > 0 && (
          <span style={{ ...chip, color: '#EF5350', borderColor: 'rgba(239,83,80,.3)' }}>
            ⏱ {hours.toFixed(0)}h window
          </span>
        )}

        {extraChips.map((t, i) => (
          <span key={i} style={chip}>
            {t}
          </span>
        ))}

        {showEntry && entryDate && (
          <span style={chip}>
            Entered {formatDate(entryDate)} · {tally(daysSince(entryDate))}
          </span>
        )}
      </div>

      {/* Optional 30-Day Frozen Deep Dive Action */}
      {deepDiveEligible && onDeepDive && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: '1px solid var(--border-light)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span style={{ fontSize: '.6rem', color: '#4FC3F7', fontWeight: 700, letterSpacing: '.8px' }}>
            30D FROZEN · DEEP DIVE READY
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-outline-green btn-sm"
              style={{ padding: '4px 10px', fontSize: '.58rem', width: 'auto' }}
              onClick={() => onDeepDive(c, 'utilize')}
            >
              Utilize
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '4px 8px', fontSize: '.58rem' }}
              onClick={() => onDeepDive(c, 'defer')}
            >
              Defer
            </button>
          </div>
        </div>
      )}

      {/* Optional Archive 180-Day Decay Refresh Action */}
      {stage === 'archive' && onRefresh180 && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: '1px solid var(--border-light)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
            PAST 180 DAYS
          </span>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ padding: '4px 10px', fontSize: '.58rem' }}
            onClick={() => onRefresh180(c)}
          >
            ❄️ Refresh +180d
          </button>
        </div>
      )}
    </div>
  );
}