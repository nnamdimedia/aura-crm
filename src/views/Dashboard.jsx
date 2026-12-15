import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import {
  appendNote,
  getRefreshCycles,
  localDateISO,
  tempColor,
  tempInfo,
  tierLabel,
} from '../lib/helpers';

function taskForContact(c, researchMap) {
  if (researchMap[c.id]) return researchMap[c.id];
  if (c.next_action) return c.next_action;
  if (Number(c.live_temp ?? 0) <= 0) return 'Frozen at 0.0° — Run Deep Dive or Archive';
  return 'Execute scheduled touch & log outcome';
}

function ActionCard({ c, task, isFish, onFishToggle, onDone, onClick }) {
  const temp = Number(c.live_temp ?? c.current_temp ?? 0);
  const isFrozen = temp <= 0;
  const refreshCycles = getRefreshCycles(c);
  const subline = [c.company_node, c.job_title].filter(Boolean).join(' · ');

  return (
    <div
      className="contact-card"
      onClick={onClick}
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '14px',
        padding: '14px 16px',
        marginBottom: '10px',
        cursor: 'pointer',
      }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 700, fontSize: '15px' }}>{c.full_name}</span>
          <span className="badge" style={{ fontSize: '10px' }}>
            {tierLabel(c.contact_tier)}
          </span>
          {refreshCycles > 0 && (
            <span className="badge" style={{ fontSize: '10px', color: '#81C784' }}>
              ↻ {refreshCycles}
            </span>
          )}
        </div>

        {subline && (
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
            {subline}
          </div>
        )}

        <div
          style={{
            fontSize: '12px',
            color: 'var(--text-muted)',
            marginTop: '6px',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {task}
        </div>
      </div>

      <div
        style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}
        onClick={(e) => e.stopPropagation()}
      >
        <span
          style={{
            fontFamily: 'monospace',
            fontWeight: 700,
            fontSize: '13px',
            color: tempColor(temp),
            marginRight: '4px',
          }}
        >
          {temp.toFixed(1)}°
        </span>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          title={isFish ? 'Unpin Fish' : 'Pin Fish (Max 3)'}
          onClick={() => onFishToggle(c.id, !isFish)}
          style={{ opacity: isFish ? 1 : 0.45 }}
        >
          🐟
        </button>

        {isFrozen ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClick}>
            Deep Dive →
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onDone(c)}
          >
            Done ✓
          </button>
        )}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const [plan, setPlan] = useState([]);
  const [completedToday, setCompletedToday] = useState([]);
  const [showCompletedDrawer, setShowCompletedDrawer] = useState(false);
  const [extras, setExtras] = useState({});
  const [researchMap, setResearchMap] = useState({});
  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const fetchExtrasAndResearch = useCallback(async (rows) => {
    const ids = Array.from(new Set(rows.map((r) => r.contact_id).filter(Boolean)));
    if (ids.length === 0) {
      setExtras({});
      setResearchMap({});
      setLoading(false);
      return;
    }

    const { data: contacts } = await supabase
      .from('platform_contacts')
      .select(
        [
          'id, full_name, company_node, job_title, email, phone, next_action',
          'current_temp, contact_tier, follow_up_at, contact_role, is_minor',
          'outreach_window_active, outreach_window_expires_at',
          'notes_thread, ingestion_source, encounter_date, created_at',
          'relationship_status, funnel_status, current_touch, next_touch_at, pending_log_confirmation',
        ].join(', ')
      )
      .in('id', ids);

    const extrasMap = {};
    (contacts || []).forEach((c) => {
      // Filter out corrupt/blank profile entries from active Swiss watch dial
      if (!c.full_name || c.full_name === 'Unknown Profile Entry') return;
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
    const today = localDateISO();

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
        .order('rank');
      const active2 = (planRows2 || []).filter((r) => !r.done);
      const done2 = (planRows2 || []).filter((r) => r.done);
      setPlan(active2);
      setCompletedToday(done2);
      await fetchExtrasAndResearch(planRows2 || []);
      return;
    }

    const active = planRows.filter((r) => !r.done);
    const done = planRows.filter((r) => r.done);
    setPlan(active);
    setCompletedToday(done);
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
    setPlan((prev) =>
      prev.map((r) => (r.contact_id === contactId ? { ...r, is_fish: makeFish } : r))
    );
  }

  async function markDone(c) {
    const row = plan.find((r) => r.contact_id === c.id);
    if (!row) return;
    await supabase.from('daily_plan').update({ done: true }).eq('id', row.id);
    await appendNote(c.id, {
      type: 'daily_task_done',
      note: 'Completed daily command center action.',
      author: 'Charles Nnamdi',
    });
    setPlan((prev) => prev.filter((r) => r.contact_id !== c.id));
    setCompletedToday((prev) => [{ ...row, done: true }, ...prev]);
  }

  async function refreshPlan() {
    await supabase.rpc('score_contacts_for_today');
    loadAll();
  }

  if (loading) return <div className="spinner" />;

  const fish = plan.filter((r) => r.is_fish && extras[r.contact_id]);
  const ten = plan.filter((r) => !r.is_fish && extras[r.contact_id]);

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
    <div style={{ padding: '16px', maxWidth: '760px', margin: '0 auto' }}>
      {err && <div className="error-banner">{err}</div>}

      {/* Minimalist Horological Header Strip */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '10px',
          marginBottom: '18px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <h2 style={{ margin: 0, fontSize: '16px', letterSpacing: '0.14em' }}>COMMAND</h2>
          <span className="badge" style={{ fontSize: '11px' }}>
            Three Fish · {fish.length}/3
          </span>
          {completedToday.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowCompletedDrawer((prev) => !prev)}
            >
              Completed Today ({completedToday.length}) {showCompletedDrawer ? '▲' : '▼'}
            </button>
          )}
        </div>

        <button type="button" className="btn btn-ghost btn-sm" onClick={refreshPlan}>
          Rescore Dial
        </button>
      </div>

      {/* Collapsible Daily Activity Log */}
      {showCompletedDrawer && completedToday.length > 0 && (
        <div
          className="contact-card"
          style={{ padding: '12px 14px', marginBottom: '18px', opacity: 0.85 }}
        >
          <div
            style={{
              fontSize: '10px',
              letterSpacing: '0.12em',
              color: 'var(--text-muted)',
              marginBottom: '8px',
            }}
          >
            COMPLETED TODAY ({localDateISO()})
          </div>
          {completedToday.map((row) => {
            const c = extras[row.contact_id];
            return (
              <div
                key={row.id}
                onClick={() => c && navigate(`/contact/${c.id}`)}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '6px 0',
                  borderBottom: '1px solid rgba(255,255,255,0.06)',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                <span>{c?.full_name || 'Logged Contact'}</span>
                <span style={{ color: '#81C784', fontFamily: 'monospace' }}>DONE ✓</span>
              </div>
            );
          })}
        </div>
      )}

      {pending.length > 0 && (
        <div style={{ marginBottom: '20px' }}>
          <div
            style={{
              fontSize: '10px',
              letterSpacing: '0.14em',
              color: 'var(--text-muted)',
              marginBottom: '8px',
            }}
          >
            DRAFT DOSSIERS AWAITING VERIFICATION ({pending.length})
          </div>
          {pending.map((p) => (
            <div
              key={p.id}
              className="contact-card"
              onClick={() => navigate(`/contact/${p.id}`)}
              style={{
                padding: '12px 14px',
                marginBottom: '8px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ fontWeight: 700 }}>{p.full_name}</div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {[p.company_node, p.job_title].filter(Boolean).join(' · ')}
                </div>
              </div>
              <span className="badge">Verify →</span>
            </div>
          ))}
        </div>
      )}

      {fish.length > 0 && (
        <div style={{ marginBottom: '20px' }}>
          <div
            style={{
              fontSize: '10px',
              letterSpacing: '0.14em',
              color: 'var(--text-muted)',
              marginBottom: '8px',
            }}
          >
            THREE FISH · PRIORITY TARGETS ({fish.length}/3)
          </div>
          {fish.map(renderCard)}
        </div>
      )}

      <div>
        <div
          style={{
            fontSize: '10px',
            letterSpacing: '0.14em',
            color: 'var(--text-muted)',
            marginBottom: '8px',
          }}
        >
          TODAY&apos;S QUEUE ({ten.length})
        </div>
        {ten.length === 0 ? (
          <div className="contact-card" style={{ padding: '20px', textAlign: 'center' }}>
            <p style={{ margin: 0, color: 'var(--text-muted)' }}>
              Active dial clear for today.
            </p>
          </div>
        ) : (
          ten.map(renderCard)
        )}
      </div>
    </div>
  );
}