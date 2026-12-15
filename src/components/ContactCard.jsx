import {
  INGESTION_LABELS,
  getRefreshCycles,
  relativeDate,
  tempColor,
  tierLabel,
} from '../lib/helpers';

export default function ContactCard({ c, onClick, isFish, onFishToggle }) {
  const temp = Number(c.live_temp ?? c.current_temp ?? 0);
  const color = tempColor(temp);
  const refreshCycles = getRefreshCycles(c);
  const sublineParts = [c.company_node, c.job_title].filter(Boolean);

  return (
    <div
      className="contact-card"
      onClick={onClick}
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '12px',
        padding: '14px 16px',
        cursor: 'pointer',
      }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 700, fontSize: '15px', color: 'var(--text-primary)' }}>
            {c.full_name || 'Unnamed Contact'}
          </span>
          <span className="badge" style={{ fontSize: '10px', opacity: 0.85 }}>
            {tierLabel(c.contact_tier)}
          </span>
          {refreshCycles > 0 && (
            <span
              className="badge"
              title="Refresh cycles completed"
              style={{ fontSize: '10px', color: '#81C784', borderColor: 'rgba(129,199,132,0.4)' }}
            >
              ↻ {refreshCycles}
            </span>
          )}
        </div>

        {sublineParts.length > 0 && (
          <div
            style={{
              fontSize: '12.5px',
              color: 'var(--text-secondary)',
              marginTop: '3px',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {sublineParts.join(' · ')}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            marginTop: '6px',
            fontSize: '11px',
            color: 'var(--text-muted)',
          }}
        >
          <span>{INGESTION_LABELS[c.ingestion_source] || 'Manual'}</span>
          <span>·</span>
          <span>{relativeDate(c.encounter_date || c.created_at)}</span>
          {c.linkedin_url && (
            <>
              <span>·</span>
              <a
                href={c.linkedin_url.startsWith('http') ? c.linkedin_url : `https://${c.linkedin_url}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                style={{ color: 'var(--text-secondary)', textDecoration: 'underline' }}
              >
                LinkedIn ↗
              </a>
            </>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
        {typeof onFishToggle === 'function' && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            title={isFish ? 'Remove from Three Fish' : 'Pin to Three Fish'}
            onClick={(e) => {
              e.stopPropagation();
              onFishToggle(c.id, !isFish);
            }}
            style={{ opacity: isFish ? 1 : 0.45 }}
          >
            🐟
          </button>
        )}
        <span
          style={{
            fontFamily: 'monospace',
            fontWeight: 700,
            fontSize: '13px',
            color,
          }}
        >
          {temp.toFixed(1)}°
        </span>
      </div>
    </div>
  );
}