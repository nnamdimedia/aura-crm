import { supabase } from './supabase';
import { parseThread } from './temperature';

export {
  BASELINE,
  tempColor,
  tempAt,
  tempInfo,
  parseThread,
  getEncounterCount,
  getRetentionState,
} from './temperature';

export function tempLabel(temp) {
  if (temp >= 40) return 'HOT';
  if (temp >= 30) return 'WARM';
  if (temp >= 20) return 'COOL';
  if (temp >= 10) return 'COLD';
  if (temp > 0) return 'COOLING';
  return 'FROZEN / 0°';
}

export function tierLabel(tier) {
  const map = { 1: 'T1', 2: 'T2', 3: 'T3', 4: 'T4' };
  return map[tier] || 'T4';
}

export function tierFullLabel(tier) {
  const map = {
    1: 'T1 — Primary Target',
    2: 'T2 — High Value',
    3: 'T3 — Maintenance',
    4: 'T4 — Unqualified',
  };
  return map[tier] || 'T4 — Unqualified';
}

export function localDateISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function relativeDate(iso) {
  if (!iso) return '—';
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (diff <= 0) return 'today';
  if (diff === 1) return 'yesterday';
  if (diff < 7) return `${diff}d ago`;
  if (diff < 30) return `${Math.floor(diff / 7)}w ago`;
  if (diff < 365) return `${Math.floor(diff / 30)}mo ago`;
  return `${Math.floor(diff / 365)}y ago`;
}

export function formatDate(iso) {
  if (!iso) return '—';
  return parseDate(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export async function must(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function appendNote(contactId, event) {
  const { data, error } = await supabase
    .from('platform_contacts')
    .select('notes_thread')
    .eq('id', contactId)
    .single();
  if (error) throw error;

  const thread = parseThread(data.notes_thread).slice();
  thread.push({ ...event, timestamp: new Date().toISOString() });

  const { error: updateError } = await supabase
    .from('platform_contacts')
    .update({ notes_thread: thread, updated_at: new Date().toISOString() })
    .eq('id', contactId);
  if (updateError) throw updateError;
  return thread;
}

export function stageLabel(stage) {
  const map = {
    relationship: 'Relationship',
    story_concept_alignment: 'Concept Alignment',
    editorial_pitch: 'Editorial Pitch',
    submitted: 'Submitted',
    published: 'Published',
    portfolio_introduction: 'Portfolio Intro',
    capability_presentation: 'Capability Pres.',
    brief_response: 'Brief Response',
    awarded: 'Awarded',
    trust_established: 'Trust Established',
    informal_exploration: 'Exploration',
    formal_proposal: 'Formal Proposal',
    retained: 'Retained',
    awareness: 'Awareness',
    facility_introduction: 'Facility Intro',
    trial_booking: 'Trial Booking',
    trial_complete: 'Trial Complete',
    recurring_client: 'Recurring Client',
    retainer_proposal: 'Retainer Proposal',
    contracted: 'Contracted',
  };
  return map[stage] || stage;
}

export function parseDate(iso) {
  if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(iso);
}

export function daysSince(iso) {
  if (!iso) return null;
  const d = parseDate(iso);
  const n = new Date();
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const b = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  return Math.max(0, Math.round((b - a) / 86400000));
}

export async function fetchContactExtras(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const { data } = await supabase
      .from('platform_contacts')
      .select('id, notes_thread, ingestion_source, created_at, encounter_date, relationship_status')
      .in('id', ids.slice(i, i + 50));
    (data || []).forEach((m) => {
      out[m.id] = m;
    });
  }
  return out;
}

export const INGESTION_LABELS = {
  auralens_scan: 'Card Capture',
  phone_import: 'Phone Import',
  email_import: 'Gmail Pitch',
  manual_entry: 'Manual Entry',
  research_entry: 'Research Entry',
  bulk_import: 'CSV / Contacts',
  triage_entry: 'Triage',
  system: 'System',
};

const TOUCH_TYPES = new Set([
  'outreach',
  'initiated_outreach',
  'phone_call',
  'video_call',
  'email_received',
  'text_exchange',
  'meeting',
  'voicemail_left',
  'no_answer',
  'response',
  'editorial_pitch',
]);

export function getTouchNumber(thread) {
  return parseThread(thread).filter((e) => TOUCH_TYPES.has(e.type)).length;
}

/**
 * Returns actual refresh cycles beyond initial creation (0 when un-refreshed so ↻ badge stays hidden).
 */
export function getRefreshCycles(contact) {
  const count = Number(contact?.encounterCount ?? 1);
  return Math.max(0, count - 1);
}

const DOMAIN_COMPANY_MAP = {
  'condenast.com': 'Condé Nast / Vogue',
  'hearst.com': 'Hearst Magazines (Elle / Cosmo)',
  'pg.com': 'Procter & Gamble',
  'kroger.com': 'The Kroger Co.',
  'fifththird.com': 'Fifth Third Bank',
  'cintas.com': 'Cintas Corporation',
  'westernsouthern.com': 'Western & Southern Financial',
  'agentrypr.com': 'Agentry PR',
};

function inferCompanyFromEmail(email) {
  if (!email || !email.includes('@')) return '';
  const domain = email.split('@')[1].toLowerCase().trim();
  if (DOMAIN_COMPANY_MAP[domain]) return DOMAIN_COMPANY_MAP[domain];
  if (['gmail.com', 'yahoo.com', 'icloud.com', 'outlook.com', 'hotmail.com'].includes(domain)) {
    return '';
  }
  const stem = domain.split('.')[0];
  return stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : '';
}

/**
 * Multi-channel parser for CSV/Google Contacts, Gmail Pitch threads (Vogue/Elle/Hearst), and SMS/Social quick-paste.
 */
export function parseMultiChannelContacts(rawText, mode = 'quick_paste') {
  const cleaned = (rawText || '').trim();
  if (!cleaned) return [];

  // 1. CSV / Google Contacts mode
  if (mode === 'csv') {
    const lines = cleaned.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return [];
    const splitCsvRow = (row) => {
      const cells = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < row.length; i++) {
        const ch = row[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          cells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      return cells;
    };

    const headers = splitCsvRow(lines[0]).map((h) => h.toLowerCase());
    const findIdx = (...patterns) =>
      headers.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));

    const idxName = findIdx('full name', 'name');
    const idxFirst = findIdx('first name', 'given name');
    const idxLast = findIdx('last name', 'family name');
    const idxCompany = findIdx('company', 'organization 1 - name', 'organization');
    const idxTitle = findIdx('title', 'job title', 'organization 1 - title');
    const idxEmail = findIdx('email', 'e-mail 1 - value');
    const idxPhone = findIdx('phone', 'phone 1 - value', 'mobile');
    const idxLinkedin = findIdx('linkedin');
    const idxInstagram = findIdx('instagram');

    const results = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvRow(lines[i]);
      const fullName =
        (idxName >= 0 ? cols[idxName] : '') ||
        [idxFirst >= 0 ? cols[idxFirst] : '', idxLast >= 0 ? cols[idxLast] : '']
          .filter(Boolean)
          .join(' ')
          .trim();
      const email = (idxEmail >= 0 ? cols[idxEmail] : '').toLowerCase().trim();
      if (!fullName && !email) continue;

      results.push({
        full_name: fullName || email.split('@')[0],
        company_node: (idxCompany >= 0 ? cols[idxCompany] : '') || inferCompanyFromEmail(email),
        job_title: idxTitle >= 0 ? cols[idxTitle] : '',
        email,
        phone: idxPhone >= 0 ? cols[idxPhone] : '',
        linkedin_url: idxLinkedin >= 0 ? cols[idxLinkedin] : '',
        instagram_handle: idxInstagram >= 0 ? cols[idxInstagram] : '',
        ingestion_source: 'bulk_import',
        contact_tier: 2,
        note: 'Imported via CSV / Google Contacts merge',
      });
    }
    return results;
  }

  // 2. Gmail Pitch / Thread Parser (strips quoted chains & Founder signatures)
  if (mode === 'gmail_pitch') {
    const withoutQuotes = cleaned.split(/\nOn\s.+wrote:\s*\n/i)[0];
    const withoutSig = withoutQuotes
      .replace(/charlesnnamdi\.com[\s\S]*$/i, '')
      .replace(/\[\s*312\s*\]\s*818\s*2100[\s\S]*$/i, '')
      .replace(/sloane\.yamaris@charlesnnamdi\.com[\s\S]*$/i, '');

    const subjectMatch = withoutSig.match(/^Subject:\s*(.+)$/im);
    const dateMatch = withoutSig.match(/^Date:\s*(.+)$/im);
    const subject = subjectMatch ? subjectMatch[1].trim() : 'Editorial / Commercial Pitch';
    const parsedPitchDate = dateMatch && !Number.isNaN(Date.parse(dateMatch[1]))
      ? new Date(dateMatch[1]).toISOString().slice(0, 10)
      : localDateISO();

    const recipientMatches = Array.from(
      withoutSig.matchAll(/([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){0,3})\s*<([^>\s]+@[^>\s]+)>/g)
    );
    const bareEmails = Array.from(
      withoutSig.matchAll(/\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g)
    ).map((m) => m[1].toLowerCase());

    const seen = new Set();
    const out = [];

    for (const m of recipientMatches) {
      const email = m[2].toLowerCase().trim();
      if (email.includes('charlesnnamdi.com') || email.includes('nfinitystudios.com') || seen.has(email)) {
        continue;
      }
      seen.add(email);
      out.push({
        full_name: m[1].trim(),
        company_node: inferCompanyFromEmail(email),
        job_title: '',
        email,
        phone: '',
        linkedin_url: '',
        instagram_handle: '',
        ingestion_source: 'email_import',
        encounter_date: parsedPitchDate,
        contact_tier: 1,
        note: `Gmail Pitch Thread: ${subject}`,
        event_type: 'editorial_pitch',
      });
    }

    for (const email of bareEmails) {
      if (email.includes('charlesnnamdi.com') || email.includes('nfinitystudios.com') || seen.has(email)) {
        continue;
      }
      seen.add(email);
      const localPart = email.split('@')[0].replace(/[._-]+/g, ' ');
      const titleName = localPart.replace(/\b\w/g, (c) => c.toUpperCase());
      out.push({
        full_name: titleName,
        company_node: inferCompanyFromEmail(email),
        job_title: '',
        email,
        phone: '',
        linkedin_url: '',
        instagram_handle: '',
        ingestion_source: 'email_import',
        encounter_date: parsedPitchDate,
        contact_tier: 1,
        note: `Gmail Pitch Thread: ${subject}`,
        event_type: 'editorial_pitch',
      });
    }
    return out;
  }

  // 3. SMS / Instagram / Facebook / LinkedIn Quick-Paste (line-by-line)
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim());
  return lines.map((line) => {
    const emailMatch = line.match(/\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/);
    const phoneMatch = line.match(/(\+?1?\s*\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4})/);
    const liMatch = line.match(/((?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[^\s|,]+)/i);
    const igMatch = line.match(/(?:IG|Instagram)?\s*(@[a-zA-Z0-9._]{2,30})/i);

    let stripped = line;
    if (emailMatch) stripped = stripped.replace(emailMatch[0], '');
    if (phoneMatch) stripped = stripped.replace(phoneMatch[0], '');
    if (liMatch) stripped = stripped.replace(liMatch[0], '');
    if (igMatch) stripped = stripped.replace(igMatch[0], '');

    const segments = stripped
      .split(/\s*(?:\||—|–|\s-\s)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    const fullName = segments[0] || (emailMatch ? emailMatch[1].split('@')[0] : 'New Prospect');
    let jobTitle = '';
    let companyNode = emailMatch ? inferCompanyFromEmail(emailMatch[1]) : '';
    let contextNote = '';

    if (segments[1]) {
      const roleParts = segments[1].split(/\s*(?:,|@|\sat\s)\s*/i);
      if (roleParts.length >= 2) {
        jobTitle = roleParts[0].trim();
        companyNode = roleParts[1].trim();
      } else {
        companyNode = segments[1];
      }
    }
    if (segments.length > 2) {
      contextNote = segments.slice(2).join(' · ');
    }

    return {
      full_name: fullName,
      company_node: companyNode,
      job_title: jobTitle,
      email: emailMatch ? emailMatch[1].toLowerCase() : '',
      phone: phoneMatch ? phoneMatch[1].trim() : '',
      linkedin_url: liMatch ? liMatch[1].trim() : '',
      instagram_handle: igMatch ? igMatch[1].trim() : '',
      ingestion_source: 'manual_entry',
      contact_tier: 2,
      note: contextNote || 'Quick-pasted into AuraCRM',
    };
  });
}