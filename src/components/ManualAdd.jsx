import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { localDateISO } from '../lib/helpers';

const SUPABASE_URL = 'https://vpqglsjocmqrsgsmetip.supabase.co';

const blank = () => ({
  full_name:        '',
  email:            '',
  phone:            '',
  linkedin_url:     '',
  instagram_handle: '',
  location_met:     '',
  encounter_date:   localDateISO(),
});

const clean = (v) => (v || '').trim();

export default function ManualAdd({ open, onClose, onSaved, onOpenExisting }) {
  const [f,       setF]       = useState(blank());
  const [busy,    setBusy]    = useState(false);
  const [err,     setErr]     = useState('');
  const [dupes,   setDupes]   = useState([]);
  const [phase,   setPhase]   = useState('form'); // 'form' | 'researching'

  const set = (k) => (e) => setF(p => ({ ...p, [k]: e.target.value }));

  function close() { setErr(''); setDupes([]); setPhase('form'); setF(blank()); onClose(); }

  async function handleResearch() {
    const name  = clean(f.full_name);
    const email = clean(f.email).toLowerCase();
    const phone = clean(f.phone);

    if (!name)             { setErr('Full name is required.'); return; }
    if (!email && !phone && !clean(f.linkedin_url) && !clean(f.instagram_handle)) {
      setErr('Enter at least one contact channel — email, phone, LinkedIn, or Instagram.');
      return;
    }

    setBusy(true); setErr('');

    try {
      // 1. Dupe check

      // 2. Insert contact with pending_verification status
      const now = new Date().toISOString();
      const where = clean(f.location_met);
      const { data: inserted, error: insErr } = await supabase
        .from('platform_contacts')
        .insert({
          full_name:          name,
          email:              email || null,
          phone:              phone || null,
          linkedin_url:       clean(f.linkedin_url) || null,
          instagram_handle:   clean(f.instagram_handle) || null,
          location_met:       where || null,
          encounter_date:     f.encounter_date || localDateISO(),
          ecosystem_target:   'NMC',
          ingestion_source:   'manual_entry',
          validation_status:  'APPROVED',
          relationship_status:'active',
          contact_tier:       4,
          funnel_status:      'pending_verification',
          notes_thread: [{
            type:      'manual_add',
            note:      `Added manually${where ? ' · ' + where : ''}. Pending August research.`,
            author:    'Charles Nnamdi',
            timestamp: now,
          }],
          metadata:   { source: 'manual_add' },
          updated_at: now,
        })
        .select('id')
        .single();

      if (insErr) throw insErr;
      const contactId = inserted.id;

      // 3. Fire August research in background — don't await, show researching state
      setPhase('researching');
      setBusy(false);

      const { data: { session } } = await supabase.auth.getSession();
      fetch(`${SUPABASE_URL}/functions/v1/august-research`, {
        method:  'POST',
        headers: {
          'Content-Type':  'application/json',
          'Authorization': `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({
          contact_id:   contactId,
          name,
          linkedin_url: clean(f.linkedin_url) || null,
          trigger:      'manual_pending',
        }),
      }).catch(() => {}); // Fire and forget — commitment card handles notification

      // 4. Navigate to contact page immediately — banner will show pending state
      setF(blank());
      setDupes([]);
      setPhase('form');
      onSaved(contactId);

    } catch (e) {
      setErr(e.message || String(e));
      setBusy(false);
    }
  }

  async function saveWithoutResearch(force) {
    const name  = clean(f.full_name);
    const email = clean(f.email).toLowerCase();
    const phone = clean(f.phone);
    if (!name) { setErr('Full name is required.'); return; }
    setBusy(true); setErr('');
    try {
      if (!force) {
        const { data: found, error: dupErr } = await supabase.rpc('find_similar_contacts', { p_name: name, p_email: email });
        if (dupErr) throw dupErr;
        if (found && found.length) { setDupes(found); setBusy(false); return; }
      }
      const now = new Date().toISOString();
      const where = clean(f.location_met);
      const { data, error } = await supabase
        .from('platform_contacts')
        .insert({
          full_name:          name,
          email:              email || null,
          phone:              phone || null,
          linkedin_url:       clean(f.linkedin_url) || null,
          instagram_handle:   clean(f.instagram_handle) || null,
          location_met:       where || null,
          encounter_date:     f.encounter_date || localDateISO(),
          ecosystem_target:   'NMC',
          ingestion_source:   'manual_entry',
          validation_status:  'APPROVED',
          relationship_status:'active',
          contact_tier:       4,
          funnel_status:      'active',
          notes_thread: [{
            type:      'manual_add',
            note:      `Added manually${where ? ' · ' + where : ''}.`,
            author:    'charles',
            timestamp: now,
          }],
          metadata:   { source: 'manual_add' },
          updated_at: now,
        })
        .select('id')
        .single();
      if (error) throw error;
      setF(blank()); setDupes([]);
      onSaved(data.id);
    } catch (e) {
      setErr(e.message || String(e));
    }
    setBusy(false);
  }

  if (!open) return null;

  return (
    <div className={`overlay${open ? ' open' : ''}`}>
      <div className="sheet" style={{ maxWidth: 460 }}>
        <div className="sheet-handle" />

        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
          <div style={{ fontSize:'.7rem', fontWeight:700, color:'var(--accent-silver)', letterSpacing:'2px', textTransform:'uppercase' }}>
            Add Contact
          </div>
          <button className="btn btn-ghost btn-sm" onClick={close}>✕</button>
        </div>

        {/* ── REQUIRED FIELDS ── */}
        <div className="input-group">
          <label>Full Name *</label>
          <input className="hud-in" value={f.full_name} onChange={set('full_name')} placeholder="First Last" autoFocus />
        </div>

        <div className="grid-2">
          <div className="input-group">
            <label>Email</label>
            <input className="hud-in" type="email" value={f.email} onChange={set('email')} />
          </div>
          <div className="input-group">
            <label>Phone</label>
            <input className="hud-in" type="tel" value={f.phone} onChange={set('phone')} />
          </div>
        </div>

        <div style={{ fontSize:'.55rem', color:'var(--text-muted)', marginTop:-8, marginBottom:14 }}>
          At least one channel required. Missing fields completed via August AI Search.
        </div>

        <div className="grid-2">
          <div className="input-group">
            <label>LinkedIn URL</label>
            <input className="hud-in" value={f.linkedin_url} onChange={set('linkedin_url')} placeholder="linkedin.com/in/…" />
          </div>
          <div className="input-group">
            <label>Instagram</label>
            <input className="hud-in" value={f.instagram_handle} onChange={set('instagram_handle')} placeholder="@handle" />
          </div>
        </div>

        <div style={{ fontSize:'.55rem', color:'var(--text-muted)', marginTop:-8, marginBottom:14 }}>
          https://www.linkedin.com/in/ …
        </div>

        {/* ── CONTEXT FIELDS ── */}
        <div className="grid-2">
          <div className="input-group">
            <label>Where We Met</label>
            <input className="hud-in" value={f.location_met} onChange={set('location_met')} placeholder="NYFW, email…" />
          </div>
          <div className="input-group">
            <label>Date</label>
            <input className="hud-in" type="date" value={f.encounter_date} onChange={set('encounter_date')} />
          </div>
        </div>

        {/* ── DUPE WARNING ── */}
        {dupes.length > 0 && (
          <div style={{ padding:10, marginBottom:12, background:'rgba(255,183,77,.1)', border:'1px solid rgba(255,183,77,.35)', borderRadius:6 }}>
            <div style={{ fontSize:'.62rem', fontWeight:700, color:'#FFB74D', letterSpacing:'1px', textTransform:'uppercase', marginBottom:8 }}>
              Possible match already in CRM
            </div>
            {dupes.map(d => (
              <div key={d.id} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8, marginBottom:6 }}>
                <div style={{ fontSize:'.72rem', lineHeight:1.4 }}>
                  <div style={{ fontWeight:700 }}>{d.full_name}</div>
                  <div style={{ color:'var(--text-muted)' }}>{[d.company_node, d.job_title, d.email].filter(Boolean).join(' · ')}</div>
                </div>
                <button className="btn btn-outline btn-sm" onClick={() => { close(); onOpenExisting(d.id); }}>Open</button>
              </div>
            ))}
            <button className="btn btn-outline btn-sm" style={{ width:'100%', marginTop:4 }} disabled={busy} onClick={() => handleResearch()}>
              Not the same — research anyway
            </button>
          </div>
        )}

        {/* ── ERROR ── */}
        {err && (
          <div style={{ padding:'10px 12px', marginBottom:12, background:'rgba(207,102,121,.12)', border:'1px solid rgba(207,102,121,.3)', borderRadius:6, color:'#CF6679', fontSize:'.7rem', lineHeight:1.5 }}>
            {err}
          </div>
        )}

        {/* ── ACTIONS ── */}
        <button className="btn btn-silver" style={{ marginBottom:8 }} disabled={busy} onClick={handleResearch}>
          {busy ? 'Working…' : '🔍 Research & Add'}
        </button>
        <button className="btn btn-ghost" style={{ width:'100%', marginBottom:8 }} disabled={busy} onClick={() => saveWithoutResearch(false)}>
          Add without research
        </button>
        <button className="btn btn-ghost" style={{ width:'100%', fontSize:'.6rem' }} onClick={close}>Cancel</button>
      </div>
    </div>
  );
}
