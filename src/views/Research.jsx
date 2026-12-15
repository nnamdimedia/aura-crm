import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { appendNote, localDateISO, tierLabel } from '../lib/helpers';
import { supabase } from '../lib/supabase';

const QUICK_TAGS = [
  '#Vogue',
  '#Elle',
  '#F500',
  '#Endowment30K',
  '#NfinityRetainer',
  '#Cincinnati',
  '#NYFW',
  '#Vetted',
  '#Hold',
];

const QUADRANT_OPTIONS = [
  { key: 'AB', label: 'Quadrant AB · NMC Bespoke ($30k+ Endowment / Campaign)' },
  { key: 'BB', label: 'Quadrant BB · Nfinity Bespoke Dry-Hire Retainer' },
  { key: 'AA', label: 'Quadrant AA · NMC Fixed Portrait / Editorial' },
  { key: 'BA', label: 'Quadrant BA · Nfinity Stage Utility' },
];

export default function Research() {
  const navigate = useNavigate();
  const [contacts, setContacts] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [showAllDirectory, setShowAllDirectory] = useState(false);
  const [query, setQuery] = useState('');
  const [activeTag, setActiveTag] = useState('');
  const [quadrant, setQuadrant] = useState('AB');
  const [vetTier, setVetTier] = useState(1);
  const [primalHook, setPrimalHook] = useState('');
  const [generatedPitch, setGeneratedPitch] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const loadDirectory = useCallback(async () => {
    const { data } = await supabase
      .from('platform_contacts')
      .select(
        'id, full_name, company_node, job_title, email, contact_tier, relationship_status, funnel_status, connection_rationale'
      )
      .neq('full_name', 'AuraLens Heartbeat')
      .order('updated_at', { ascending: false });

    const clean = (data || []).filter(
      (c) => c.full_name && c.full_name !== 'Unknown Profile Entry'
    );
    setContacts(clean);
  }, []);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return contacts.filter((c) => {
      const hay = `${c.full_name || ''} ${c.company_node || ''} ${c.job_title || ''} ${
        c.connection_rationale || ''
      }`.toLowerCase();
      if (activeTag && !hay.includes(activeTag.toLowerCase())) return false;
      if (q && !hay.includes(q)) return false;
      return true;
    });
  }, [contacts, query, activeTag]);

  const selectedContact = useMemo(
    () => contacts.find((c) => c.id === selectedId) || null,
    [contacts, selectedId]
  );

  async function applyTag(tag) {
    if (!selectedContact) {
      setActiveTag((prev) => (prev === tag ? '' : tag));
      return;
    }
    const existing = selectedContact.connection_rationale || '';
    if (existing.includes(tag)) return;
    const nextRationale = `${existing} ${tag}`.trim();
    await supabase
      .from('platform_contacts')
      .update({ connection_rationale: nextRationale, updated_at: new Date().toISOString() })
      .eq('id', selectedContact.id);
    await appendNote(selectedContact.id, {
      type: 'research_tag',
      note: `Tagged ${tag} in Research Nerve Center`,
      author: 'Charles Nnamdi',
    });
    setStatusMsg(`Applied ${tag} to ${selectedContact.full_name}`);
    loadDirectory();
  }

  async function promoteVettedContact() {
    if (!selectedContact) return;
    const ecosystemTarget = quadrant.startsWith('B') ? 'NFINITY' : 'NMC';
    await supabase
      .from('platform_contacts')
      .update({
        contact_tier: Number(vetTier),
        ecosystem_target: ecosystemTarget,
        relationship_status: 'active',
        funnel_status: 'active',
        updated_at: new Date().toISOString(),
      })
      .eq('id', selectedContact.id);
    await appendNote(selectedContact.id, {
      type: 'vetted_promoted',
      note: `Vetted into ${quadrant} (${tierLabel(vetTier)}) · Active Funnel`,
      author: 'Charles Nnamdi',
    });
    setStatusMsg(`Promoted ${selectedContact.full_name} to ${quadrant} · ${tierLabel(vetTier)}`);
    loadDirectory();
  }

  function buildSloanePitch() {
    const recipientFirst = selectedContact?.full_name?.split(' ')[0] || 'there';
    const company = selectedContact?.company_node || 'your team';
    const hookLine =
      primalHook.trim() ||
      (quadrant === 'BB'
        ? `securing NYC-spec soundstage infrastructure (40×40 stage, 13×16 pre-lit U-cyc, drive-in dock, COI compliance) in the Midwest without coastal overhead`
        : `architecting category-defining visual authority for ${company} through Charles Nnamdi's Optical Sensual Dissonance thesis`);

    const subject =
      quadrant === 'BB'
        ? `Nfinity Studios · Midwest Commercial Soundstage Access for ${company}`
        : `Nnamdi Media · Office of the Principal — ${company}`;

    const body = `Subject: ${subject}

Hi ${recipientFirst},

Charles Nnamdi asked me to reach out directly regarding ${hookLine}.

Following NYFW '22–'24 and recent executive and commercial commissions out of our Cincinnati flagship (2530 Spring Grove Ave, Suite #2G), we are opening a limited Q1 allocation for ${
      quadrant === 'BB'
        ? 'dedicated multi-day commercial soundstage retainers at Nfinity Studios'
        : 'The Nnamdi Endowment ($30k+ strategic brand & visual architecture)'
    }.

If you have an upcoming campaign or Q1 leadership slate on the calendar, I can hold a private 15-minute briefing window with Charles this week.

Warm regards,

Sloane Yamaris
Office of the Principal · Nnamdi Media
sloane.yamaris@charlesnnamdi.com | charlesnnamdi.com`;

    setGeneratedPitch(body);
  }

  async function queuePitchToSloaneRelay() {
    if (!selectedContact || !generatedPitch) return;
    await appendNote(selectedContact.id, {
      type: 'pending_log',
      note: `[SLOANE OUTREACH DRAFT]\n${generatedPitch}`,
      author: 'Charles Nnamdi',
      pending_sloane_review: true,
    });
    setStatusMsg(`Queued Sloane Yamaris pitch draft onto ${selectedContact.full_name}'s dossier.`);
  }

  return (
    <div style={{ padding: '16px', maxWidth: '820px', margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '10px',
          marginBottom: '14px',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '16px', letterSpacing: '0.14em' }}>
            RESEARCH NERVE CENTER
          </h2>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Intelligence Search · Bain Quadrant Vetting · Tagging · Sloane Yamaris Pitch Desk
          </div>
        </div>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setShowAllDirectory((prev) => !prev)}
        >
          {showAllDirectory
            ? 'Hide Full Contact List ▲'
            : `Browse All Contacts (${contacts.length}) ▼`}
        </button>
      </div>

      {statusMsg && (
        <div
          className="contact-card"
          style={{ padding: '10px 14px', marginBottom: '12px', color: '#81C784', fontSize: '12px' }}
        >
          {statusMsg}
        </div>
      )}

      {/* Command Search & Strategic Tag Bar */}
      <div className="contact-card" style={{ padding: '16px', marginBottom: '16px' }}>
        <input
          type="search"
          className="input"
          placeholder="Search target name, publication (Vogue, Elle), company, or tag..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ width: '100%', marginBottom: '10px' }}
        />

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {QUICK_TAGS.map((tag) => {
            const isActive =
              activeTag === tag ||
              Boolean(selectedContact?.connection_rationale?.includes(tag));
            return (
              <button
                key={tag}
                type="button"
                className={`btn btn-sm ${isActive ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => applyTag(tag)}
              >
                {tag}
              </button>
            );
          })}
        </div>

        {/* Filtered Search Results (shown only when searching, filtering by tag, or browsing all) */}
        {(query.trim() || activeTag || showAllDirectory) && (
          <div
            style={{
              marginTop: '12px',
              paddingTop: '12px',
              borderTop: '1px solid rgba(255,255,255,0.08)',
              maxHeight: '260px',
              overflowY: 'auto',
              display: 'grid',
              gap: '6px',
            }}
          >
            {searchMatches.map((c) => (
              <div
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 10px',
                  borderRadius: '6px',
                  background: selectedId === c.id ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.03)',
                  cursor: 'pointer',
                }}
              >
                <div>
                  <span style={{ fontWeight: 700, fontSize: '13px' }}>{c.full_name}</span>
                  {(c.company_node || c.job_title) && (
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)', marginLeft: '8px' }}>
                      {[c.company_node, c.job_title].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className="badge" style={{ fontSize: '10px' }}>
                    {tierLabel(c.contact_tier)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/contact/${c.id}`);
                    }}
                  >
                    Dossier →
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Vetting & Sloane Yamaris Pitch Builder */}
      <div className="contact-card" style={{ padding: '16px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '12px',
            flexWrap: 'wrap',
            gap: '8px',
          }}
        >
          <span style={{ fontSize: '11px', letterSpacing: '0.12em', color: 'var(--text-muted)' }}>
            {selectedContact
              ? `ACTIVE TARGET: ${selectedContact.full_name.toUpperCase()}`
              : 'SELECT A CONTACT ABOVE OR DRAFT AN EXECUTIVE PITCH'}
          </span>
          {selectedContact && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setSelectedId('')}
            >
              Clear Target
            </button>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: '10px', marginBottom: '10px' }}>
          <select
            className="input"
            value={quadrant}
            onChange={(e) => setQuadrant(e.target.value)}
          >
            {QUADRANT_OPTIONS.map((q) => (
              <option key={q.key} value={q.key}>
                {q.label}
              </option>
            ))}
          </select>

          <select
            className="input"
            value={vetTier}
            onChange={(e) => setVetTier(Number(e.target.value))}
          >
            <option value={1}>Tier 1 (Primary)</option>
            <option value={2}>Tier 2 (High Value)</option>
            <option value={3}>Tier 3 (Maintenance)</option>
            <option value={4}>Tier 4 (Hold)</option>
          </select>
        </div>

        <input
          type="text"
          className="input"
          placeholder="Primal incentive / news trigger angle (e.g., Q1 leadership rebrand, upcoming campaign)..."
          value={primalHook}
          onChange={(e) => setPrimalHook(e.target.value)}
          style={{ width: '100%', marginBottom: '12px' }}
        />

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={buildSloanePitch}>
            Generate Sloane Yamaris Pitch
          </button>

          {selectedContact && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={promoteVettedContact}
            >
              Vet &amp; Activate in Funnel ✓
            </button>
          )}
        </div>

        {generatedPitch && (
          <div>
            <textarea
              rows={10}
              className="input"
              value={generatedPitch}
              onChange={(e) => setGeneratedPitch(e.target.value)}
              style={{ width: '100%', fontFamily: 'monospace', fontSize: '12px', marginBottom: '10px' }}
            />
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  navigator.clipboard.writeText(generatedPitch);
                  setStatusMsg('Copied Sloane Yamaris pitch to clipboard ✓');
                }}
              >
                Copy Pitch
              </button>

              {selectedContact?.email && (
                <a
                  className="btn btn-ghost btn-sm"
                  href={`mailto:${encodeURIComponent(selectedContact.email)}?subject=${encodeURIComponent(
                    generatedPitch.split('\n')[0].replace(/^Subject:\s*/i, '')
                  )}&body=${encodeURIComponent(
                    generatedPitch.split('\n').slice(2).join('\n')
                  )}`}
                >
                  Open in Mail ↗
                </a>
              )}

              {selectedContact && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={queuePitchToSloaneRelay}
                >
                  Queue to Sloane Relay ({localDateISO()})
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}