import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ContactCard from '../components/ContactCard';
import {
  localDateISO,
  parseMultiChannelContacts,
  parseThread,
  tempInfo,
} from '../lib/helpers';
import { supabase } from '../lib/supabase';

const TABS = [
  { key: 'active', label: 'Active' },
  { key: 'frozen', label: 'Frozen' },
  { key: 'archive', label: 'Archive' },
  { key: 'all', label: 'All' },
];

export default function Contacts() {
  const navigate = useNavigate();
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('active');
  const [tierFilter, setTierFilter] = useState('all');

  // Debounced search state to prevent keystroke lag
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // Multi-channel Import & Intake Drawer
  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState('quick_paste');
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState('');
  const fileInputRef = useRef(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim().toLowerCase()), 180);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('platform_contacts')
      .select(
        [
          'id, full_name, company_node, job_title, email, phone, linkedin_url, instagram_handle',
          'current_temp, contact_tier, relationship_status, funnel_status',
          'notes_thread, ingestion_source, encounter_date, created_at',
        ].join(', ')
      )
      .neq('full_name', 'AuraLens Heartbeat')
      .order('updated_at', { ascending: false });

    const enriched = (data || [])
      .filter((c) => c.full_name && c.full_name !== 'Unknown Profile Entry')
      .map((c) => {
        const info = tempInfo(c);
        return {
          ...c,
          live_temp: info.temp,
          retentionStage: info.stage,
          encounterCount: info.encounterCount,
        };
      });

    setContacts(enriched);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  const filteredContacts = useMemo(() => {
    return contacts.filter((c) => {
      if (tab === 'active' && (c.live_temp <= 0 || c.relationship_status === 'archived')) {
        return false;
      }
      if (tab === 'frozen' && (c.live_temp > 0 || c.relationship_status === 'archived')) {
        return false;
      }
      if (tab === 'archive' && c.relationship_status !== 'archived') {
        return false;
      }
      if (tierFilter !== 'all' && String(c.contact_tier) !== tierFilter) {
        return false;
      }
      if (debouncedSearch) {
        const hay = `${c.full_name || ''} ${c.company_node || ''} ${c.job_title || ''} ${
          c.email || ''
        }`.toLowerCase();
        if (!hay.includes(debouncedSearch)) return false;
      }
      return true;
    });
  }, [contacts, tab, tierFilter, debouncedSearch]);

  async function handleCsvFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportMode('csv');
    setImportText(text);
  }

  async function handleRunImport() {
    const parsed = parseMultiChannelContacts(importText, importMode);
    if (parsed.length === 0) {
      setImportSummary('No valid contacts detected in input.');
      return;
    }

    setImporting(true);
    setImportSummary('');
    let createdCount = 0;
    let mergedCount = 0;

    for (const item of parsed) {
      let existing = null;
      if (item.email) {
        const { data } = await supabase
          .from('platform_contacts')
          .select('*')
          .ilike('email', item.email)
          .limit(1)
          .maybeSingle();
        existing = data;
      }
      if (!existing && item.full_name) {
        const { data } = await supabase
          .from('platform_contacts')
          .select('*')
          .ilike('full_name', item.full_name)
          .limit(1)
          .maybeSingle();
        existing = data;
      }

      if (existing) {
        const thread = parseThread(existing.notes_thread).slice();
        thread.push({
          type: item.event_type || 'merged_intake',
          note: item.note,
          author: 'Charles Nnamdi',
          timestamp: new Date().toISOString(),
        });
        await supabase
          .from('platform_contacts')
          .update({
            company_node: existing.company_node || item.company_node || null,
            job_title: existing.job_title || item.job_title || null,
            email: existing.email || item.email || null,
            phone: existing.phone || item.phone || null,
            linkedin_url: existing.linkedin_url || item.linkedin_url || null,
            instagram_handle: existing.instagram_handle || item.instagram_handle || null,
            notes_thread: thread,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id);
        mergedCount++;
      } else {
        await supabase.from('platform_contacts').insert({
          full_name: item.full_name,
          company_node: item.company_node || null,
          job_title: item.job_title || null,
          email: item.email || null,
          phone: item.phone || null,
          linkedin_url: item.linkedin_url || null,
          instagram_handle: item.instagram_handle || null,
          ingestion_source: item.ingestion_source,
          encounter_date: item.encounter_date || localDateISO(),
          contact_tier: item.contact_tier || 2,
          relationship_status: 'active',
          funnel_status: 'active',
          current_temp: 35,
          notes_thread: [
            {
              type: item.event_type || 'initial_intake',
              note: item.note,
              author: 'Charles Nnamdi',
              timestamp: new Date().toISOString(),
            },
          ],
        });
        createdCount++;
      }
    }

    setImporting(false);
    setImportText('');
    setImportSummary(
      `Intake complete: ${createdCount} new entries created, ${mergedCount} existing entries merged cleanly.`
    );
    loadContacts();
  }

  return (
    <div style={{ padding: '16px', maxWidth: '760px', margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '14px',
        }}
      >
        <h2 style={{ margin: 0, fontSize: '16px', letterSpacing: '0.14em' }}>
          CONTACTS ({filteredContacts.length})
        </h2>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            setImportOpen((prev) => !prev);
            setImportSummary('');
          }}
        >
          {importOpen ? 'Close Intake' : '+ Import & Intake'}
        </button>
      </div>

      {/* Multi-Channel Import & Intake Drawer */}
      {importOpen && (
        <div className="contact-card" style={{ padding: '16px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
            {[
              { key: 'quick_paste', label: 'SMS / IG / FB / LinkedIn Paste' },
              { key: 'gmail_pitch', label: 'Gmail Pitch Thread (Vogue/Elle)' },
              { key: 'csv', label: 'CSV / Google Contacts' },
            ].map((m) => (
              <button
                key={m.key}
                type="button"
                className={`btn btn-sm ${importMode === m.key ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setImportMode(m.key)}
              >
                {m.label}
              </button>
            ))}
          </div>

          {importMode === 'csv' && (
            <div style={{ marginBottom: '10px' }}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFile}
                style={{ fontSize: '12px' }}
              />
            </div>
          )}

          <textarea
            rows={4}
            className="input"
            placeholder={
              importMode === 'gmail_pitch'
                ? 'Paste raw Gmail pitch email or thread (automatically strips your signature & backdates to pitch date)...'
                : importMode === 'csv'
                ? 'Upload a Google Contacts / LinkedIn CSV above or paste CSV rows here...'
                : 'Marcus Reid — VP Brand Partnerships, Procter & Gamble | marcus.reid@pg.com | IG @marcusreid.cincy | Met at CAC gala'
            }
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            style={{ width: '100%', marginBottom: '10px' }}
          />

          {importSummary && (
            <div style={{ fontSize: '12px', color: '#81C784', marginBottom: '10px' }}>
              {importSummary}
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={importing || !importText.trim()}
            onClick={handleRunImport}
          >
            {importing ? 'Deduplicating & Ingesting...' : 'Parse & Merge into AuraCRM →'}
          </button>
        </div>
      )}

      {/* Clean Segmented Tabs + Single Tier Filter (Zero Duplicate Status Dropdown) */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px',
          marginBottom: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', gap: '6px' }}>
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`btn btn-sm ${tab === t.key ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by Tier"
          value={tierFilter}
          onChange={(e) => setTierFilter(e.target.value)}
          className="input"
          style={{ width: 'auto', padding: '6px 10px', fontSize: '12px' }}
        >
          <option value="all">All Tiers</option>
          <option value="1">T1 — Primary</option>
          <option value="2">T2 — High Value</option>
          <option value="3">T3 — Maintenance</option>
          <option value="4">T4 — Unqualified</option>
        </select>
      </div>

      <input
        type="search"
        className="input"
        placeholder="Search name, company, title, or email..."
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        style={{ width: '100%', marginBottom: '14px' }}
      />

      {loading ? (
        <div className="spinner" />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {filteredContacts.map((c) => (
            <ContactCard
              key={c.id}
              c={c}
              onClick={() => navigate(`/contact/${c.id}`)}
            />
          ))}
        </div>
      )}
    </div>
  );
}