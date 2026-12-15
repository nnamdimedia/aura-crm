import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import {
  tempColor,
  tempInfo,
  tierLabel,
  formatDate,
  parseDate,
  INGESTION_LABELS,
} from '../lib/helpers';

const TOUCH_LABELS = [
  '',
  'Thank-You & Intro',
  'Value & Positioning',
  'Research Insight',
  'Direct Proposal / Ask',
  'Drip Check-In',
  'Quarterly Touch',
  '180-Day Review',
];
const TOUCH_DAYS = [0, 1, 4, 10, 21, 45, 90, 180];

function taskForContact(c, researchMap) {
  if (
    c.outreach_window_active &&
    c.outreach_window_expires_at &&
    new Date(c.outreach_window_expires_at) > new Date()
  ) {
    const hrs = Math.max(0, (new Date(c.outreach_window_expires_at) - new Date()) / 3600000).toFixed(0);
    return { text: `⚡ News trigger — act within ${hrs}h`, color: '#EF5350', urgent: true };
  }

  if (c.retentionStage === 'frozen') {
    return {
      text: `❄️ Frozen Report (${c.daysOnFrozen}d)${c.deepDiveEligible ? ' · Deep Dive Ready' : ''}`,
      color: '#4FC3F7',
      urgent: c.deepDiveEligible,
    };
  }
  if (c.retentionStage === 'archive') {
    return { text: 'Archive Report (180d+) · Refresh +180d option', color: '#FFB74D', urgent: false };
  }
  if (c.funnel_status === 'completed') {
    return { text: '180-day review due', color: 'var(--text-muted)', urgent: false };
  }
  if (c.funnel_status === 'paused') {
    return { text: 'Paused', color: 'var(--text-muted)', urgent: false };
  }

  const touchNum = (c.current_touch || 0) + 1;
  if (touchNum > 7) return { text: '180-day review due', color: 'var(--text-muted)', urgent: false };

  let dueMs;
  if (c.next_touch_at) {
    dueMs = new Date(c.next_touch_at).getTime();
  } else {
    const base = c.encounter_date ? parseDate(c.encounter_date) : new Date(c.created_at || Date.now());
    dueMs = base.getTime() + TOUCH_DAYS[touchNum] * 86400000;
  }

  const daysLeft = Math.round((dueMs - Date.now()) / 86400000);
  const urgent = daysLeft <= 0;
  const color = urgent ? '#EF5350' : daysLeft <= 2 ? '#FFB74D' : '#66BB6A';
  const research = researchMap[c.id];

  return {
    text: `T${touchNum} (Day ${TOUCH_DAYS[touchNum]}) · ${TOUCH_LABELS[touchNum]} · ${
      urgent ? `${Math.abs(daysLeft)}d overdue` : `due ${formatDate(new Date(dueMs))}`
    }`,
    color,
    urgent,
    n: touchNum,
    research,
  };
}

function ActionCard({ c, task, isFish, onFishToggle, onDone, onClick }) {
  const tr = { up: ['↗', '#03DAC6'], down: ['↘', '#CF6679'], flat: ['→', '#666'] }[c.trend] || ['→', '#666'];
  const temp = Number(c.live_temp ?? c.current_temp ?? 0);
  const chip = {
    fontSize: '.52rem',
    color: 'var(--text-muted)',
    background: 'var(--bg-primary)',
    border: '1px solid var(--border)',
    padding: '2px 6px',
    borderRadius: 3,
    fontWeight: 700,
  };

  const suppressedBadge = c.retentionStage === 'frozen' || c.relationship_status === 'do_not_contact';

  return (
    <div
      style={{
        background: isFish ? 'rgba(3,218,198,.06)' : 'var(--bg-surface)',
        border: `1px solid ${
          isFish ? 'rgba(3,218,198,.35)' : suppressedBadge ? 'rgba(207,102,121,.3)' : 'var(--border)'
        }`,
        borderRadius: 8,
        padding: 12,
        marginBottom: 8,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onFishToggle(c.id, !isFish);
              }}
              title={isFish ? 'Remove from Three Fish' : 'Add to Three Fish'}
              style={{
                background: 'none',
                border: 'none',
                fontSize: '1rem',
                cursor: 'pointer',
                padding: 0,
                lineHeight: 1,
                opacity: isFish ? 1 : 0.3,
              }}
            >
              🐟
            </button>
            <span style={{ fontWeight: 700, fontSize: '.88rem', cursor: 'pointer' }} onClick={onClick}>
              {c.full_name}
            </span>
          </div>
          {c.company_node && (
            <div style={{ fontSize: '.72rem', color: 'var(--accent-silver)', marginBottom: 1 }}>
              {c.company_node}
            </div>
          )}
          {c.job_title && (
            <div style={{ fontSize: '.68rem', color: 'var(--text-muted)', marginBottom: 6 }}>
              {c.job_title}
            </div>
          )}
          <div style={{ fontSize: '.76rem', fontWeight: 700, color: task.color, marginBottom: 5 }}>
            {task.text}
          </div>
          {task.research && (
            <div
              style={{
                fontSize: '.68rem',
                color: '#03DAC6',
                background: 'rgba(3,218,198,.08)',
                border: '1px solid rgba(3,218,198,.2)',
                borderRadius: 4,
                padding: '4px 8px',
                marginBottom: 6,
                lineHeight: 1.4,
              }}
            >
              💡 {task.research}
            </div>
          )}
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            <span style={chip}>{tierLabel(c.contact_tier)}</span>
            <span style={chip}>{INGESTION_LABELS[c.ingestion_source] || 'CRM'}</span>
            {c.follow_up_at && <span style={chip}>↩ {formatDate(c.follow_up_at)}</span>}
            {c.is_minor && (
              <span style={{ ...chip, color: '#FFB74D', borderColor: 'rgba(255,183,77,.4)' }}>MINOR</span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
            <span style={{ fontSize: '.62rem', color: 'var(--text-muted)', fontWeight: 700 }}>
              ↻ ({c.encounterCount ?? 1})
            </span>
            {c.isSnowflakeRefreshed && <span style={{ fontSize: '.78rem' }}>❄️</span>}
            <span style={{ color: tr[1], fontWeight: 800, fontSize: '1rem' }}>{tr[0]}</span>
            <span style={{ fontWeight: 800, fontSize: '1.1rem', color: tempColor(temp) }}>
              {temp.toFixed(1)}°
            </span>
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            {c.email && (
              <a
                href={`mailto:${c.email}`}
                style={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  borderRadius: 5,
                  padding: '5px 9px',
                  fontSize: '.65rem',
                  color: 'var(--accent-silver)',
                  textDecoration: 'none',
                  fontWeight: 700,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                📧
              </a>
            )}
            {c.phone && (
              <a
                href={`tel:${c.phone}`}
                style={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  borderRadius: 5,
                  padding: '5px 9px',
                  fontSize: '.65rem',
                  color: 'var(--accent-silver)',
                  textDecoration: 'none',
                  fontWeight: 700,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                📞
              </a>
            )}
            {c.phone && (
              <a
                href={`sms:${c.phone}`}
                style={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  borderRadius: 5,
                  padding: '5px 9px',
                  fontSize: '.65rem',
                  color: 'var(--accent-silver)',
                  textDecoration: 'none',
                  fontWeight: 700,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                💬
              </a>
            )}
          </div>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDone(c.id);
            }}
            style={{
              background: 'rgba(102,187,106,.12)',
              border: '1px solid rgba(102,187,106,.35)',
              color: '#66BB6A',
              borderRadius: 5,
              padding: '4px 10px',
              fontSize: '.6rem',
              fontWeight: 700,
              cursor: 'pointer',
              letterSpacing: '.8px',
              textTransform: 'uppercase',
              fontFamily: 'var(--font)',
            }}
          >
            Done ✓
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const [plan, setPlan] = useState([]);
  const [extras, setExtras] = useState({});
  const [researchMap, setResearchMap] = useState({});
  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const h = new Date().getHours();
  const greeting = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';

  const fetchExtrasAndResearch = useCallback(async (planRows) => {
    const ids = planRows.map((r) => r.contact_id);
    if (!ids.length) {
      setLoading(false);
      return;
    }

    const { data: contacts } = await supabase
      .from('platform_contacts')
      .select(
        [
          'id, full_name, company_node, job_title, email, phone',
          'current_temp, contact_tier, follow_up_at, contact_role, is_minor',
          'outreach_window_active, outreach_window_expires_at',
          'notes_thread, ingestion_source, encounter_date, created_at',
          'relationship_status, funnel_status, current_touch, next_touch_at, pending_log_confirmation',
        ].join(', ')
      )
      .in('id', ids);

    const extrasMap = {};
    (contacts || []).forEach((c) => {
      const info = tempInfo(c);
      extrasMap[c.id] = {
        ...c,
        trend: info.trend,
        live_temp: info.temp,
        retentionStage: info.stage,
        daysOnFrozen: info.daysOnFrozen,
        deepDiveEligible: info.deepDiveEligible,
        isSnowflakeRefreshed: info.isSnowflakeRefreshed,
        encounterCount: info.encounterCount,
      };
    });
    setExtras(extrasMap);

    const { data: researchRows } = await supabase
      .from('contact_research')
      .select('contact_id, content, research_type, created_at')
      .in('contact_id', ids)
      .in('research_type', ['news_trigger', 'outreach_angle'])
      .eq('is_current', true)
      .order('created_at', { ascending: false });

    const rMap = {};
    (researchRows || []).forEach((r) => {
      if (!rMap[r.contact_id]) {
        rMap[r.contact_id] = r.content.slice(0, 100) + (r.content.length > 100 ? '…' : '');
      }
    });
    setResearchMap(rMap);
    setErr('');
    setLoading(false);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const today = new Date().toISOString().slice(0, 10);

    // Always surface August Draft Dossiers awaiting Founder review & codification
    const { data: pendingRows } = await supabase
      .from('platform_contacts')
      .select('id, full_name, company_node, job_title, created_at, funnel_status')
      .eq('funnel_status', 'pending_verification')
      .neq('full_name', 'AuraLens Heartbeat')
      .order('created_at', { ascending: false });
    setPending(pendingRows || []);

    const { data: planRows, error: planErr } = await supabase
      .from('daily_plan')
      .select('id, rank, is_fish, done, contact_id')
      .eq('plan_date', today)
      .eq('done', false)
      .order('rank');

    if (planErr) {
      setErr(planErr.message);
      setLoading(false);
      return;
    }

    if (!planRows || planRows.length === 0) {
      await supabase.rpc('score_contacts_for_today');
      const { data: planRows2 } = await supabase
        .from('daily_plan')
        .select('id, rank, is_fish, done, contact_id')
        .eq('plan_date', today)
        .eq('done', false)
        .order('rank');
      setPlan(planRows2 || []);
      await fetchExtrasAndResearch(planRows2 || []);
      return;
    }

    setPlan(planRows);
    await fetchExtrasAndResearch(planRows);
  }, [fetchExtrasAndResearch]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function toggleFish(contactId, makeFish) {
    const fishCount = plan.filter((r) => r.is_fish).length;
    if (makeFish && fishCount >= 3) return;
    const row = plan.find((r) => r.contact_id === contactId);
    if (!row) return;
    await supabase.from('daily_plan').update({ is_fish: makeFish }).eq('id', row.id);
    setPlan((prev) => prev.map((r) => (r.contact_id === contactId ? { ...r, is_fish: makeFish } : r)));
  }

  async function markDone(contactId) {
    const row = plan.find((r) => r.contact_id === contactId);
    if (!row) return;
    await supabase.from('daily_plan').update({ done: true }).eq('id', row.id);
    setPlan((prev) => prev.filter((r) => r.contact_id !== contactId));
  }

  async function refreshPlan() {
    await supabase.rpc('score_contacts_for_today');
    loadAll();
  }

  if (loading) return <div className="spinner" />;

  const fish = plan.filter((r) => r.is_fish);
  const ten = plan.filter((r) => !r.is_fish);
  const fishNeeded = 3 - fish.length;

  const renderCard = (row) => {
    const c = extras[row.contact_id];
    if (!c) return null;
    const task = taskForContact(c, researchMap);
    return (
      <ActionCard
        key={row.id}
        c={c}
        task={task}
        isFish={row.is_fish}
        onFishToggle={toggleFish}
        onDone={markDone}
        onClick={() => navigate(`/contact/${c.id}`)}
      />
    );
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: '.6rem', color: 'var(--text-muted)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: 2 }}>
            Command Center
          </div>
          <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>{greeting}, Charles.</div>
        </div>
        <button
          onClick={refreshPlan}
          style={{
            background: 'none',
            border: '1px solid var(--border)',
            borderRadius: 6,
            padding: '6px 10px',
            cursor: 'pointer',
            fontSize: '.6rem',
            color: 'var(--text-muted)',
            fontFamily: 'var(--font)',
            fontWeight: 700,
            letterSpacing: '1px',
            textTransform: 'uppercase',
          }}
        >
          Refresh
        </button>
      </div>

      {err && (
        <div style={{ padding: '10px 12px', marginBottom: 12, background: 'rgba(207,102,121,.12)', border: '1px solid rgba(207,102,121,.3)', borderRadius: 6, color: '#CF6679', fontSize: '.7rem' }}>
          {err}
        </div>
      )}

      {/* ZONE 0: AUGUST DRAFT DOSSIERS */}
      {pending.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: '.62rem', fontWeight: 700, color: '#FFB74D', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: 8 }}>
            ⏳ August Draft Dossiers ({pending.length})
          </div>
          {pending.map((c) => (
            <div
              key={c.id}
              onClick={() => navigate(`/contact/${c.id}`)}
              style={{
                background: 'rgba(255,183,77,.06)',
                border: '1px solid rgba(255,183,77,.25)',
                borderRadius: 8,
                padding: '10px 12px',
                marginBottom: 8,
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '.85rem', marginBottom: 2 }}>{c.full_name}</div>
                  {c.company_node && (
                    <div style={{ fontSize: '.7rem', color: 'var(--accent-silver)' }}>{c.company_node}</div>
                  )}
                </div>
                <div style={{ fontSize: '.55rem', color: '#FFB74D', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px' }}>
                  Review &amp; Codify →
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ZONE 1: THREE FISH */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: '.62rem', fontWeight: 700, color: '#03DAC6', letterSpacing: '2px', textTransform: 'uppercase' }}>
            🐟 Three Fish {fish.length > 0 ? `(${fish.length}/3)` : ''}
          </div>
          {fishNeeded > 0 && (
            <div style={{ fontSize: '.58rem', color: 'var(--text-muted)' }}>
              Tap 🐟 on {fishNeeded} card{fishNeeded > 1 ? 's' : ''} below
            </div>
          )}
        </div>
        {fish.length === 0 ? (
          <div style={{ padding: '10px 14px', background: 'rgba(3,218,198,.05)', border: '1px dashed rgba(3,218,198,.25)', borderRadius: 8, fontSize: '.72rem', color: 'var(--text-muted)', marginBottom: 8 }}>
            Tap 🐟 on any card to designate today&apos;s Three Fish.
          </div>
        ) : (
          fish.map((row) => renderCard(row))
        )}
      </div>

      {/* ZONE 2: REPLIES OWED */}
      {plan.some((r) => extras[r.contact_id]?.pending_log_confirmation) && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: '.62rem', fontWeight: 700, color: '#EF5350', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: 8 }}>
            💬 Replies Owed
          </div>
          {plan.filter((r) => extras[r.contact_id]?.pending_log_confirmation).map((row) => renderCard(row))}
        </div>
      )}

      {/* ZONE 3: TODAY'S TEN */}
      {ten.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: '.62rem', fontWeight: 700, color: 'var(--accent-silver)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: 8 }}>
            Today&apos;s Ten
          </div>
          {ten.map((row) => renderCard(row))}
        </div>
      )}

      {plan.length === 0 && (
        <div className="empty-state">
          <div className="empty-icon">✅</div>
          <div>All clear. Tap Refresh to re-score.</div>
        </div>
      )}
    </div>
  );
}