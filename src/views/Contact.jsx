/**
 * @purpose Contact Dossier view with inline full-identity Edit Entry, preventative DELETE confirmation modal, icnnamdi@gmail.com SuperUser AuraStage Estimate hand-off, Day 1/4/10/21 cadence controls, sanitized August research cards, and activity timeline.
 * @invariants Suppresses refresh badge when encounterCount <= 1, opens external links in new tabs, requires typed DELETE before permanent deletion, and mints single-use 5-minute staff_handoff_tokens for AuraStage.
 * @touches platform_contacts, contact_research, funnel_touches, model_releases, pipeline, staff_handoff_tokens
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  INGESTION_LABELS,
  appendNote,
  getRefreshCycles,
  getTouchNumber,
  localDateISO,
  must,
  parseThread,
  relativeDate,
  stageLabel,
  tempColor,
  tempInfo,
  tempLabel,
  tierLabel,
} from '../lib/helpers';
import { SUPABASE_URL, supabase } from '../lib/supabase';

const PIPELINE_STAGES = {
  NMC: {
    brand_campaign: [
      'portfolio_introduction',
      'capability_presentation',
      'brief_response',
      'awarded',
    ],
    editorial_feature: [
      'relationship',
      'story_concept_alignment',
      'editorial_pitch',
      'submitted',
      'published',
    ],
    endowment_retainer: [
      'trust_established',
      'informal_exploration',
      'formal_proposal',
      'retained',
    ],
  },
  NFINITY: {
    studio_booking: [
      'awareness',
      'facility_introduction',
      'trial_booking',
      'trial_complete',
      'recurring_client',
    ],
    dry_hire_retainer: [
      'awareness',
      'facility_introduction',
      'retainer_proposal',
      'contracted',
    ],
  },
};

const TOUCH_SCHEDULE = [
  { n: 1, days: 1, label: 'Initial Touch' },
  { n: 2, days: 4, label: 'Follow-Up' },
  { n: 3, days: 10, label: 'Value Add' },
  { n: 4, days: 21, label: 'Final Check' },
];

const COMM_OPTIONS = [
  {
    key: 'email',
    icon: '📧',
    label: 'Email',
    href: (c) => (c.email ? `mailto:${c.email}` : null),
  },
  {
    key: 'text',
    icon: '💬',
    label: 'Text',
    href: (c) => (c.phone ? `sms:${c.phone}` : null),
  },
  {
    key: 'call',
    icon: '📞',
    label: 'Call',
    href: (c) => (c.phone ? `tel:${c.phone}` : null),
  },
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
    external: true,
  },
  {
    key: 'instagram',
    icon: '📸',
    label: 'IG',
    href: (c) =>
      c.instagram_handle
        ? `https://instagram.com/${c.instagram_handle.replace(/^@/, '')}`
        : null,
    external: true,
  },
];

const OUTCOMES = [
  {
    key: 'connected_positive',
    icon: '🔥',
    label: 'Connected — Positive / Warm',
    temp: '+15°',
    noteType: 'meeting',
  },
  {
    key: 'replied_interested',
    icon: '⚡',
    label: 'Replied / Engaged',
    temp: '+10°',
    noteType: 'response',
  },
  {
    key: 'text_exchange',
    icon: '💬',
    label: 'Text / DM Exchange',
    temp: '+8°',
    noteType: 'text_exchange',
  },
  {
    key: 'left_voicemail',
    icon: '📟',
    label: 'Left Voicemail / Follow-Up',
    temp: '+5°',
    noteType: 'voicemail_left',
  },
];

const EVENT_META = {
  outreach: { emoji: '📤', label: 'Outreach' },
  initiated_outreach: { emoji: '📤', label: 'Initiated Outreach' },
  phone_call: { emoji: '📞', label: 'Phone Call' },
  video_call: { emoji: '🎥', label: 'Video Call' },
  email_received: { emoji: '📥', label: 'Email Received' },
  text_exchange: { emoji: '💬', label: 'Text Exchange' },
  meeting: { emoji: '🤝', label: 'Meeting' },
  voicemail_left: { emoji: '📟', label: 'Voicemail Left' },
  no_answer: { emoji: '📵', label: 'No Answer' },
  response: { emoji: '⚡', label: 'Response' },
  editorial_pitch: { emoji: '📰', label: 'Editorial Pitch' },
  daily_task_done: { emoji: '✅', label: 'Command Action Done' },
  pending_log: { emoji: '⏳', label: 'Logged for Sloane' },
  deep_dive_utilized: { emoji: '🔬', label: 'Deep Dive Requested' },
  deep_dive_deferred: { emoji: '⏸️', label: 'Deep Dive Deferred' },
  decay_refreshed_180d: { emoji: '❄️', label: '180-Day Decay Refreshed' },
  research_tag: { emoji: '🏷️', label: 'Research Tag' },
  vetted_promoted: { emoji: '🎯', label: 'Vetted & Promoted' },
  initial_intake: { emoji: '✨', label: 'Initial Intake' },
  merged_intake: { emoji: '🔀', label: 'Merged Intake' },
};

function sanitizeResearchText(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/with the caveat that this identification is unconfirmed[.,;:]*/gi, '')
    .replace(/another account says[.,;:]*/gi, '')
    .replace(/research incomplete\s*[—-]\s*model stopped early\.?/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function getFunnelNext(contact, funnelTouches) {
  if (!contact || contact.relationship_status !== 'active') return null;
  const nextScheduled = (funnelTouches || []).find((t) => t.status === 'scheduled');
  if (nextScheduled) {
    const dueIso = nextScheduled.scheduled_for || contact.follow_up_at;
    const isOverdue = Boolean(dueIso && dueIso.slice(0, 10) <= localDateISO());
    return {
      urgent: isOverdue,
      color: isOverdue ? '#EF5350' : '#03DAC6',
      label: `Touch ${nextScheduled.touch_number} (Day ${
        TOUCH_SCHEDULE[nextScheduled.touch_number - 1]?.days || nextScheduled.touch_number
      })${dueIso ? ` · ${dueIso.slice(0, 10)}` : ''}`,
    };
  }
  if (contact.follow_up_at) {
    const isOverdue = contact.follow_up_at.slice(0, 10) <= localDateISO();
    return {
      urgent: isOverdue,
      color: isOverdue ? '#EF5350' : '#03DAC6',
      label: `Follow-Up · ${contact.follow_up_at.slice(0, 10)}`,
    };
  }
  return null;
}

function AugustResearchCard({ entry, isMostRecent, globalExpand, onAngleTap, onDelete }) {
  const [expanded, setExpanded] = useState(isMostRecent);

  useEffect(() => {
    setExpanded(Boolean(globalExpand));
  }, [globalExpand]);

  const cleanedContent = sanitizeResearchText(entry.content);
  if (!cleanedContent) return null;

  const isAngle = entry.research_type === 'outreach_angle' || entry.research_type === 'pitch_content';

  return (
    <div
      style={{
        marginBottom: 8,
        padding: '10px 12px',
        background: 'var(--bg-primary)',
        border: '1px solid var(--border-light)',
        borderRadius: 6,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          cursor: 'pointer',
        }}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: '.58rem',
              fontWeight: 700,
              letterSpacing: '1px',
              textTransform: 'uppercase',
              color: isAngle ? '#03DAC6' : 'var(--accent-silver)',
            }}
          >
            {(entry.research_type || 'intel').replace(/_/g, ' ')}
          </span>
          <span style={{ fontSize: '.55rem', color: 'var(--text-muted)' }}>
            · {relativeDate(entry.created_at)}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {typeof onDelete === 'function' && (
            <button
              type="button"
              title="Remove research entry"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(entry.id);
              }}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                fontSize: '.65rem',
                padding: 0,
              }}
            >
              ✕
            </button>
          )}
          <span style={{ fontSize: '.6rem', color: 'var(--text-muted)' }}>
            {expanded ? '▾' : '▸'}
          </span>
        </div>
      </div>

      {expanded && (
        <div style={{ marginTop: 8 }}>
          <div
            style={{
              fontSize: '.74rem',
              color: 'var(--text-main)',
              lineHeight: 1.55,
              whiteSpace: 'pre-wrap',
            }}
          >
            {cleanedContent}
          </div>
          {isAngle && typeof onAngleTap === 'function' && (
            <button
              type="button"
              className="btn btn-outline-green btn-sm"
              style={{ marginTop: 8, fontSize: '.6rem' }}
              onClick={() => onAngleTap(cleanedContent)}
            >
              Use Angle →
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function Contact() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [contact, setContact] = useState(null);
  const [notes, setNotes] = useState([]);
  const [pipelines, setPipelines] = useState([]);
  const [releases, setReleases] = useState([]);
  const [research, setResearch] = useState([]);
  const [funnelTouches, setFunnelTouches] = useState([]);
  const [loading, setLoading] = useState(true);

  const [editMode, setEditMode] = useState(false);
  const [editFields, setEditFields] = useState({
    full_name: '',
    company_node: '',
    job_title: '',
    email: '',
    phone: '',
    linkedin_url: '',
    instagram_handle: '',
    ecosystem_target: 'NMC',
    next_action: '',
    follow_up_at: '',
    relationship_status: 'active',
    contact_tier: '2',
    connection_rationale: '',
  });

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingEntry, setDeletingEntry] = useState(false);
  const [launchingEstimate, setLaunchingEstimate] = useState(false);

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

  const [toastState, setToastState] = useState({ visible: false, msg: '' });

  const showToast = useCallback((msg) => {
    setToastState({ visible: true, msg });
    setTimeout(() => {
      setToastState((prev) => (prev.msg === msg ? { visible: false, msg: '' } : prev));
    }, 2800);
  }, []);

  const attempt = useCallback(
    async (_label, fn) => {
      try {
        await fn();
        return true;
      } catch (err) {
        showToast(err?.message || 'Action failed');
        return false;
      }
    },
    [showToast]
  );

  const loadContact = useCallback(async () => {
    const [{ data: c }, { data: res }, { data: touches }] = await Promise.all([
      supabase.from('platform_contacts').select('*').eq('id', id).single(),
      supabase
        .from('contact_research')
        .select('*')
        .eq('contact_id', id)
        .order('created_at', { ascending: false }),
      supabase
        .from('funnel_touches')
        .select('*')
        .eq('contact_id', id)
        .order('touch_number', { ascending: true }),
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
        .select(
          'id,first_name,last_name,classification,signing_date,status,ai_addendum_signed,ai_rights_deferred,is_minor,created_at'
        )
        .eq('email', c.email)
        .order('created_at', { ascending: false });
      setReleases(relRows || []);
    } else {
      setReleases([]);
    }

    const thread = parseThread(c.notes_thread);
    setNotes(thread.slice().reverse());
    setEditFields({
      full_name: c.full_name || '',
      company_node: c.company_node || '',
      job_title: c.job_title || '',
      email: c.email || '',
      phone: c.phone || '',
      linkedin_url: c.linkedin_url || '',
      instagram_handle: c.instagram_handle || '',
      ecosystem_target: c.ecosystem_target || 'NMC',
      next_action: c.next_action || '',
      follow_up_at: c.follow_up_at ? String(c.follow_up_at).slice(0, 10) : localDateISO(),
      relationship_status: c.relationship_status || 'active',
      contact_tier: String(c.contact_tier || 2),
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
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'platform_contacts', filter: `id=eq.${id}` },
        loadContact
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'contact_research', filter: `contact_id=eq.${id}` },
        loadContact
      )
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [id, loadContact]);

  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === 'visible' && pendingComm) {
        setReturnPrompt(true);
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [pendingComm]);

  function startEditing() {
    if (!contact) return;
    setEditFields({
      full_name: contact.full_name || '',
      company_node: contact.company_node || '',
      job_title: contact.job_title || '',
      email: contact.email || '',
      phone: contact.phone || '',
      linkedin_url: contact.linkedin_url || '',
      instagram_handle: contact.instagram_handle || '',
      ecosystem_target: contact.ecosystem_target || 'NMC',
      next_action: contact.next_action || '',
      follow_up_at: contact.follow_up_at
        ? String(contact.follow_up_at).slice(0, 10)
        : localDateISO(),
      relationship_status: contact.relationship_status || 'active',
      contact_tier: String(contact.contact_tier || 2),
      connection_rationale: contact.connection_rationale || '',
    });
    setCrmOpen(true);
    setEditMode(true);
  }

  function initiateComm(opt) {
    const url = opt.href(contact);
    if (!url) return;
    setPendingComm(opt.key);
    if (opt.external) {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      window.location.href = url;
    }
  }

  async function logOutcome(outcomeKey) {
    const item = OUTCOMES.find((o) => o.key === outcomeKey) || OUTCOMES[0];
    setOutcomeSheet(false);
    const ok = await attempt('Logging outcome', async () => {
      await appendNote(id, {
        type: item.noteType,
        note: `${item.label} (${item.temp}) via ${pendingComm || 'direct outreach'}.`,
        author: 'Charles Nnamdi',
      });
      await must(
        supabase
          .from('platform_contacts')
          .update({
            pending_log_confirmation: false,
            updated_at: new Date().toISOString(),
          })
          .eq('id', id)
      );
    });
    setPendingComm(null);
    if (ok) {
      showToast(`${item.label} logged ✓`);
      loadContact();
    }
  }

  async function logNoAnswer() {
    setReturnPrompt(false);
    const ok = await attempt('Logging', async () => {
      await appendNote(id, {
        type: 'no_answer',
        note: 'No answer.',
        author: 'Charles Nnamdi',
      });
      await must(
        supabase
          .from('platform_contacts')
          .update({ pending_log_confirmation: false })
          .eq('id', id)
      );
    });
    setPendingComm(null);
    if (ok) {
      showToast('No answer logged');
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
        body: JSON.stringify({
          action: 'advance',
          contact_id: id,
          touch_number: touchNumber,
          outcome,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Advance failed');
      showToast(`T${touchNumber} marked ${outcome} ✓`);
      loadContact();
    } catch (e) {
      showToast(`Funnel advance failed: ${e.message}`);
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
    showToast('Sent to Sloane ✓');
    loadContact();
  }

  async function saveEdits() {
    if (!editFields.full_name.trim()) {
      showToast('Full name is required');
      return;
    }
    const ok = await attempt('Saving', () =>
      must(
        supabase
          .from('platform_contacts')
          .update({
            full_name: editFields.full_name.trim(),
            company_node: editFields.company_node.trim() || null,
            job_title: editFields.job_title.trim() || null,
            email: editFields.email.trim().toLowerCase() || null,
            phone: editFields.phone.trim() || null,
            linkedin_url: editFields.linkedin_url.trim() || null,
            instagram_handle: editFields.instagram_handle.trim() || null,
            ecosystem_target: editFields.ecosystem_target || 'NMC',
            next_action: editFields.next_action,
            follow_up_at: editFields.follow_up_at || null,
            relationship_status: editFields.relationship_status,
            contact_tier: parseInt(editFields.contact_tier, 10) || 2,
            connection_rationale: editFields.connection_rationale,
            updated_at: new Date().toISOString(),
          })
          .eq('id', id)
      )
    );
    if (!ok) return;
    setEditMode(false);
    showToast('Entry saved ✓');
    loadContact();
  }

  async function handlePermanentDelete() {
    if (deleteConfirmText.trim() !== 'DELETE') return;
    setDeletingEntry(true);
    const ok = await attempt('Deleting', () =>
      must(supabase.from('platform_contacts').delete().eq('id', id))
    );
    setDeletingEntry(false);
    if (ok) {
      navigate('/contacts');
    }
  }

  async function openAuraStageEstimate() {
    if (!contact) return;
    setLaunchingEstimate(true);
    const targetBrand = contact.ecosystem_target === 'NFINITY' ? 'nfinity' : 'nmc';
    const baseOrigin =
      targetBrand === 'nfinity'
        ? 'https://book.nfinitystudios.com'
        : 'https://portal.charlesnnamdi.com';

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const staffEmail = session?.user?.email || 'icnnamdi@gmail.com';

      const { data: handoff, error } = await supabase
        .from('staff_handoff_tokens')
        .insert({
          staff_user_id: session?.user?.id || null,
          staff_email: staffEmail,
          target_brand: targetBrand,
          prefill_payload: {
            contact_id: contact.id,
            name: contact.full_name || '',
            email: contact.email || '',
            phone: contact.phone || '',
            company: contact.company_node || '',
            title: contact.job_title || '',
          },
        })
        .select('token')
        .single();

      if (error || !handoff?.token) {
        throw new Error(error?.message || 'Unable to mint SuperUser handoff token');
      }

      window.open(
        `${baseOrigin}/operations?view=estimate&handoff=${encodeURIComponent(handoff.token)}`,
        '_blank',
        'noopener,noreferrer'
      );
    } catch (err) {
      showToast(`Estimate hand-off failed: ${err.message}`);
    } finally {
      setLaunchingEstimate(false);
    }
  }

  async function handleFrozenDeepDive(decision) {
    if (decision === 'utilize') {
      await appendNote(id, {
        type: 'deep_dive_utilized',
        note: '30-Day Frozen Report Deep Dive utilized — fresh August dossier requested.',
        author: 'Charles Nnamdi',
      });
      showToast('Deep Dive triggered · August researching…');
      await runReresearch();
    } else {
      await appendNote(id, {
        type: 'deep_dive_deferred',
        note: '30-Day Frozen Report Deep Dive deferred.',
        author: 'Charles Nnamdi',
      });
      showToast('Deep Dive deferred');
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
    showToast('❄️ Decay refreshed +180 days · Running August dossier');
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
    showToast('Added ✓');
    loadContact();
  }

  async function removeAssociate(name) {
    const existing = Array.isArray(contact.associates) ? contact.associates : [];
    await attempt('Removing', () =>
      must(
        supabase
          .from('platform_contacts')
          .update({
            associates: existing.filter((a) => a !== name),
            updated_at: new Date().toISOString(),
          })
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
    showToast('Pipeline added ✓');
    loadContact();
  }

  async function advanceStage(pipe) {
    const stages = PIPELINE_STAGES[pipe.entity]?.[pipe.pitch_type] || [];
    const idx = stages.indexOf(pipe.stage);
    if (idx < 0 || idx >= stages.length - 1) {
      showToast('Already at final stage');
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
      showToast(`Advanced → ${stageLabel(stages[idx + 1])}`);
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
      if (data.error) {
        throw new Error(
          data.retry_after ? `Wait ${data.retry_after}s before re-researching` : data.error
        );
      }
      showToast(`Research updated · ${data.entries} entries${data.news ? ' · ⚡ News found' : ''}`);
      loadContact();
    } catch (e) {
      showToast(`Re-research failed: ${e.message}`);
    }
    setReresearching(false);
    setResearchCooldown(true);
    setTimeout(() => setResearchCooldown(false), 30000);
  }

  async function logAngleUsed(angleText, channel) {
    await attempt('Logging angle', () =>
      appendNote(id, {
        type: 'outreach',
        note: `${channel} outreach via angle: "${angleText.slice(0, 120)}${
          angleText.length > 120 ? '…' : ''
        }"`,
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
    showToast(`${channel === 'email' ? 'Email' : 'Text'} opened · angle logged`);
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
    showToast('Research saved ✓');
    loadContact();
  }

  if (loading) return <div className="spinner" />;
  if (!contact) {
    return (
      <div className="empty-state">
        <div>Contact not found.</div>
      </div>
    );
  }

  const tInfo = tempInfo(contact);
  const liveTemp = tInfo.temp;
  const refreshCycles = getRefreshCycles(tInfo);
  const tr =
    {
      up: ['↗', '#03DAC6'],
      down: ['↘', '#CF6679'],
      flat: ['→', '#666'],
    }[tInfo.trend] || ['→', '#666'];
  const preferred = contact.preferred_comm_channel;
  const thread = parseThread(contact.notes_thread);
  const funnelNext = getFunnelNext(contact, funnelTouches);
  const touchesDone = contact.current_touch || getTouchNumber(thread);
  const ingestionLabel =
    INGESTION_LABELS[contact.ingestion_source] || contact.ingestion_source || 'Manual Entry';
  const associates = Array.isArray(contact.associates) ? contact.associates : [];
  const nextScheduled = funnelTouches.find((t) => t.status === 'scheduled');

  return (
    <div style={{ padding: '12px 14px 80px', maxWidth: '760px', margin: '0 auto' }}>
      {/* ── IDENTITY HEADER CARD ──────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            marginBottom: 8,
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: '1.12rem', fontWeight: 800, color: 'var(--text-main)' }}>
                {contact.full_name}
              </span>
              <span className="badge" style={{ fontSize: '.58rem' }}>
                {tierLabel(contact.contact_tier)}
              </span>
              {contact.ecosystem_target && (
                <span className="badge" style={{ fontSize: '.58rem', opacity: 0.8 }}>
                  {contact.ecosystem_target}
                </span>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ fontSize: '.58rem', padding: '2px 7px' }}
                onClick={startEditing}
              >
                Edit Entry
              </button>
            </div>

            {(contact.company_node || contact.job_title) && (
              <div
                style={{
                  fontSize: '.76rem',
                  color: 'var(--accent-silver)',
                  marginTop: 4,
                  lineHeight: 1.4,
                }}
              >
                {[contact.company_node, contact.job_title].filter(Boolean).join(' · ')}
              </div>
            )}

            <div
              style={{
                fontSize: '.6rem',
                color: 'var(--text-muted)',
                marginTop: 4,
              }}
            >
              {ingestionLabel} · Entered {relativeDate(contact.encounter_date || contact.created_at)}
            </div>
          </div>

          <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 12 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, justifyContent: 'flex-end' }}>
              {refreshCycles > 0 && (
                <span
                  title={`Refreshed ${refreshCycles} time${refreshCycles === 1 ? '' : 's'}`}
                  style={{ fontSize: '.68rem', color: '#81C784', fontWeight: 700 }}
                >
                  ↻ {refreshCycles}
                </span>
              )}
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
            <div
              style={{
                fontSize: '.55rem',
                color: tempColor(liveTemp),
                fontWeight: 700,
                letterSpacing: '.8px',
                marginTop: 2,
              }}
            >
              {tempLabel(liveTemp)}
            </div>
            <div style={{ fontSize: '.55rem', color: 'var(--text-muted)', marginTop: 4 }}>
              T{touchesDone} complete
            </div>
          </div>
        </div>

        {[
          contact.email && {
            icon: '📧',
            val: contact.email,
            href: `mailto:${contact.email}`,
            external: false,
          },
          contact.phone && {
            icon: '📞',
            val: contact.phone,
            href: `tel:${contact.phone}`,
            external: false,
          },
          contact.website && {
            icon: '🌐',
            val: contact.website,
            href: contact.website.startsWith('http')
              ? contact.website
              : `https://${contact.website}`,
            external: true,
          },
          contact.linkedin_url && {
            icon: '💼',
            val: 'LinkedIn ↗',
            href: contact.linkedin_url.startsWith('http')
              ? contact.linkedin_url
              : `https://${contact.linkedin_url}`,
            external: true,
          },
          contact.instagram_handle && {
            icon: '📸',
            val: `@${contact.instagram_handle.replace(/^@/, '')} ↗`,
            href: `https://instagram.com/${contact.instagram_handle.replace(/^@/, '')}`,
            external: true,
          },
        ]
          .filter(Boolean)
          .map((r, i) => (
            <a
              key={i}
              href={r.href}
              target={r.external ? '_blank' : undefined}
              rel={r.external ? 'noopener noreferrer' : undefined}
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
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {r.val}
              </span>
            </a>
          ))}
      </div>

      {/* ── AUGUST DRAFT DOSSIER CONFIRMATION BANNER ──────────── */}
      {contact.funnel_status === 'pending_verification' && (
        <div
          style={{
            padding: '12px 14px',
            marginBottom: 10,
            background: 'rgba(255,183,77,.08)',
            border: '1px solid rgba(255,183,77,.35)',
            borderRadius: 8,
          }}
        >
          <div
            style={{
              fontSize: '.6rem',
              fontWeight: 700,
              color: '#FFB74D',
              letterSpacing: '1.5px',
              textTransform: 'uppercase',
              marginBottom: 4,
            }}
          >
            ⏳ August Draft Dossier
          </div>
          <div
            style={{
              fontSize: '.75rem',
              color: 'var(--text-muted)',
              marginBottom: 10,
              lineHeight: 1.5,
            }}
          >
            Review August&apos;s research below, customize CRM fields if desired, then tap Codify
            &amp; Enroll to activate the Day 1 / 4 / 10 / 21 acquisition cadence.
          </div>
          <button
            type="button"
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
              showToast('Dossier codified & enrolled in Day 1/4/10/21 cadence ✓');
              loadContact();
            }}
          >
            Codify &amp; Enroll in Funnel ✓
          </button>
        </div>
      )}

      {/* ── 30-DAY FROZEN REPORT DEEP DIVE GATE ───────────────── */}
      {tInfo.deepDiveEligible && (
        <div
          style={{
            padding: '12px 14px',
            marginBottom: 10,
            background: 'rgba(79,195,247,.08)',
            border: '1px solid rgba(79,195,247,.35)',
            borderRadius: 8,
          }}
        >
          <div
            style={{
              fontSize: '.6rem',
              fontWeight: 700,
              color: '#4FC3F7',
              letterSpacing: '1.5px',
              textTransform: 'uppercase',
              marginBottom: 4,
            }}
          >
            ❄️ Frozen Report ({tInfo.daysOnFrozen} Days) · Deep Dive Available
          </div>
          <div
            style={{
              fontSize: '.73rem',
              color: 'var(--text-muted)',
              marginBottom: 10,
              lineHeight: 1.5,
            }}
          >
            This contact has been on the Frozen Report for 30+ days. Run a targeted August Deep Dive
            now or defer.
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-outline-green btn-sm"
              onClick={() => handleFrozenDeepDive('utilize')}
            >
              Utilize Deep Dive
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => handleFrozenDeepDive('defer')}
            >
              Defer
            </button>
          </div>
        </div>
      )}

      {/* ── ARCHIVE REPORT (180D+) RETENTION STEWARDSHIP ───────── */}
      {tInfo.stage === 'archive' && (
        <div
          style={{
            padding: '12px 14px',
            marginBottom: 10,
            background: 'rgba(255,183,77,.08)',
            border: '1px solid rgba(255,183,77,.35)',
            borderRadius: 8,
          }}
        >
          <div
            style={{
              fontSize: '.6rem',
              fontWeight: 700,
              color: '#FFB74D',
              letterSpacing: '1.5px',
              textTransform: 'uppercase',
              marginBottom: 4,
            }}
          >
            Archive Report (Past 180 Days)
          </div>
          <div
            style={{
              fontSize: '.73rem',
              color: 'var(--text-muted)',
              marginBottom: 10,
              lineHeight: 1.5,
            }}
          >
            Refresh the decay timer for another 180 days (marked with ❄️ next to temperature) and
            trigger 1 fresh August research query.
          </div>
          <button
            type="button"
            className="btn btn-silver btn-sm"
            style={{ width: '100%' }}
            onClick={handleRefresh180Days}
          >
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
              border: `1px solid ${
                funnelNext.urgent ? 'rgba(239,83,80,.4)' : 'rgba(3,218,198,.3)'
              }`,
              borderRadius: funnelOpen ? '8px 8px 0 0' : 8,
              cursor: 'pointer',
            }}
          >
            <div>
              <div
                style={{
                  fontSize: '.6rem',
                  fontWeight: 700,
                  color: 'var(--text-muted)',
                  letterSpacing: '1.5px',
                  textTransform: 'uppercase',
                  marginBottom: 2,
                }}
              >
                Next Step (1 / 4 / 10 / 21)
              </div>
              <div style={{ fontSize: '.82rem', fontWeight: 700, color: funnelNext.color }}>
                {funnelNext.label}
              </div>
            </div>
            <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
              {funnelOpen ? '▾' : '▸'}
            </span>
          </div>
          {funnelOpen && (
            <div
              style={{
                padding: '10px 14px',
                background: funnelNext.urgent ? 'rgba(239,83,80,.05)' : 'rgba(3,218,198,.04)',
                border: `1px solid ${
                  funnelNext.urgent ? 'rgba(239,83,80,.4)' : 'rgba(3,218,198,.3)'
                }`,
                borderTop: 'none',
                borderRadius: '0 0 8px 8px',
              }}
            >
              {contact.next_action && (
                <div
                  style={{
                    fontSize: '.7rem',
                    color: 'var(--text-muted)',
                    marginBottom: 6,
                    lineHeight: 1.4,
                  }}
                >
                  {contact.next_action}
                </div>
              )}
              {nextScheduled && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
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
                    type="button"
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
                    type="button"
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

      {/* ── COMM BUTTONS + AURASTAGE SUPERUSER "+ ESTIMATE" ─────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        {contact.is_minor && contact.minor_direct_block && (
          <div
            style={{
              padding: '6px 10px',
              marginBottom: 8,
              background: 'rgba(255,183,77,.1)',
              border: '1px solid rgba(255,183,77,.3)',
              borderRadius: 6,
              fontSize: '.65rem',
              color: '#FFB74D',
              fontWeight: 700,
            }}
          >
            ⚠️ Minor — route all contact through guardian
          </div>
        )}
        <div className="comm-row">
          {COMM_OPTIONS.filter((o) => Boolean(o.href(contact))).map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`comm-btn${preferred === opt.key ? ' preferred' : ''}`}
              onClick={() => initiateComm(opt)}
            >
              <span className="comm-icon">{opt.icon}</span>
              {opt.label}
            </button>
          ))}
        </div>
        <div className="btn-row" style={{ marginTop: 6 }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setSloaneRelay(true)}
          >
            📋 Log for Sloane
          </button>
          <button
            type="button"
            className="btn btn-outline-green btn-sm"
            disabled={launchingEstimate}
            onClick={openAuraStageEstimate}
          >
            {launchingEstimate ? 'Authenticating SuperUser…' : '+ Estimate (AuraStage)'}
          </button>
        </div>
      </div>

      {/* ── ASSOCIATES ────────────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: 'pointer',
            marginBottom: associatesOpen ? 8 : 0,
          }}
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
                    type="button"
                    onClick={() => removeAssociate(a)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      fontSize: '.7rem',
                      padding: 0,
                      lineHeight: 1,
                    }}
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
              <button type="button" className="btn btn-outline btn-sm" onClick={addAssociate}>
                Add
              </button>
            </div>
          </>
        )}
      </div>

      {/* ── CRM FIELDS & FULL EDIT ENTRY ──────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: 'pointer',
            marginBottom: crmOpen ? 8 : 0,
          }}
          onClick={() => setCrmOpen((o) => !o)}
        >
          <div className="panel-title" style={{ marginBottom: 0 }}>
            CRM Fields &amp; Entry Identity
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                if (editMode) {
                  setEditMode(false);
                } else {
                  startEditing();
                }
              }}
            >
              {editMode ? 'Cancel' : 'Edit'}
            </button>
            <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700 }}>
              {crmOpen ? '▾' : '▸'}
            </span>
          </div>
        </div>
        {crmOpen &&
          (editMode ? (
            <>
              <div className="grid-2">
                <div className="input-group">
                  <label>Full Name</label>
                  <input
                    type="text"
                    className="hud-in"
                    value={editFields.full_name}
                    onChange={(e) => setEditFields((p) => ({ ...p, full_name: e.target.value }))}
                  />
                </div>
                <div className="input-group">
                  <label>Company / House</label>
                  <input
                    type="text"
                    className="hud-in"
                    value={editFields.company_node}
                    onChange={(e) =>
                      setEditFields((p) => ({ ...p, company_node: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="input-group">
                  <label>Job Title / Role</label>
                  <input
                    type="text"
                    className="hud-in"
                    value={editFields.job_title}
                    onChange={(e) => setEditFields((p) => ({ ...p, job_title: e.target.value }))}
                  />
                </div>
                <div className="input-group">
                  <label>House Target</label>
                  <select
                    className="hud-in"
                    value={editFields.ecosystem_target}
                    onChange={(e) =>
                      setEditFields((p) => ({ ...p, ecosystem_target: e.target.value }))
                    }
                  >
                    <option value="NMC">NMC — Nnamdi Media</option>
                    <option value="NFINITY">NFINITY — Nfinity Studios</option>
                  </select>
                </div>
              </div>

              <div className="grid-2">
                <div className="input-group">
                  <label>Email</label>
                  <input
                    type="email"
                    className="hud-in"
                    value={editFields.email}
                    onChange={(e) => setEditFields((p) => ({ ...p, email: e.target.value }))}
                  />
                </div>
                <div className="input-group">
                  <label>Phone</label>
                  <input
                    type="tel"
                    className="hud-in"
                    value={editFields.phone}
                    onChange={(e) => setEditFields((p) => ({ ...p, phone: e.target.value }))}
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="input-group">
                  <label>LinkedIn URL</label>
                  <input
                    type="text"
                    className="hud-in"
                    value={editFields.linkedin_url}
                    onChange={(e) =>
                      setEditFields((p) => ({ ...p, linkedin_url: e.target.value }))
                    }
                  />
                </div>
                <div className="input-group">
                  <label>Instagram Handle</label>
                  <input
                    type="text"
                    className="hud-in"
                    value={editFields.instagram_handle}
                    onChange={(e) =>
                      setEditFields((p) => ({ ...p, instagram_handle: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="input-group">
                  <label>Follow-Up Date</label>
                  <input
                    type="date"
                    className="hud-in"
                    value={editFields.follow_up_at}
                    onChange={(e) =>
                      setEditFields((p) => ({ ...p, follow_up_at: e.target.value }))
                    }
                  />
                </div>
                <div className="input-group">
                  <label>Tier</label>
                  <select
                    className="hud-in"
                    value={editFields.contact_tier}
                    onChange={(e) =>
                      setEditFields((p) => ({ ...p, contact_tier: e.target.value }))
                    }
                  >
                    <option value="1">T1 — Primary</option>
                    <option value="2">T2 — High Value</option>
                    <option value="3">T3 — Maintenance</option>
                    <option value="4">T4 — Unqualified</option>
                  </select>
                </div>
              </div>

              <div className="input-group">
                <label>Relationship Status</label>
                <select
                  className="hud-in"
                  value={editFields.relationship_status}
                  onChange={(e) =>
                    setEditFields((p) => ({ ...p, relationship_status: e.target.value }))
                  }
                >
                  {[
                    'active',
                    'nurture',
                    'paused',
                    'disqualified',
                    'do_not_contact',
                    'archived',
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="input-group">
                <label>Next Action</label>
                <textarea
                  className="hud-in"
                  value={editFields.next_action}
                  onChange={(e) => setEditFields((p) => ({ ...p, next_action: e.target.value }))}
                />
              </div>

              <div className="input-group">
                <label>Networking Context &amp; Tags</label>
                <textarea
                  className="hud-in"
                  value={editFields.connection_rationale}
                  onChange={(e) =>
                    setEditFields((p) => ({ ...p, connection_rationale: e.target.value }))
                  }
                />
              </div>

              <button type="button" className="btn btn-silver" onClick={saveEdits}>
                Save Changes ✓
              </button>

              <div
                style={{
                  marginTop: 20,
                  paddingTop: 14,
                  borderTop: '1px solid rgba(239, 83, 80, 0.3)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span style={{ fontSize: '.62rem', color: '#EF5350', letterSpacing: '1px' }}>
                  DANGER ZONE
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ color: '#EF5350', borderColor: '#EF5350' }}
                  onClick={() => {
                    setDeleteConfirmText('');
                    setDeleteModalOpen(true);
                  }}
                >
                  Delete Contact
                </button>
              </div>
            </>
          ) : (
            <>
              {contact.next_action && (
                <div style={{ marginBottom: 8 }}>
                  <div
                    style={{
                      fontSize: '.58rem',
                      color: 'var(--text-muted)',
                      letterSpacing: '1px',
                      textTransform: 'uppercase',
                      marginBottom: 3,
                    }}
                  >
                    Next Action
                  </div>
                  <div
                    style={{
                      fontSize: '.78rem',
                      color: 'var(--accent-silver)',
                      lineHeight: 1.5,
                    }}
                  >
                    {contact.next_action}
                  </div>
                </div>
              )}
              {contact.connection_rationale && (
                <div>
                  <div
                    style={{
                      fontSize: '.58rem',
                      color: 'var(--text-muted)',
                      letterSpacing: '1px',
                      textTransform: 'uppercase',
                      marginBottom: 3,
                    }}
                  >
                    Context
                  </div>
                  <div style={{ fontSize: '.75rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    {contact.connection_rationale}
                  </div>
                </div>
              )}
              {!contact.next_action && !contact.connection_rationale && (
                <div style={{ fontSize: '.72rem', color: 'var(--text-muted)' }}>
                  Tap Edit Entry above to customize identity, tier, or notes.
                </div>
              )}
            </>
          ))}
      </div>

      {/* ── PIPELINE ──────────────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: 'pointer',
            marginBottom: pipelineOpen ? 8 : 0,
          }}
          onClick={() => setPipelineOpen((o) => !o)}
        >
          <div className="panel-title" style={{ marginBottom: 0 }}>
            Pipeline {pipelines.length > 0 && `(${pipelines.length})`}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {pipelineOpen && (
              <button
                type="button"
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
                  <div
                    style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}
                  >
                    <div>
                      <div
                        style={{
                          fontSize: '.65rem',
                          fontWeight: 700,
                          color: 'var(--accent-silver)',
                        }}
                      >
                        {pipe.entity} — {pipe.pitch_type.replace(/_/g, ' ').toUpperCase()}
                      </div>
                      <div
                        style={{ fontSize: '.78rem', color: 'var(--accent-green)', marginTop: 1 }}
                      >
                        {stageLabel(pipe.stage)}
                      </div>
                    </div>
                    <div
                      style={{ fontSize: '.6rem', color: 'var(--text-muted)', textAlign: 'right' }}
                    >
                      {pipe.assigned_to}
                    </div>
                  </div>
                  <div
                    style={{
                      background: 'var(--border)',
                      borderRadius: 2,
                      height: 3,
                      marginBottom: 5,
                    }}
                  >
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
                      type="button"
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

      {/* ── RESEARCH & INTEL ──────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: 'pointer',
            marginBottom: researchPanelOpen ? 8 : 0,
          }}
          onClick={() => setResearchPanelOpen((o) => !o)}
        >
          <div className="panel-title" style={{ marginBottom: 0 }}>
            Research &amp; Intel {research.length > 0 && `(${research.length})`}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {researchPanelOpen && research.length > 1 && (
              <button
                type="button"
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
                  type="button"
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
                  type="button"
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
              <div
                style={{
                  marginBottom: 10,
                  padding: 10,
                  background: 'var(--bg-primary)',
                  borderRadius: 6,
                }}
              >
                <div className="input-group">
                  <label>Type</label>
                  <select
                    className="hud-in"
                    value={newResearch.type}
                    onChange={(e) => setNewResearch((p) => ({ ...p, type: e.target.value }))}
                  >
                    {[
                      'company',
                      'person',
                      'industry',
                      'outreach_angle',
                      'pitch_content',
                      'mutual_connections',
                      'news_trigger',
                      'enrichment',
                    ].map((t) => (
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
                <button
                  type="button"
                  className="btn btn-outline-green btn-sm"
                  style={{ width: '100%' }}
                  onClick={saveResearch}
                >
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
                    const { error } = await supabase
                      .from('contact_research')
                      .delete()
                      .eq('id', rowId);
                    if (error) {
                      showToast(error.message);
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

      {/* ── MODEL RELEASES ────────────────────────────────────── */}
      {releases.length > 0 && (
        <div className="panel" style={{ marginBottom: 10 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              cursor: 'pointer',
              marginBottom: releasesOpen ? 8 : 0,
            }}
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
                  <div
                    style={{
                      fontSize: '.6rem',
                      color: r.status === 'COMPLETED' ? '#03DAC6' : '#FFB74D',
                      fontWeight: 700,
                    }}
                  >
                    {r.status}
                  </div>
                  <div style={{ fontSize: '.55rem', color: 'var(--text-muted)' }}>
                    {r.signing_date}
                  </div>
                </div>
              </div>
            ))}
        </div>
      )}

      {/* ── ACTIVITY THREAD ───────────────────────────────────── */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: 'pointer',
            marginBottom: activityOpen ? 8 : 0,
          }}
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
                      {n.author && (
                        <span style={{ color: 'var(--text-muted)' }}>{n.author} · </span>
                      )}
                      {relativeDate(n.timestamp)}
                    </div>
                  </div>
                </div>
              );
            })
          ))}
      </div>

      {/* ── PREVENTATIVE DELETE CONTACT MODAL ─────────────────── */}
      {deleteModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 120,
            background: 'rgba(0,0,0,0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div className="panel" style={{ maxWidth: 440, width: '100%', padding: 20 }}>
            <h3 style={{ marginTop: 0, color: '#EF5350', fontSize: '1rem' }}>
              Permanent Contact Deletion
            </h3>
            <p style={{ fontSize: '.76rem', color: 'var(--text-muted)', lineHeight: 1.55 }}>
              You are permanently deleting <strong>{contact.full_name}</strong>
              {contact.company_node ? ` (${contact.company_node})` : ''} and{' '}
              <strong>{thread.length} logged touch records</strong>. This cannot be undone.
            </p>
            <label
              style={{
                display: 'block',
                fontSize: '.64rem',
                marginBottom: 6,
                color: 'var(--accent-silver)',
              }}
            >
              Type <strong>DELETE</strong> to unlock removal:
            </label>
            <input
              type="text"
              className="hud-in"
              placeholder="DELETE"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              style={{ width: '100%', marginBottom: 14 }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setDeleteModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={deleteConfirmText.trim() !== 'DELETE' || deletingEntry}
                style={{
                  background: deleteConfirmText.trim() === 'DELETE' ? '#EF5350' : '#333',
                  color: '#FFF',
                }}
                onClick={handlePermanentDelete}
              >
                {deletingEntry ? 'Deleting…' : 'Permanently Delete Contact'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODALS & OVERLAYS ─────────────────────────────────── */}
      <div className={`overlay${anglePopup ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div
            style={{
              fontSize: '.6rem',
              fontWeight: 700,
              color: 'var(--accent-silver)',
              textTransform: 'uppercase',
              letterSpacing: '1.5px',
              marginBottom: 10,
            }}
          >
            Outreach Angle
          </div>
          <div
            style={{
              fontSize: '.75rem',
              color: 'var(--text-muted)',
              lineHeight: 1.6,
              marginBottom: 16,
              padding: '10px 12px',
              background: 'var(--bg-primary)',
              borderRadius: 6,
              border: '1px solid var(--border)',
            }}
          >
            {anglePopup?.text}
          </div>
          {!composeOptions ? (
            <>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ width: '100%', marginBottom: 8 }}
                onClick={() => {
                  navigator.clipboard.writeText(anglePopup?.text || '');
                  showToast('Angle copied ✓');
                  setAnglePopup(null);
                }}
              >
                Copy
              </button>
              <button
                type="button"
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
                  type="button"
                  className="btn btn-outline-green btn-sm"
                  style={{ width: '100%', marginBottom: 8 }}
                  onClick={() => openAngleCompose(anglePopup?.text || '', 'email')}
                >
                  Open Email
                </button>
              )}
              {contact.phone && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ width: '100%', marginBottom: 8 }}
                  onClick={() => openAngleCompose(anglePopup?.text || '', 'text')}
                >
                  Open Text
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ width: '100%', marginBottom: 8 }}
                onClick={() => setComposeOptions(false)}
              >
                Back
              </button>
            </>
          )}
          <button
            type="button"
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

      <div className={`toast${toastState.visible ? ' show' : ''}`}>{toastState.msg}</div>

      <div className={`overlay${returnPrompt ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div style={{ textAlign: 'center', marginBottom: 16 }}>
            <div
              style={{
                fontSize: '.78rem',
                fontWeight: 700,
                color: 'var(--accent-silver)',
                textTransform: 'uppercase',
                letterSpacing: '1.5px',
                marginBottom: 6,
              }}
            >
              Did you connect with
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 800 }}>{contact.full_name}?</div>
          </div>
          <button
            type="button"
            className="btn btn-outline-green"
            style={{ marginBottom: 8 }}
            onClick={() => {
              setReturnPrompt(false);
              setOutcomeSheet(true);
            }}
          >
            Yes — Log Outcome
          </button>
          <button
            type="button"
            className="btn btn-outline"
            style={{ width: '100%', marginBottom: 8 }}
            onClick={logNoAnswer}
          >
            No Answer
          </button>
          <button
            type="button"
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
          <div
            style={{
              fontSize: '.7rem',
              fontWeight: 700,
              color: 'var(--text-muted)',
              textTransform: 'uppercase',
              textAlign: 'center',
              marginBottom: 14,
            }}
          >
            Log Outcome
          </div>
          {OUTCOMES.map((o) => (
            <button
              key={o.key}
              type="button"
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
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: '100%' }}
            onClick={() => setOutcomeSheet(false)}
          >
            Cancel
          </button>
        </div>
      </div>

      <div className={`overlay${sloaneRelay ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div
            style={{
              fontSize: '.7rem',
              fontWeight: 700,
              color: 'var(--accent-green)',
              textTransform: 'uppercase',
              marginBottom: 12,
            }}
          >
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
            type="button"
            className="btn btn-outline-green"
            style={{ marginBottom: 8 }}
            onClick={submitRelay}
            disabled={!relayText.trim()}
          >
            Send to Sloane
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: '100%' }}
            onClick={() => setSloaneRelay(false)}
          >
            Cancel
          </button>
        </div>
      </div>

      <div className={`overlay${addPipeSheet ? ' open' : ''}`}>
        <div className="sheet">
          <div className="sheet-handle" />
          <div
            style={{
              fontSize: '.7rem',
              fontWeight: 700,
              color: 'var(--accent-silver)',
              textTransform: 'uppercase',
              marginBottom: 14,
            }}
          >
            Add Pipeline Track
          </div>
          <div className="input-group">
            <label>Entity</label>
            <select
              className="hud-in"
              value={newPipe.entity}
              onChange={(e) =>
                setNewPipe((p) => ({
                  ...p,
                  entity: e.target.value,
                  pitch_type:
                    e.target.value === 'NFINITY' ? 'studio_booking' : 'brand_campaign',
                }))
              }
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
          <button
            type="button"
            className="btn btn-outline-green"
            style={{ marginBottom: 8 }}
            onClick={addPipeline}
          >
            Add Pipeline Track
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: '100%' }}
            onClick={() => setAddPipeSheet(false)}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}