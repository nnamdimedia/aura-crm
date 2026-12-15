import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { supabase, SUPABASE_URL } from '../lib/supabase';
import {
  tempColor,
  tempLabel,
  tempInfo,
  tierFullLabel,
  relativeDate,
  formatDate,
  daysSince,
  appendNote,
  must,
  parseThread,
  EVENT_META,
  PIPELINE_STAGES,
  stageLabel,
  localDateISO,
  INGESTION_LABELS,
  getTouchNumber,
} from '../lib/helpers';

function useToast() {
  const [msg, setMsg] = useState('');
  const [visible, setVisible] = useState(false);
  const t = useRef(null);
  const show = useCallback((m) => {
    setMsg(m);
    setVisible(true);
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => setVisible(false), 3000);
  }, []);
  return { msg, visible, show };
}

const COMM_OPTIONS = [
  { key: 'phone',     icon: '📞', label: 'Call',      href: (c) => (c.phone ? `tel:${c.phone}` : null) },
  { key: 'sms',       icon: '💬', label: 'Text',      href: (c) => (c.phone ? `sms:${c.phone}` : null) },
  { key: 'email',     icon: '📧', label: 'Email',     href: (c) => (c.email ? `mailto:${c.email}` : null) },
  {
    key: 'whatsapp',
    icon: '🟢',
    label: 'WhatsApp',
    href: (c) =>
      c.whatsapp_number || c.phone
        ? `https://wa.me/${(c.whatsapp_number || c.phone).replace(/\D/g, '')}`
        : null,
  },
  { key: 'facetime',  icon: '📱', label: 'FaceTime',  href: (c) => (c.phone ? `facetime:${c.phone}` : null) },
  {
    key: 'linkedin',
    icon: '💼',
    label: 'LinkedIn',
    href: (c) =>
      c.linkedin_url
        ? c.linkedin_url.startsWith('http')
          ? c.linkedin_url
          : `https://${c.linkedin_url}`
        : null,
  },
  {
    key: 'instagram',
    icon: '📸',
    label: 'Instagram',
    href: (c) => (c.instagram_handle ? `https://ig.me/m/${c.instagram_handle.replace('@', '')}` : null),
  },
];

const OUTCOMES = [
  { key: 'meeting',         label: 'Great Meeting',     icon: '🤝', temp: '+12°' },
  { key: 'phone_call',      label: 'Good Conversation', icon: '📞', temp: '+10°' },
  { key: 'positive_signal', label: 'Positive Signal',   icon: '✅', temp: '+6°'  },
  { key: 'voicemail_left',  label: 'Left Voicemail',    icon: '📱', temp: '+2°'  },
  { key: 'no_answer',       label: 'No Answer',         icon: '📵', temp: '+1°'  },
];

// Active Acquisition Cadence: Days 1 / 4 / 10 / 21 -> Drip (45 / 90 / 180)
const TOUCH_SCHEDULE = [
  { n: 1, label: 'Thank-You & Intro',    days: 1,   ch: 'email' },
  { n: 2, label: 'Value & Positioning',  days: 4,   ch: 'email' },
  { n: 3, label: 'Research Insight',     days: 10,  ch: 'email' },
  { n: 4, label: 'Direct Proposal / Ask',days: 21,  ch: 'email' },
  { n: 5, label: 'Drip Check-In',        days: 45,  ch: 'email' },
  { n: 6, label: 'Quarterly Touch',      days: 90,  ch: 'email' },
  { n: 7, label: '180-Day Review',       days: 180, ch: 'email' },
];

const SECTION_DEFS = [
  { key: 'PERSON',   label: 'Person'                 },
  { key: 'COMPANY',  label: 'Company'                },
  { key: 'OUTREACH', label: 'Outreach Angles'        },
  { key: 'VERIFY',   label: 'Verify Before Outreach' },
];

function toTitleCase(str) {
  return str.replace(/(^|\s|-)\S/g, (x) => x.toUpperCase());
}

function parseAugustSections(content, researchType = 'person') {
  const sections = {};
  let currentKey = null;
  let buffer = [];

  for (const raw of content.split('\n')) {
    const line = raw.trim();
    const match = line.match(/^##(\w+)##$/);
    if (match) {
      if (currentKey) sections[currentKey] = buffer;
      currentKey = match[1];
      buffer = [];
    } else if (currentKey && line) {
      buffer.push(line);
    }
  }
  if (currentKey) sections[currentKey] = buffer;

  if (Object.keys(sections).length === 0 && content.trim()) {
    const typeMap = {
      person: 'PERSON',
      company: 'COMPANY',
      outreach_angle: 'OUTREACH',
      news_trigger: 'VERIFY',
    };
    const key = typeMap[researchType] || 'PERSON';
    sections[key] = content.split('\n').filter((l) => l.trim());
  }

  return sections;
}

function ResearchBullet({ line, onAngleTap }) {
  const raw = line.replace(/^[•\-]\s*/, '').replace(/\*\*/g, '');
  const colonIdx = raw.indexOf(':');
  const hasLabel =
    colonIdx > 0 &&
    colonIdx < 40 &&
    !/https?:/.test(raw.slice(0, colonIdx)) &&
    !/\//.test(raw.slice(0, colonIdx)) &&
    /^[A-Z]/.test(raw.slice(0, colonIdx).trim());
  const label = hasLabel ? raw.slice(0, colonIdx) : null;
  const body = hasLabel ? raw.slice(colonIdx + 1).trim() : raw;

  const tokens = [];
  const tokenRegex = /(\[https?:\/\/[^\]]+\])/g;
  let last = 0;
  let m;
  while ((m = tokenRegex.exec(body)) !== null) {
    if (m.index > last) tokens.push({ type: 'text', value: body.slice(last, m.index) });
    tokens.push({ type: 'link', value: m[1].slice(1, -1) });
    last = m.index + m[0].length;
  }
  if (last < body.length) tokens.push({ type: 'text', value: body.slice(last) });

  return (
    <div
      onClick={onAngleTap ? () => onAngleTap(body) : undefined}
      style={{
        display: 'flex',
        gap: 6,
        marginBottom: 5,
        alignItems: 'flex-start',
        cursor: onAngleTap ? 'pointer' : 'default',
        borderRadius: 4,
        padding: onAngleTap ? '2px 4px' : 0,
        background: onAngleTap ? 'rgba(255,255,255,.02)' : 'transparent',
      }}
    >
      <span style={{ color: 'var(--text-muted)', fontSize: '.7rem', marginTop: 1, flexShrink: 0 }}>•</span>
      <span style={{ fontSize: '.72rem', lineHeight: 1.55, flex: 1 }}>
        {label && (
          <span style={{ color: 'var(--accent-silver)', fontWeight: 700 }}>{toTitleCase(label)}: </span>
        )}
        {tokens.map((t, i) => {
          if (t.type === 'text') {
            return (
              <span key={i} style={{ color: 'var(--text-muted)' }}>
                {t.value.charAt(0).toUpperCase() + t.value.slice(1)}
              </span>
            );
          }
          if (t.type === 'link') {
            const domain = t.value.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
            return (
              <a
                key={i}
                href={t.value}
                target="_blank"
                rel="noreferrer"
                style={{
                  color: 'var(--accent-green)',
                  textDecoration: 'none',
                  marginLeft: 4,
                  fontSize: '.62rem',
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                }}
              >
                🔗 {domain}
              </a>
            );
          }
          return null;
        })}
        {onAngleTap && (
          <span style={{ fontSize: '.5rem', color: 'var(--text-muted)', marginLeft: 6 }}>tap to use</span>
        )}
      </span>
    </div>
  );
}

function AugustResearchCard({ entry, isMostRecent, globalExpand, onAngleTap, onDelete }) {
  const isAugust =
    entry.author === 'August' ||
    entry.author === 'august_automated' ||
    entry.author === 'August (Cached)';
  const sections = parseAugustSections(entry.content, entry.research_type);
  const hasDelimiters = Object.keys(sections).some((k) => ['PERSON', 'COMPANY', 'OUTREACH'].includes(k));

  const [cardExpanded, setCardExpanded] = useState(isMostRecent);
  useEffect(() => {
    setCardExpanded(globalExpand);
  }, [globalExpand]);

  const [sectionOpen, setSectionOpen] = useState({ PERSON: true, COMPANY: true, OUTREACH: true });

  const toggleCard = () => {
    setCardExpanded((e) => {
      if (!e) setSectionOpen({ PERSON: true, COMPANY: true, OUTREACH: true });
      return !e;
    });
  };

  const toggleSection = (key) => setSectionOpen((prev) => ({ ...prev, [key]: !prev[key] }));

  const preview = (key) => {
    const lines = sections[key];
    if (!lines || lines.length === 0) return [];
    const text = lines[0]
      .replace(/^[•\-]\s*/, '')
      .replace(/\*\*/g, '')
      .replace(/\[https?:\/\/[^\]]+\]/g, '')
      .trim();
    if (text.length <= 60) return [text];
    return [text.slice(0, 60) + '…', text.slice(60, 120) + (text.length > 120 ? '…' : '')];
  };

  const labelStyle = {
    fontSize: '.55rem',
    fontWeight: 700,
    color: 'var(--accent-silver)',
    letterSpacing: '2px',
    textTransform: 'uppercase',
  };

  return (
    <div
      style={{
        marginBottom: 10,
        opacity: entry.is_current ? 1 : 0.6,
        border: '1px solid var(--border-light)',
        borderRadius: 7,
        overflow: 'hidden',
      }}
    >
      <div
        onClick={toggleCard}
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '8px 10px',
          cursor: 'pointer',
          background: 'var(--bg-primary)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
          {isAugust && (
            <span
              style={{
                fontSize: '.5rem',
                background: 'rgba(255,183,77,.15)',
                color: '#FFB74D',
                border: '1px solid rgba(255,183,77,.3)',
                padding: '1px 5px',
                borderRadius: 3,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              AUTO
            </span>
          )}
          <span style={{ fontSize: '.55rem', color: 'var(--text-muted)', flexShrink: 0 }}>
            {isAugust ? entry.author : entry.author} · {relativeDate(entry.created_at)}
          </span>
          {isMostRecent && (
            <span
              style={{
                fontSize: '.48rem',
                background: 'rgba(3,218,198,.12)',
                color: '#03DAC6',
                border: '1px solid rgba(3,218,198,.3)',
                padding: '1px 5px',
                borderRadius: 3,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              CURRENT
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {onDelete && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDelete(entry.id);
              }}
              style={{
                background: 'none',
                border: 'none',
                color: '#CF6679',
                cursor: 'pointer',
                fontSize: '.6rem',
                fontWeight: 700,
                padding: '0 4px',
                fontFamily: 'var(--font)',
              }}
            >
              ✕
            </button>
          )}
          <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
            {cardExpanded ? '▾' : '▸'}
          </span>
        </div>
      </div>

      {!cardExpanded && hasDelimiters && (
        <div style={{ padding: '4px 10px 8px 10px', borderTop: '1px solid var(--border-light)' }}>
          {SECTION_DEFS.filter((d) => d.key !== 'VERIFY').map((def) => {
            const lines = preview(def.key);
            if (!lines.length) return null;
            return (
              <div key={def.key} style={{ marginTop: 5 }}>
                <div style={{ fontSize: '.5rem', fontWeight: 700, color: 'var(--accent-silver)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: 2 }}>
                  {def.label}
                </div>
                {lines.map((l, i) => (
                  <div key={i} style={{ fontSize: '.55rem', color: 'var(--text-muted)', lineHeight: 1.4, paddingLeft: 8 }}>
                    {l}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {cardExpanded && (
        <div style={{ padding: '8px 10px' }}>
          {hasDelimiters ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {SECTION_DEFS.map((def) => {
                const lines = sections[def.key];
                if (!lines || lines.length === 0) return null;
                const open = sectionOpen[def.key];
                return (
                  <div key={def.key}>
                    <div
                      onClick={() => toggleSection(def.key)}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'baseline',
                        cursor: 'pointer',
                        marginBottom: open ? 5 : 0,
                      }}
                    >
                      <span style={labelStyle}>{def.label}</span>
                      {!open && (
                        <span style={{ fontSize: '.55rem', color: 'var(--text-muted)', marginLeft: 8, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {preview(def.key)[0] || ''}
                        </span>
                      )}
                      <span style={{ fontSize: '.55rem', color: 'var(--text-muted)', fontWeight: 700, marginLeft: 6, flexShrink: 0 }}>
                        {open ? '▾' : '▸'}
                      </span>
                    </div>
                    {open &&
                      lines.map((line, i) => (
                        <ResearchBullet
                          key={i}
                          line={line}
                          onAngleTap={def.key === 'OUTREACH' ? onAngleTap : undefined}
                        />
                      ))}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: '.72rem', color: 'var(--accent-silver)', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
              {entry.content}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function Contact() {
  const { id } = useParams();
  const toast = useToast();

  const [contact, setContact] = useState(null);
  const [notes, setNotes] = useState([]);
  const [pipelines, setPipelines] = useState([]);
  const [releases, setReleases] = useState([]);
  const [research, setResearch] = useState([]);
  const [funnelTouches, setFunnelTouches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [editFields, setEditFields] = useState({});
  const [returnPrompt, setReturnPrompt] = useState(false);
  const [pendingComm, setPendingComm] = useState(null);
  const [outcomeSheet, setOutcomeSheet] = useState(false);
  const [sloaneRelay, setSloaneRelay] = useState(false);
  const [relayText, setRelayText] = useState('');
  const [addPipeSheet, setAddPipeSheet] = useState(false);
  const [newPipe, setNewPipe] = useState({ entity: 'NMC', pitch_type: 'brand_campaign' });
  const [newAssociate, setNewAssociate] = useState('');
  const [researchOpen, setResearchOpen] = useState(false);
  const [allResearchOpen, setAllResearchOpen] = useState(true);
  const [reresearching, setReresearching] = useState(false);
  const [researchCooldown, setResearchCooldown] = useState(false);
  const [newResearch, setNewResearch] = useState({ type: 'person', content: '' });
  const [advancingTouch, setAdvancingTouch] = useState(false);
  const [anglePopup, setAnglePopup] = useState(null);
  const [composeOptions, setComposeOptions] = useState(false);
  const [funnelOpen, setFunnelOpen] = useState(false);
  const [crmOpen, setCrmOpen] = useState(false);
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [associatesOpen, setAssociatesOpen] = useState(false);
  const [researchPanelOpen, setResearchPanelOpen] = useState(true);
  const [releasesOpen, setReleasesOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);

  const loadContact = useCallback(async () => {
    const [{ data: c }, { data: res }, { data: touches }] = await Promise.all([
      supabase.from('platform_contacts').select('*').eq('id', id).single(),
      supabase.from('contact_research').select('*').eq('contact_id', id).order('created_at', { ascending: false }),
      supabase.from('funnel_touches').select('*').eq('contact_id', id).order('touch_number', { ascending: true }),
    ]);

    if (!c) {
      setLoading(false);
      return;
    }
    setContact(c);
    setResearch(res || []);
    setFunnelTouches(touches || []);

    if (c.email) {
      const { data: relRows } = await supabase
        .from('model_releases')
        .select('id,first_name,last_name,classification,signing_date,status,ai_addendum_signed,ai_rights_deferred,is_minor,created_at')
        .eq('email', c.email)
        .order('created_at', { ascending: false });
      setReleases(relRows || []);
    }

    const thread = parseThread(c.notes_thread);
    setNotes(thread.slice().reverse());
    setEditFields({
      next_action:          c.next_action || '',
      follow_up_at:         c.follow_up_at || localDateISO(),
      relationship_status:  c.relationship_status || 'active',
      contact_tier:         c.contact_tier || 4,
      connection_rationale: c.connection_rationale || '',
    });

    const { data: p } = await supabase
      .from('pipeline')
      .select('*')
      .eq('contact_id', id)
      .order('created_at', { ascending: false });
    setPipelines(p || []);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    loadContact();
    const ch = supabase
      .channel(`contact-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'platform_contacts', filter: `id=eq.${id}` }, loadContact)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'contact_research', filter: `contact_id=eq.${id}` }, loadContact)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [id, loadContact]);

  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === 'visible' && pendingComm) setReturnPrompt(true);
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [pendingComm]);

  function openAuraStageEstimate() {
    if (!contact) return;
    const baseOrigin =
      contact.ecosystem_target === 'NFINITY'
        ? 'https://book.nfinitystudios.com'
        : 'https://portal.charlesnnamdi.com';
    const params = new URLSearchParams({
      view:       'estimate',
      contact_id: contact.id,
      name:       contact.full_name || '',
      email:      contact.email || '',
      phone:      contact.phone || '',
      company:    contact.company_node || '',
    });
    window.open(`${baseOrigin}/operations?${params.toString()}`, '_blank', 'noopener,noreferrer');
  }

  function getFunnelNext(c, touches) {
    if (!c) return null;

    if (c.outreach_window_active && c.outreach_window_expires_at && new Date(c.outreach_window_expires_at) > new Date()) {
      const hrs = ((new Date(c.outreach_window_expires_at) - new Date()) / 3600000).toFixed(0);
      return { label: `⚡ News trigger — act within ${hrs}h`, color: '#EF5350', urgent: true };
    }

    if (c.funnel_status === 'dormant') {
      return { label: 'Dormant — Re-engage or review in Frozen/Archive.', color: 'var(--text-muted)', urgent: false };
    }
    if (c.funnel_status === 'completed') {
      return { label: `180-day review · ${formatDate(c.review_at)}`, color: 'var(--text-muted)', urgent: false };
    }
    if (c.funnel_status === 'paused') {
      return { label: 'Funnel paused', color: 'var(--text-muted)', urgent: false };
    }
    if (c.funnel_status === 'dnc') {
      return { label: 'Do Not Contact', color: '#CF6679', urgent: false };
    }

    const nextTouch = touches.find((t) => t.status === 'scheduled');
    if (!nextTouch) {
      const nextNum = (c.current_touch || 0) + 1;
      const cfg = TOUCH_SCHEDULE.find((s) => s.n === nextNum);
      if (!cfg) return { label: 'Cadence complete — 180d review window', color: 'var(--text-muted)', urgent: false };
      const baseDate = new Date(c.encounter_date || c.created_at || Date.now());
      const dueMs = baseDate.getTime() + cfg.days * 86400000;
      const daysLeft = Math.round((dueMs - Date.now()) / 86400000);
      const urgent = daysLeft <= 0;
      return {
        label: `T${cfg.n} · ${cfg.label} · ${urgent ? `${Math.abs(daysLeft)}d overdue` : `due ${formatDate(new Date(dueMs))}`}`,
        color: urgent ? '#EF5350' : daysLeft <= 2 ? '#FFB74D' : 'var(--accent-green)',
        daysLeft,
        urgent,
      };
    }

    const cfg = TOUCH_SCHEDULE.find((s) => s.n === nextTouch.touch_number);
    const dueMs = new Date(nextTouch.scheduled_at).getTime();
    const daysLeft = Math.round((dueMs - Date.now()) / 86400000);
    const urgent = daysLeft <= 0;

    return {
      label: `T${nextTouch.touch_number} · ${cfg?.label || ''} · ${
        urgent ? `${Math.abs(daysLeft)}d overdue` : `due ${formatDate(new Date(dueMs))}`
      }`,
      color: urgent ? '#EF5350' : daysLeft <= 2 ? '#FFB74D' : 'var(--accent-green)',
      touch: nextTouch,
      daysLeft,
      urgent,
    };
  }

  async function attempt(label, fn) {
    try {
      await fn();
      return true;
    } catch (e) {
      toast.show(`${label} failed: ${e.message || e}`);
      return false;
    }
  }

  async function initiateComm(opt) {
    const href = opt.href(contact);
    if (!href) {
      toast.show('No contact info for this channel');
      return;
    }
    if (contact.is_minor && contact.minor_direct_block) {
      toast.show('Direct contact blocked — route through guardian');
      return;
    }

    setPendingComm(opt);
    await attempt('Logging', async () => {
      await appendNote(id, {
        type: 'initiated_outreach',
        note: `Initiated ${opt.label} via AuraCRM`,
        author: 'Charles Nnamdi',
      });
      await must(supabase.from('platform_contacts').update({ pending_log_confirmation: true }).eq('id', id));
    });
    window.location.href = href;
  }

  async function logOutcome(key) {
    setOutcomeSheet(false);
    setReturnPrompt(false);
    const label = OUTCOMES.find((o) => o.key === key)?.label || key;
    const ok = await attempt('Logging', async () => {
      await appendNote(id, { type: key, note: `${label} logged from AuraCRM.`, author: 'Charles Nnamdi' });
      await must(supabase.from('platform_contacts').update({ pending_log_confirmation: false }).eq('id', id));
    });
    setPendingComm(null);
    if (ok) {
      toast.show('Logged ✓');
      loadContact();
    }
  }

  async function logNoAnswer() {
    setReturnPrompt(false);
    const ok = await attempt('Logging', async () => {
      await appendNote(id, { type: 'no_answer', note: 'No answer.', author: 'Charles Nnamdi' });
      await must(supabase.from('platform_contacts').update({ pending_log_confirmation: false }).eq('id', id));
    });
    setPendingComm(null);
    if (ok) {
      toast.show('No answer logged');
      loadContact();
    }
  }

  async function advanceFunnelTouch(touchNumber, outcome) {
    setAdvancingTouch(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/funnel-scheduler`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({ action: 'advance', contact_id: id, touch_number: touchNumber, outcome }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Advance failed');
      toast.show(`T${touchNumber} marked ${outcome} ✓`);
      loadContact();
    } catch (e) {
      toast.show(`Funnel advance failed: ${e.message}`);
    }
    setAdvancingTouch(false);
  }

  async function submitRelay() {
    if (!relayText.trim()) return;
    const ok = await attempt('Sending', () =>
      appendNote(id, {
        type: 'pending_log',
        note: relayText.trim(),
        author: 'Charles Nnamdi',
        pending_sloane_review: true,
      })
    );
    if (!ok) return;
    setRelayText('');
    setSloaneRelay(false);
    toast.show('Sent to Sloane ✓');
    loadContact();
  }

  async function saveEdits() {
    const ok = await attempt('Saving', () =>
      must(
        supabase
          .from('platform_contacts')
          .update({
            next_action:          editFields.next_action,
            follow_up_at:         editFields.follow_up_at,
            relationship_status:  editFields.relationship_status,
            contact_tier:         parseInt(editFields.contact_tier),
            connection_rationale: editFields.connection_rationale,
            updated_at:           new Date().toISOString(),
          })
          .eq('id', id)
      )
    );
    if (!ok) return;
    setEditMode(false);
    toast.show('Saved ✓');
    loadContact();
  }

  async function handleFrozenDeepDive(decision) {
    if (decision === 'utilize') {
      await appendNote(id, {
        type: 'deep_dive_utilized',
        note: '30-Day Frozen Report Deep Dive utilized — fresh August dossier requested.',
        author: 'Charles Nnamdi',
      });
      toast.show('Deep Dive triggered · August researching…');
      await runReresearch();
    } else {
      await appendNote(id, {
        type: 'deep_dive_deferred',
        note: '30-Day Frozen Report Deep Dive deferred.',
        author: 'Charles Nnamdi',
      });
      toast.show('Deep Dive deferred');
      loadContact();
    }
  }

  async function handleRefresh180Days() {
    await appendNote(id, {
      type: 'decay_refreshed_180d',
      note: 'Decay timer refreshed +180 days (❄️) from Archive Report.',
      author: 'Charles Nnamdi',
    });
    await must(
      supabase
        .from('platform_contacts')
        .update({
          relationship_status: 'active',
          funnel_status: 'active',
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
    );
    toast.show('❄️ Decay refreshed +180 days · Running August dossier');
    await runReresearch();
  }

  async function addAssociate() {
    const name = newAssociate.trim();
    if (!name) return;
    const existing = Array.isArray(contact.associates) ? contact.associates : [];
    if (existing.includes(name)) {
      setNewAssociate('');
      return;
    }
    const ok = await attempt('Adding', () =>
      must(
        supabase
          .from('platform_contacts')
          .update({ associates: [...existing, name], updated_at: new Date().toISOString() })
          .eq('id', id)
      )
    );
    if (!ok) return;
    setNewAssociate('');
    toast.show('Added ✓');
    loadContact();
  }

  async function removeAssociate(name) {
    const existing = Array.isArray(contact.associates) ? contact.associates : [];
    await attempt('Removing', () =>
      must(
        supabase
          .from('platform_contacts')
          .update({ associates: existing.filter((a) => a !== name), updated_at: new Date().toISOString() })
          .eq('id', id)
      )
    );
    loadContact();
  }

  async function addPipeline() {
    const stages = PIPELINE_STAGES[newPipe.entity]?.[newPipe.pitch_type] || [];
    const ok = await attempt('Adding pipeline', () =>
      must(
        supabase.from('pipeline').insert({
          contact_id: id,
          entity: newPipe.entity,
          pitch_type: newPipe.pitch_type,
          stage: stages[0] || 'relationship',
          temp_at_stage_entry: contact?.current_temp,
          assigned_to: 'Charles Nnamdi',
        })
      )
    );
    if (!ok) return;
    setAddPipeSheet(false);
    toast.show('Pipeline added ✓');
    loadContact();
  }

  async function advanceStage(pipe) {
    const stages = PIPELINE_STAGES[pipe.entity]?.[pipe.pitch_type] || [];
    const idx = stages.indexOf(pipe.stage);
    if (idx < 0 || idx >= stages.length - 1) {
      toast.show('Already at final stage');
      return;
    }
    const ok = await attempt('Advancing', () =>
      must(
        supabase
          .from('pipeline')
          .update({
            stage: stages[idx + 1],
            stage_entered_at: new Date().toISOString(),
            temp_at_stage_entry: contact?.current_temp,
            updated_at: new Date().toISOString(),
          })
          .eq('id', pipe.id)
      )
    );
    if (ok) {
      toast.show(`Advanced → ${stageLabel(stages[idx + 1])}`);
      loadContact();
    }
  }

  async function runReresearch() {
    setReresearching(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/august-research`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({
          contact_id: id,
          name: contact?.full_name,
          company: contact?.company_node,
          job_title: contact?.job_title,
          trigger: 'manual',
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.retry_after ? `Wait ${data.retry_after}s before re-researching` : data.error);
      toast.show(`Research updated · ${data.entries} entries${data.news ? ' · ⚡ News found' : ''}`);
      loadContact();
    } catch (e) {
      toast.show(`Re-research failed: ${e.message}`);
    }
    setReresearching(false);
    setResearchCooldown(true);
    setTimeout(() => setResearchCooldown(false), 30000);
  }

  async function logAngleUsed(angleText, channel) {
    await attempt('Logging angle', () =>
      appendNote(id, {
        type: 'outreach',
        note: `${channel} outreach via angle: "${angleText.slice(0, 120)}${angleText.length > 120 ? '…' : ''}"`,
        author: 'Charles Nnamdi',
      })
    );
    loadContact();
  }

  function openAngleCompose(text, channel) {
    const encoded = encodeURIComponent(text);
    if (channel === 'email' && contact.email) {
      window.location.href = `mailto:${contact.email}?body=${encoded}`;
    } else if (channel === 'text' && contact.phone) {
      window.location.href = `sms:${contact.phone}&body=${encoded}`;
    }
    logAngleUsed(text, channel);
    setAnglePopup(null);
    setComposeOptions(false);
    toast.show(`${channel === 'email' ? 'Email' : 'Text'} opened · angle logged`);
  }

  async function saveResearch() {
    if (!newResearch.content.trim()) return;
    const ok = await attempt('Saving', () =>
      must(
        supabase.from('contact_research').insert({
          contact_id: id,
          research_type: newResearch.type,
          content: newResearch.content.trim(),
          sources: [],
          author: 'sloane',
          is_current: true,
        })
      )
    );
    if (!ok) return;
    setNewResearch({ type: 'person', content: '' });
    setResearchOpen(false);
    toast.show('Research saved ✓');
    loadContact();
  }

  if (loading) return <div className="spinner" />;
  if (!contact) return <div className="empty-state"><div>Contact not found.</div></div>;

  const tInfo = tempInfo(contact);
  const liveTemp = tInfo.temp;
  const tr = { up: ['↗', '#03DAC6'], down: ['↘', '#CF6679'], flat: ['→', '#666'] }[tInfo.trend] || ['→', '#666'];
  const preferred = contact.preferred_comm_channel;
  const thread = parseThread(contact.notes_thread);
  const funnelNext = getFunnelNext(contact, funnelTouches);
  const touchesDone = contact.current_touch || getTouchNumber(thread);
  const ingestionLabel = INGESTION_LABELS[contact.ingestion_source] || contact.ingestion_source || 'Unknown';
  const associates = Array.isArray(contact.associates) ? contact.associates : [];
  const nextScheduled = funnelTouches.find((t) => t.status === 'scheduled');

  const chip = {
    fontSize: '.55rem',
    color: 'var(--text-muted)',
    background: 'var(--bg-primary)',
    border: '1px solid var(--border)',
    padding: '2px 7px',
    borderRadius: 3,
    fontWeight: 700,
  };

  return (
    <div>
      {/* ── IDENTITY & THERMODYNAMICS ────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: '1.05rem', marginBottom: 3 }}>{contact.full_name}</div>
            {contact.company_node && (
              <div style={{ fontSize: '.8rem', color: 'var(--accent-silver)', marginBottom: 2 }}>{contact.company_node}</div>
            )}
            {contact.job_title && (
              <div style={{ fontSize: '.72rem', color: 'var(--text-muted)', marginBottom: 6 }}>{contact.job_title}</div>
            )}
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              <span style={chip}>{tierFullLabel(contact.contact_tier)}</span>
              <span style={chip}>{ingestionLabel}</span>
              <span style={{ ...chip, textTransform: 'capitalize' }}>
                {tInfo.stage === 'frozen'
                  ? `❄️ Frozen (${tInfo.daysOnFrozen}d)`
                  : tInfo.stage === 'archive'
                  ? 'Archive (180d+)'
                  : contact.relationship_status?.replace(/_/g, ' ')}
              </span>
              {contact.encounter_date && (
                <span style={chip}>
                  Met {formatDate(contact.encounter_date)} · {daysSince(contact.encounter_date)}d
                </span>
              )}
              {contact.is_minor && (
                <span style={{ ...chip, color: '#FFB74D', borderColor: 'rgba(255,183,77,.4)' }}>MINOR</span>
              )}
            </div>
          </div>

          <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 12 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, justifyContent: 'flex-end' }}>
              <span
                title={`Added / Encountered ${tInfo.encounterCount} time${tInfo.encounterCount === 1 ? '' : 's'}`}
                style={{ fontSize: '.68rem', color: 'var(--text-muted)', fontWeight: 700 }}
              >
                ↻ ({tInfo.encounterCount})
              </span>
              {tInfo.isSnowflakeRefreshed && (
                <span title="180-Day Decay Refresh Active" style={{ fontSize: '.9rem' }}>
                  ❄️
                </span>
              )}
              <span style={{ color: tr[1], fontWeight: 800, fontSize: '1.1rem' }}>{tr[0]}</span>
              <span style={{ fontWeight: 800, fontSize: '1.35rem', color: tempColor(liveTemp) }}>
                {liveTemp.toFixed(1)}°
              </span>
            </div>
            <div style={{ fontSize: '.55rem', color: tempColor(liveTemp), fontWeight: 700, letterSpacing: '.8px', marginTop: 2 }}>
              {tempLabel(liveTemp)}
            </div>
            <div style={{ fontSize: '.55rem', color: 'var(--text-muted)', marginTop: 4 }}>
              T{touchesDone} complete
            </div>
          </div>
        </div>

        {[
          contact.email            && { icon: '📧', val: contact.email, href: `mailto:${contact.email}` },
          contact.phone            && { icon: '📞', val: contact.phone, href: `tel:${contact.phone}` },
          contact.website          && { icon: '🌐', val: contact.website, href: contact.website.startsWith('http') ? contact.website : `https://${contact.website}` },
          contact.linkedin_url     && { icon: '💼', val: 'LinkedIn', href: contact.linkedin_url.startsWith('http') ? contact.linkedin_url : `https://${contact.linkedin_url}` },
          contact.instagram_handle && { icon: '📸', val: `@${contact.instagram_handle}`, href: `https://instagram.com/${contact.instagram_handle.replace('@', '')}` },
        ]
          .filter(Boolean)
          .map((r, i) => (
            <a
              key={i}
              href={r.href}
              target="_blank"
              rel="noreferrer"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: '.68rem',
                color: 'var(--text-muted)',
                textDecoration: 'none',
                marginBottom: 3,
              }}
            >
              <span>{r.icon}</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.val}</span>
            </a>
          ))}
      </div>

      {/* ── AUGUST DRAFT DOSSIER CONFIRMATION BANNER ──────────── */}
      {contact.funnel_status === 'pending_verification' && (
        <div style={{ padding: '12px 14px', marginBottom: 10, background: 'rgba(255,183,77,.08)', border: '1px solid rgba(255,183,77,.35)', borderRadius: 8 }}>
          <div style={{ fontSize: '.6rem', fontWeight: 700, color: '#FFB74D', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: 4 }}>
            ⏳ August Draft Dossier
          </div>
          <div style={{ fontSize: '.75rem', color: 'var(--text-muted)', marginBottom: 10, lineHeight: 1.5 }}>
            Review August&apos;s research below, customize CRM fields if desired, then tap Codify &amp; Enroll to activate the Day 1 / 4 / 10 / 21 acquisition cadence.
          </div>
          <button
            className="btn btn-outline-green btn-sm"
            style={{ width: '100%' }}
            onClick={async () => {
              await supabase
                .from('platform_contacts')
                .update({
                  funnel_status: 'active',
                  updated_at: new Date().toISOString(),
                })
                .eq('id', id);
              await supabase
                .from('commitments')
                .update({ status: 'completed', updated_at: new Date().toISOString() })
                .eq('contact_id', id)
                .eq('commitment_type', 'housekeeping')
                .eq('status', 'active');
              toast.show('Dossier codified & enrolled in Day 1/4/10/21 cadence ✓');
              loadContact();
            }}
          >
            Codify &amp; Enroll in Funnel ✓
          </button>
        </div>
      )}

      {/* ── 30-DAY FROZEN REPORT DEEP DIVE GATE ───────────────── */}
      {tInfo.deepDiveEligible && (
        <div style={{ padding: '12px 14px', marginBottom: 10, background: 'rgba(79,195,247,.08)', border: '1px solid rgba(79,195,247,.35)', borderRadius: 8 }}>
          <div style={{ fontSize: '.6rem', fontWeight: 700, color: '#4FC3F7', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: 4 }}>
            ❄️ Frozen Report ({tInfo.daysOnFrozen} Days) · Deep Dive Available
          </div>
          <div style={{ fontSize: '.73rem', color: 'var(--text-muted)', marginBottom: 10, lineHeight: 1.5 }}>
            This contact has been on the Frozen Report for 30+ days. Run a targeted August Deep Dive now or defer.
          </div>
          <div className="btn-row">
            <button className="btn btn-outline-green btn-sm" onClick={() => handleDeepDive('utilize')}>
              Utilize Deep Dive
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => handleDeepDive('defer')}>
              Defer
            </button>
          </div>
        </div>
      )}

      {/* ── ARCHIVE REPORT (180D+) RETENTION STEWARDSHIP ───────── */}
      {tInfo.stage === 'archive' && (
        <div style={{ padding: '12px 14px', marginBottom: 10, background: 'rgba(255,183,77,.08)', border: '1px solid rgba(255,183,77,.35)', borderRadius: 8 }}>
          <div style={{ fontSize: '.6rem', fontWeight: 700, color: '#FFB74D', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: 4 }}>
            Archive Report (Past 180 Days)
          </div>
          <div style={{ fontSize: '.73rem', color: 'var(--text-muted)', marginBottom: 10, lineHeight: 1.5 }}>
            Refresh the decay timer for another 180 days (marked with ❄️ next to temperature) and trigger 1 fresh August research query.
          </div>
          <button className="btn btn-silver btn-sm" style={{ width: '100%' }} onClick={handleRefresh180Days}>
            ❄️ Refresh Decay Timer (+180 Days)
          </button>
        </div>
      )}

      {/* ── FUNNEL NEXT STEP (DAY 1 / 4 / 10 / 21) ────────────── */}
      {funnelNext && (
        <div style={{ marginBottom: 10 }}>
          <div
            onClick={() => setFunnelOpen((o) => !o)}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '10px 14px',
              background: funnelNext.urgent ? 'rgba(239,83,80,.1)' : 'rgba(3,218,198,.07)',
              border: `1px solid ${funnelNext.urgent ? 'rgba(239,83,80,.4)' : 'rgba(3,218,198,.3)'}`,
              borderRadius: funnelOpen ? '8px 8px 0 0' : 8,
              cursor: 'pointer',
            }}
          >
            <div>
              <div style={{ fontSize: '.6rem', fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: 2 }}>
                Next Step (1 / 4 / 10 / 21)
              </div>
              <div style={{ fontSize: '.82rem', fontWeight: 700, color: funnelNext.color }}>{funnelNext.label}</div>
            </div>
            <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>{funnelOpen ? '▾' : '▸'}</span>
          </div>
          {funnelOpen && (
            <div
              style={{
                padding: '10px 14px',
                background: funnelNext.urgent ? 'rgba(239,83,80,.05)' : 'rgba(3,218,198,.04)',
                border: `1px solid ${funnelNext.urgent ? 'rgba(239,83,80,.4)' : 'rgba(3,218,198,.3)'}`,
                borderTop: 'none',
                borderRadius: '0 0 8px 8px',
              }}
            >
              {contact.next_action && (
                <div style={{ fontSize: '.7rem', color: 'var(--text-muted)', marginBottom: 6, lineHeight: 1.4 }}>
                  {contact.next_action}
                </div>
              )}
              {nextScheduled && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    disabled={advancingTouch}
                    onClick={() => advanceFunnelTouch(nextScheduled.touch_number, 'sent')}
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
                    T{nextScheduled.touch_number} Sent ✓
                  </button>
                  <button
                    disabled={advancingTouch}
                    onClick={() => advanceFunnelTouch(nextScheduled.touch_number, 'replied')}
                    style={{
                      background: 'rgba(3,218,198,.1)',
                      border: '1px solid rgba(3,218,198,.35)',
                      color: '#03DAC6',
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
                    T{nextScheduled.touch_number} Replied ✓
                  </button>
                  <button
                    disabled={advancingTouch}
                    onClick={() => advanceFunnelTouch(nextScheduled.touch_number, 'no_response')}
                    style={{
                      background: 'rgba(255,255,255,.03)',
                      border: '1px solid var(--border)',
                      color: 'var(--text-muted)',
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
                    No Response
                  </button>
                </div>
              )}
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 10 }}>
                {TOUCH_SCHEDULE.map((cfg) => {
                  const t = funnelTouches.find((x) => x.touch_number === cfg.n);
                  const st = t?.status || 'scheduled';
                  const bgColor =
                    st === 'replied'
                      ? 'rgba(3,218,198,.15)'
                      : st === 'sent'
                      ? 'rgba(102,187,106,.12)'
                      : st === 'no_response'
                      ? 'rgba(207,102,121,.1)'
                      : 'rgba(255,255,255,.04)';
                  const borderColor =
                    st === 'replied'
                      ? 'rgba(3,218,198,.4)'
                      : st === 'sent'
                      ? 'rgba(102,187,106,.35)'
                      : st === 'no_response'
                      ? 'rgba(207,102,121,.35)'
                      : 'var(--border)';
                  const textColor =
                    st === 'replied'
                      ? '#03DAC6'
                      : st === 'sent'
                      ? '#66BB6A'
                      : st === 'no_response'
                      ? '#CF6679'
                      : 'var(--text-muted)';
                  return (
                    <div
                      key={cfg.n}
                      style={{
                        background: bgColor,
                        border: `1px solid ${borderColor}`,
                        borderRadius: 5,
                        padding: '4px 8px',
                        minWidth: 52,
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: '.65rem', fontWeight: 800, color: textColor }}>
                        T{cfg.n} · D{cfg.days}
                      </div>
                      <div style={{ fontSize: '.48rem', color: 'var(--text-muted)', marginTop: 1 }}>
                        {cfg.label.split(' ')[0]}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── COMM BUTTONS + AURASTAGE "+ ESTIMATE" DEEP-LINK ───── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        {contact.is_minor && contact.minor_direct_block && (
          <div style={{ padding: '6px 10px', marginBottom: 8, background: 'rgba(255,183,77,.1)', border: '1px solid rgba(255,183,77,.3)', borderRadius: 6, fontSize: '.65rem', color: '#FFB74D', fontWeight: 700 }}>
            ⚠️ Minor — route all contact through guardian
          </div>
        )}
        <div className="comm-row">
          {COMM_OPTIONS.filter((o) => !!o.href(contact)).map((opt) => (
            <button
              key={opt.key}
              className={`comm-btn${preferred === opt.key ? ' preferred' : ''}`}
              onClick={() => initiateComm(opt)}
            >
              <span className="comm-icon">{opt.icon}</span>
              {opt.label}
            </button>
          ))}
        </div>
        <div className="btn-row" style={{ marginTop: 6 }}>
          <button className="btn btn-outline btn-sm" onClick={() => setSloaneRelay(true)}>
            📋 Log for Sloane
          </button>
          <button className="btn btn-outline-green btn-sm" onClick={openAuraStageEstimate}>
            + Estimate (AuraStage)
          </button>
        </div>
      </div>

      {/* ── ASSOCIATES ───────────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', marginBottom: associatesOpen ? 8 : 0 }}
          onClick={() => setAssociatesOpen((o) => !o)}
        >
          <div className="panel-title" style={{ marginBottom: 0 }}>
            Associates {associates.length > 0 && `(${associates.length})`}
          </div>
          <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
            {associatesOpen ? '▾' : '▸'}
          </span>
        </div>
        {associatesOpen && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              {associates.map((a) => (
                <span
                  key={a}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    background: 'var(--bg-primary)',
                    border: '1px solid var(--border)',
                    borderRadius: 4,
                    padding: '3px 8px',
                    fontSize: '.68rem',
                    color: 'var(--accent-silver)',
                  }}
                >
                  {a}
                  <button
                    onClick={() => removeAssociate(a)}
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '.7rem', padding: 0, lineHeight: 1 }}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="hud-in"
                style={{ flex: 1 }}
                value={newAssociate}
                onChange={(e) => setNewAssociate(e.target.value)}
                placeholder="Name or @handle"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addAssociate();
                  }
                }}
              />
              <button className="btn btn-outline btn-sm" onClick={addAssociate}>
                Add
              </button>
            </div>
          </>
        )}
      </div>

      {/* ── CRM FIELDS ───────────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', marginBottom: crmOpen ? 8 : 0 }}
          onClick={() => setCrmOpen((o) => !o)}
        >
          <div className="panel-title" style={{ marginBottom: 0 }}>CRM Fields</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {crmOpen && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditMode(!editMode);
                }}
              >
                {editMode ? 'Cancel' : 'Edit'}
              </button>
            )}
            <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
              {crmOpen ? '▾' : '▸'}
            </span>
          </div>
        </div>
        {crmOpen &&
          (editMode ? (
            <>
              <div className="input-group">
                <label>Next Action</label>
                <textarea
                  className="hud-in"
                  value={editFields.next_action}
                  onChange={(e) => setEditFields((p) => ({ ...p, next_action: e.target.value }))}
                />
              </div>
              <div className="input-group">
                <label>Networking Notes</label>
                <textarea
                  className="hud-in"
                  value={editFields.connection_rationale}
                  onChange={(e) => setEditFields((p) => ({ ...p, connection_rationale: e.target.value }))}
                />
              </div>
              <div className="grid-2">
                <div className="input-group">
                  <label>Follow-Up Date</label>
                  <input
                    type="date"
                    className="hud-in"
                    value={editFields.follow_up_at}
                    onChange={(e) => setEditFields((p) => ({ ...p, follow_up_at: e.target.value }))}
                  />
                </div>
                <div className="input-group">
                  <label>Tier</label>
                  <select
                    className="hud-in"
                    value={editFields.contact_tier}
                    onChange={(e) => setEditFields((p) => ({ ...p, contact_tier: e.target.value }))}
                  >
                    <option value={1}>T1 — Primary</option>
                    <option value={2}>T2 — High Value</option>
                    <option value={3}>T3 — Maintenance</option>
                    <option value={4}>T4 — Unqualified</option>
                  </select>
                </div>
              </div>
              <div className="input-group">
                <label>Relationship Status</label>
                <select
                  className="hud-in"
                  value={editFields.relationship_status}
                  onChange={(e) => setEditFields((p) => ({ ...p, relationship_status: e.target.value }))}
                >
                  {['active', 'nurture', 'paused', 'disqualified', 'do_not_contact', 'archived'].map((s) => (
                    <option key={s} value={s}>
                      {s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <button className="btn btn-silver" onClick={saveEdits}>
                Save Changes
              </button>
            </>
          ) : (
            <>
              {contact.next_action && (
                <div style={{ marginBottom: 8 }}>
                  <div style={{ fontSize: '.58rem', color: 'var(--text-muted)', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: 3 }}>
                    Next Action
                  </div>
                  <div style={{ fontSize: '.78rem', color: 'var(--accent-silver)', lineHeight: 1.5 }}>
                    {contact.next_action}
                  </div>
                </div>
              )}
              {contact.connection_rationale && (
                <div>
                  <div style={{ fontSize: '.58rem', color: 'var(--text-muted)', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: 3 }}>
                    Context
                  </div>
                  <div style={{ fontSize: '.75rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    {contact.connection_rationale}
                  </div>
                </div>
              )}
              {!contact.next_action && !contact.connection_rationale && (
                <div style={{ fontSize: '.72rem', color: 'var(--text-muted)' }}>Tap Edit to add notes.</div>
              )}
            </>
          ))}
      </div>

      {/* ── PIPELINE ─────────────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', marginBottom: pipelineOpen ? 8 : 0 }}
          onClick={() => setPipelineOpen((o) => !o)}
        >
          <div className="panel-title" style={{ marginBottom: 0 }}>
            Pipeline {pipelines.length > 0 && `(${pipelines.length})`}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {pipelineOpen && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setAddPipeSheet(true);
                }}
              >
                + Add
              </button>
            )}
            <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
              {pipelineOpen ? '▾' : '▸'}
            </span>
          </div>
        </div>
        {pipelineOpen &&
          (pipelines.length === 0 ? (
            <div style={{ fontSize: '.7rem', color: 'var(--text-muted)' }}>No pipeline entries.</div>
          ) : (
            pipelines.map((pipe) => {
              const stages = PIPELINE_STAGES[pipe.entity]?.[pipe.pitch_type] || [];
              const idx = stages.indexOf(pipe.stage);
              return (
                <div
                  key={pipe.id}
                  style={{
                    marginBottom: 10,
                    padding: 10,
                    background: 'var(--bg-primary)',
                    borderRadius: 6,
                    border: '1px solid var(--border-light)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <div>
                      <div style={{ fontSize: '.65rem', fontWeight: 700, color: 'var(--accent-silver)' }}>
                        {pipe.entity} — {pipe.pitch_type.replace(/_/g, ' ').toUpperCase()}
                      </div>
                      <div style={{ fontSize: '.78rem', color: 'var(--accent-green)', marginTop: 1 }}>
                        {stageLabel(pipe.stage)}
                      </div>
                    </div>
                    <div style={{ fontSize: '.6rem', color: 'var(--text-muted)', textAlign: 'right' }}>
                      {pipe.assigned_to}
                    </div>
                  </div>
                  <div style={{ background: 'var(--border)', borderRadius: 2, height: 3, marginBottom: 5 }}>
                    <div
                      style={{
                        width: `${stages.length > 1 ? (idx / (stages.length - 1)) * 100 : 0}%`,
                        background: 'var(--accent-green)',
                        height: '100%',
                        borderRadius: 2,
                      }}
                    />
                  </div>
                  {idx < stages.length - 1 && (
                    <button
                      className="btn btn-ghost btn-sm"
                      style={{ color: 'var(--accent-green)', fontSize: '.6rem' }}
                      onClick={() => advanceStage(pipe)}
                    >
                      Advance → {stageLabel(stages[idx + 1])}
                    </button>
                  )}
                </div>
              );
            })
          ))}
      </div>

      {/* ── RESEARCH & INTEL ─────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', marginBottom: researchPanelOpen ? 8 : 0 }}
          onClick={() => setResearchPanelOpen((o) => !o)}
        >
          <div className="panel-title" style={{ marginBottom: 0 }}>
            Research &amp; Intel {research.length > 0 && `(${research.length})`}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {researchPanelOpen && research.length > 1 && (
              <button
                className="btn btn-ghost btn-sm"
                style={{ color: 'var(--text-muted)', fontSize: '.55rem' }}
                onClick={(e) => {
                  e.stopPropagation();
                  setAllResearchOpen((o) => !o);
                }}
              >
                {allResearchOpen ? 'Collapse All ▲' : 'Expand All ▼'}
              </button>
            )}
            {researchPanelOpen && (
              <>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    runReresearch();
                  }}
                  disabled={reresearching || researchCooldown}
                  className="btn btn-ghost btn-sm"
                  style={{ color: '#FFB74D' }}
                >
                  {reresearching ? '…' : researchCooldown ? '⏳' : '🔄'}
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--accent-green)' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setResearchOpen(!researchOpen);
                  }}
                >
                  {researchOpen ? 'Cancel' : '+ Add'}
                </button>
              </>
            )}
            <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
              {researchPanelOpen ? '▾' : '▸'}
            </span>
          </div>
        </div>
        {researchPanelOpen && (
          <>
            {researchOpen && (
              <div style={{ marginBottom: 10, padding: 10, background: 'var(--bg-primary)', borderRadius: 6 }}>
                <div className="input-group">
                  <label>Type</label>
                  <select
                    className="hud-in"
                    value={newResearch.type}
                    onChange={(e) => setNewResearch((p) => ({ ...p, type: e.target.value }))}
                  >
                    {['company', 'person', 'industry', 'outreach_angle', 'pitch_content', 'mutual_connections', 'news_trigger', 'enrichment'].map((t) => (
                      <option key={t} value={t}>
                        {t.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="input-group">
                  <label>Notes</label>
                  <textarea
                    className="hud-in"
                    style={{ minHeight: 80 }}
                    value={newResearch.content}
                    onChange={(e) => setNewResearch((p) => ({ ...p, content: e.target.value }))}
                  />
                </div>
                <button className="btn btn-outline-green btn-sm" style={{ width: '100%' }} onClick={saveResearch}>
                  Save Research Entry
                </button>
              </div>
            )}
            {research.length === 0 ? (
              <div style={{ fontSize: '.7rem', color: 'var(--text-muted)', padding: '4px 0' }}>
                No research yet. August will add entries here.
              </div>
            ) : (
              research.map((r, i) => (
                <AugustResearchCard
                  key={r.id}
                  entry={r}
                  isMostRecent={i === 0}
                  globalExpand={allResearchOpen}
                  onAngleTap={(text) => {
                    setAnglePopup({ text });
                    setComposeOptions(false);
                  }}
                  onDelete={async (rowId) => {
                    const { error } = await supabase.from('contact_research').delete().eq('id', rowId);
                    if (error) {
                      toast.show(error.message);
                      return;
                    }
                    loadContact();
                  }}
                />
              ))
            )}
          </>
        )}
      </div>

      {/* ── RELEASES ─────────────────────────────────────────── */}
      {releases.length > 0 && (
        <div className="panel" style={{ marginBottom: 10 }}>
          <div
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', marginBottom: releasesOpen ? 8 : 0 }}
            onClick={() => setReleasesOpen((o) => !o)}
          >
            <div className="panel-title" style={{ marginBottom: 0 }}>
              Model Releases ({releases.length})
            </div>
            <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
              {releasesOpen ? '▾' : '▸'}
            </span>
          </div>
          {releasesOpen &&
            releases.map((r) => (
              <div
                key={r.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '6px 0',
                  borderBottom: '1px solid var(--border-light)',
                }}
              >
                <div>
                  <div style={{ fontSize: '.75rem', fontWeight: 700 }}>
                    {r.first_name} {r.last_name}
                  </div>
                  <div style={{ fontSize: '.62rem', color: 'var(--text-muted)' }}>
                    {r.classification} ·{' '}
                    {r.is_minor
                      ? r.ai_rights_deferred
                        ? 'AI deferred'
                        : ''
                      : r.ai_addendum_signed
                      ? 'AI addendum signed'
                      : 'No addendum'}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '.6rem', color: r.status === 'COMPLETED' ? '#03DAC6' : '#FFB74D', fontWeight: 700 }}>
                    {r.status}
                  </div>
                  <div style={{ fontSize: '.55rem', color: 'var(--text-muted)' }}>{r.signing_date}</div>
                </div>
              </div>
            ))}
        </div>
      )}

      {/* ── ACTIVITY THREAD ──────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', marginBottom: activityOpen ? 8 : 0 }}
          onClick={() => setActivityOpen((o) => !o)}
        >
          <div className="panel-title" style={{ marginBottom: 0 }}>
            Activity · {notes.length} events
          </div>
          <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
            {activityOpen ? '▾' : '▸'}
          </span>
        </div>
        {activityOpen &&
          (notes.length === 0 ? (
            <div style={{ fontSize: '.72rem', color: 'var(--text-muted)' }}>No activity yet.</div>
          ) : (
            notes.map((n, i) => {
              const meta = EVENT_META[n.type] || { emoji: '📝', label: n.type };
              return (
                <div key={i} className="note-event">
                  <span className="note-emoji">{meta.emoji}</span>
                  <div className="note-body">
                    <div className="note-type">{meta.label}</div>
                    {n.note && <div className="note-text">{n.note}</div>}
                    {n.pending_sloane_review && (
                      <div style={{ fontSize: '.58rem', color: 'var(--accent-amber)', marginTop: 2 }}>
                        ⏳ Pending Sloane
                      </div>
                    )}
                    <div className="note-time">
                      {n.author && <span style={{ color: 'var(--text-muted)' }}>{n.author} · </span>}
                      {relativeDate(n.timestamp)}
                    </div>
                  </div>
                </div>
              );
            })
          ))}
      </div>

      {/* ── MODALS & OVERLAYS ────────────────────────────────── */}
      <div className={`overlay${anglePopup ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div style={{ fontSize: '.6rem', fontWeight: 700, color: 'var(--accent-silver)', textTransform: 'uppercase', letterSpacing: '1.5px', marginBottom: 10 }}>
            Outreach Angle
          </div>
          <div style={{ fontSize: '.75rem', color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: 16, padding: '10px 12px', background: 'var(--bg-primary)', borderRadius: 6, border: '1px solid var(--border)' }}>
            {anglePopup?.text}
          </div>
          {!composeOptions ? (
            <>
              <button
                className="btn btn-outline btn-sm"
                style={{ width: '100%', marginBottom: 8 }}
                onClick={() => {
                  navigator.clipboard.writeText(anglePopup?.text || '');
                  toast.show('Angle copied ✓');
                  setAnglePopup(null);
                }}
              >
                Copy
              </button>
              <button
                className="btn btn-outline-green btn-sm"
                style={{ width: '100%', marginBottom: 8 }}
                onClick={() => setComposeOptions(true)}
              >
                Compose
              </button>
            </>
          ) : (
            <>
              {contact.email && (
                <button
                  className="btn btn-outline-green btn-sm"
                  style={{ width: '100%', marginBottom: 8 }}
                  onClick={() => openAngleCompose(anglePopup?.text || '', 'email')}
                >
                  Open Email
                </button>
              )}
              {contact.phone && (
                <button
                  className="btn btn-outline btn-sm"
                  style={{ width: '100%', marginBottom: 8 }}
                  onClick={() => openAngleCompose(anglePopup?.text || '', 'text')}
                >
                  Open Text
                </button>
              )}
              <button
                className="btn btn-ghost btn-sm"
                style={{ width: '100%', marginBottom: 8 }}
                onClick={() => setComposeOptions(false)}
              >
                Back
              </button>
            </>
          )}
          <button
            className="btn btn-ghost"
            style={{ width: '100%' }}
            onClick={() => {
              setAnglePopup(null);
              setComposeOptions(false);
            }}
          >
            Cancel
          </button>
        </div>
      </div>

      <div className={`toast${toast.visible ? ' show' : ''}`}>{toast.msg}</div>

      <div className={`overlay${returnPrompt ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div style={{ textAlign: 'center', marginBottom: 16 }}>
            <div style={{ fontSize: '.78rem', fontWeight: 700, color: 'var(--accent-silver)', textTransform: 'uppercase', letterSpacing: '1.5px', marginBottom: 6 }}>
              Did you connect with
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 800 }}>{contact.full_name}?</div>
          </div>
          <button
            className="btn btn-outline-green"
            style={{ marginBottom: 8 }}
            onClick={() => {
              setReturnPrompt(false);
              setOutcomeSheet(true);
            }}
          >
            Yes — Log Outcome
          </button>
          <button className="btn btn-outline" style={{ width: '100%', marginBottom: 8 }} onClick={logNoAnswer}>
            No Answer
          </button>
          <button
            className="btn btn-ghost"
            style={{ width: '100%' }}
            onClick={() => {
              setReturnPrompt(false);
              setPendingComm(null);
            }}
          >
            Dismiss
          </button>
        </div>
      </div>

      <div className={`overlay${outcomeSheet ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div style={{ fontSize: '.7rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', textAlign: 'center', marginBottom: 14 }}>
            Log Outcome
          </div>
          {OUTCOMES.map((o) => (
            <button
              key={o.key}
              onClick={() => logOutcome(o.key)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 14px',
                marginBottom: 8,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                cursor: 'pointer',
                fontFamily: 'var(--font)',
                color: 'var(--text-main)',
                fontSize: '.78rem',
                fontWeight: 600,
              }}
            >
              <span>
                {o.icon} {o.label}
              </span>
              <span style={{ fontSize: '.62rem', color: 'var(--accent-green)', fontWeight: 700 }}>
                {o.temp}
              </span>
            </button>
          ))}
          <button className="btn btn-ghost" style={{ width: '100%' }} onClick={() => setOutcomeSheet(false)}>
            Cancel
          </button>
        </div>
      </div>

      <div className={`overlay${sloaneRelay ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div style={{ fontSize: '.7rem', fontWeight: 700, color: 'var(--accent-green)', textTransform: 'uppercase', marginBottom: 12 }}>
            Log for Sloane
          </div>
          <textarea
            className="hud-in"
            style={{ marginBottom: 12, minHeight: 90 }}
            placeholder="e.g. Just spoke with Sarah about Spring campaign pricing…"
            value={relayText}
            onChange={(e) => setRelayText(e.target.value)}
            autoFocus
          />
          <button
            className="btn btn-outline-green"
            style={{ marginBottom: 8 }}
            onClick={submitRelay}
            disabled={!relayText.trim()}
          >
            Send to Sloane
          </button>
          <button className="btn btn-ghost" style={{ width: '100%' }} onClick={() => setSloaneRelay(false)}>
            Cancel
          </button>
        </div>
      </div>

      <div className={`overlay${addPipeSheet ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div style={{ fontSize: '.7rem', fontWeight: 700, color: 'var(--accent-silver)', textTransform: 'uppercase', marginBottom: 14 }}>
            Add Pipeline Track
          </div>
          <div className="input-group">
            <label>Entity</label>
            <select
              className="hud-in"
              value={newPipe.entity}
              onChange={(e) => setNewPipe((p) => ({ ...p, entity: e.target.value, pitch_type: 'brand_campaign' }))}
            >
              <option value="NMC">NMC — Creative Services</option>
              <option value="NFINITY">Nfinity — Studios</option>
            </select>
          </div>
          <div className="input-group">
            <label>Pitch Type</label>
            <select
              className="hud-in"
              value={newPipe.pitch_type}
              onChange={(e) => setNewPipe((p) => ({ ...p, pitch_type: e.target.value }))}
            >
              {Object.keys(PIPELINE_STAGES[newPipe.entity] || {}).map((pt) => (
                <option key={pt} value={pt}>
                  {pt.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                </option>
              ))}
            </select>
          </div>
          <button className="btn btn-outline-green" style={{ marginBottom: 8 }} onClick={addPipeline}>
            Add Pipeline Track
          </button>
          <button className="btn btn-ghost" style={{ width: '100%' }} onClick={() => setAddPipeSheet(false)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}