import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase, SUPABASE_URL } from '../lib/supabase';
import { tempInfo, appendNote } from '../lib/helpers';
import ContactCard from '../components/ContactCard';
import ManualAdd from '../components/ManualAdd';

export default function Contacts() {
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState('ALL');
  const [viewFilter, setViewFilter] = useState('active'); // 'active' | 'frozen' | 'archive' | 'nurture' | 'paused' | 'do_not_contact' | 'ALL'
  const [addOpen, setAddOpen] = useState(false);
  const navigate = useNavigate();

  const fetchContacts = useCallback(async () => {
    setLoading(true);
    let q = supabase
      .from('platform_contacts')
      .select(
        'id, full_name, company_node, job_title, current_temp, contact_tier, relationship_status, funnel_status, follow_up_at, email, created_at, encounter_date, notes_thread, ingestion_source'
      )
      .neq('full_name', 'AuraLens Heartbeat')
      .order('updated_at', { ascending: false })
      .limit(300);

    if (tier !== 'ALL') q = q.eq('contact_tier', parseInt(tier));

    const { data, error } = await q;
    if (error) {
      setErr(error.message);
      setContacts([]);
      setLoading(false);
      return;
    }
    setErr('');

    const needle = query.trim().toLowerCase();
    const enriched = (data || [])
      .filter(
        (c) =>
          !needle ||
          [c.full_name, c.company_node, c.job_title, c.email].some((v) =>
            (v || '').toLowerCase().includes(needle)
          )
      )
      .map((c) => {
        const info = tempInfo(c);
        return {
          ...c,
          live_temp: info.temp,
          trend: info.trend,
          retentionStage: info.stage,
          daysInactive: info.daysInactive,
          daysOnFrozen: info.daysOnFrozen,
          deepDiveEligible: info.deepDiveEligible,
          isSnowflakeRefreshed: info.isSnowflakeRefreshed,
          encounterCount: info.encounterCount,
        };
      });

    const filtered = enriched
      .filter((c) => {
        if (viewFilter === 'ALL') return true;
        if (viewFilter === 'active') {
          return c.retentionStage === 'active' && c.relationship_status === 'active';
        }
        if (viewFilter === 'frozen') {
          return c.retentionStage === 'frozen';
        }
        if (viewFilter === 'archive') {
          return c.retentionStage === 'archive';
        }
        return c.relationship_status === viewFilter;
      })
      .sort((a, b) => {
        if (viewFilter === 'frozen') {
          return Number(b.deepDiveEligible) - Number(a.deepDiveEligible) || b.daysOnFrozen - a.daysOnFrozen;
        }
        return b.live_temp - a.live_temp;
      });

    setContacts(filtered);
    setLoading(false);
  }, [query, tier, viewFilter]);

  useEffect(() => {
    const t = setTimeout(fetchContacts, query ? 300 : 0);
    return () => clearTimeout(t);
  }, [fetchContacts]);

  async function handleDeepDive(contact, decision) {
    if (decision === 'utilize') {
      await appendNote(contact.id, {
        type: 'deep_dive_utilized',
        note: '30-Day Frozen Report Deep Dive utilized — fresh August dossier requested.',
        author: 'Charles Nnamdi',
      });
      const {
        data: { session },
      } = await supabase.auth.getSession();
      fetch(`${SUPABASE_URL}/functions/v1/august-research`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({
          contact_id: contact.id,
          name: contact.full_name,
          company: contact.company_node,
          job_title: contact.job_title,
          trigger: 'frozen_deep_dive',
        }),
      }).catch(() => {});
    } else {
      await appendNote(contact.id, {
        type: 'deep_dive_deferred',
        note: '30-Day Frozen Report Deep Dive deferred.',
        author: 'Charles Nnamdi',
      });
    }
    fetchContacts();
  }

  async function handleRefresh180(contact) {
    await appendNote(contact.id, {
      type: 'decay_refreshed_180d',
      note: 'Decay timer refreshed +180 days (❄️) from Archive Report.',
      author: 'Charles Nnamdi',
    });
    await supabase
      .from('platform_contacts')
      .update({
        relationship_status: 'active',
        funnel_status: 'active',
        updated_at: new Date().toISOString(),
      })
      .eq('id', contact.id);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    fetch(`${SUPABASE_URL}/functions/v1/august-research`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token}`,
      },
      body: JSON.stringify({
        contact_id: contact.id,
        name: contact.full_name,
        company: contact.company_node,
        job_title: contact.job_title,
        trigger: 'archive_refresh_180d',
      }),
    }).catch(() => {});

    fetchContacts();
  }

  return (
    <div>
      <div className="search-bar">
        <span className="search-icon">🔍</span>
        <input
          type="text"
          placeholder="Search name, company, title, email…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {/* Retention & Lifecycle Report Switcher */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 10, overflowX: 'auto' }}>
        {[
          { key: 'active',  label: 'Active (0–90d)' },
          { key: 'frozen',  label: '❄️ Frozen Report (91–180d)' },
          { key: 'archive', label: 'Archive Report (180d+)' },
        ].map((tab) => {
          const active = viewFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setViewFilter(tab.key)}
              style={{
                padding: '7px 11px',
                borderRadius: 6,
                border: active ? '1px solid var(--accent-silver)' : '1px solid var(--border)',
                background: active ? 'var(--bg-elevated)' : 'var(--bg-surface)',
                color: active ? 'var(--text-main)' : 'var(--text-muted)',
                fontFamily: 'var(--font)',
                fontSize: '.6rem',
                fontWeight: 700,
                letterSpacing: '.7px',
                textTransform: 'uppercase',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="grid-2" style={{ marginBottom: 12 }}>
        <select className="hud-in" value={viewFilter} onChange={(e) => setViewFilter(e.target.value)}>
          <option value="active">Active (0–90 Days)</option>
          <option value="frozen">Frozen Report (91–180 Days)</option>
          <option value="archive">Archive Report (180+ Days)</option>
          <option value="nurture">Nurture</option>
          <option value="paused">Paused</option>
          <option value="do_not_contact">Do Not Contact</option>
          <option value="ALL">All Records</option>
        </select>
        <select className="hud-in" value={tier} onChange={(e) => setTier(e.target.value)}>
          <option value="ALL">All Tiers</option>
          <option value="1">Tier 1 — Primary</option>
          <option value="2">Tier 2 — High Value</option>
          <option value="3">Tier 3 — Maintenance</option>
          <option value="4">Tier 4 — Unqualified</option>
        </select>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div style={{ fontSize: '.6rem', color: 'var(--text-muted)', letterSpacing: '1px' }}>
          {contacts.length} {contacts.length === 1 ? 'contact' : 'contacts'}
        </div>
        <button className="btn btn-outline btn-sm" onClick={() => setAddOpen(true)}>
          + Add contact
        </button>
      </div>

      {err && (
        <div style={{ padding: '10px 12px', marginBottom: 12, background: 'rgba(207,102,121,.12)', border: '1px solid rgba(207,102,121,.3)', borderRadius: 6, color: '#CF6679', fontSize: '.7rem', lineHeight: 1.5 }}>
          Could not load: {err}
        </div>
      )}

      {loading ? (
        <div className="spinner" />
      ) : contacts.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">👥</div>
          <div>No contacts in this view.</div>
        </div>
      ) : (
        contacts.map((c) => (
          <ContactCard
            key={c.id}
            contact={c}
            showEntry
            onDeepDive={handleDeepDive}
            onRefresh180={handleRefresh180}
            onClick={() => navigate(`/contact/${c.id}`)}
          />
        ))
      )}

      <ManualAdd
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSaved={(newId) => {
          setAddOpen(false);
          navigate(`/contact/${newId}`);
        }}
        onOpenExisting={(existingId) => navigate(`/contact/${existingId}`)}
      />
    </div>
  );
}