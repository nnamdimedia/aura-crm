// Preserves exact source baselines while decaying proportionally to 0°C by Day 90,
// managing Frozen (91-180d), 30-day Deep Dive (120d+), Archive (180d+), 180-day
// snowflake refresh (❄️), and encounter count ↻ (n) with zero extra schema columns.

export const BASELINE = {
  auralens_scan: 30,
  manual_entry: 20,
  email_import: 15,
  phone_import: 15,
  photo_import: 12,
  pdf_import: 12,
  bulk_import: 8,
  system: 0,
};

const WEIGHTS = {
  meeting: 12,
  video_call: 10,
  phone_call: 10,
  response: 10,
  email_received: 10,
  text_exchange: 6,
  positive_signal: 6,
  meeting_set: 5,
  follow_up_flagged: 3,
  outreach: 3,
  initiated_outreach: 2,
  voicemail_left: 2,
  news_trigger: 2,
  job_change: 1,
  no_answer: 1,
  no_response: -3,
  negative_signal: -5,
};

const RESETS_CLOCK = new Set([
  'meeting',
  'video_call',
  'phone_call',
  'response',
  'email_received',
  'text_exchange',
  'positive_signal',
  'meeting_set',
  'outreach',
  'initiated_outreach',
  'voicemail_left',
  'no_answer',
  'job_change',
  'follow_up_flagged',
  're_scan',
  'reactivated',
  'decay_refreshed_180d',
]);

const ENCOUNTER_EVENTS = new Set([
  're_scan',
  'reactivated',
  'decay_refreshed_180d',
]);

const DAY_MS = 24 * 3600 * 1000;
const WEEK_MS = 7 * DAY_MS;
const NINETY_DAYS_MS = 90 * DAY_MS;
const ONE_EIGHTY_DAYS_MS = 180 * DAY_MS;

export function tempColor(temp) {
  const t = Number(temp);
  if (!isFinite(t) || t <= 0) return '#FFFFFF';
  if (t < 10) return '#2979FF';
  if (t < 20) return '#4FC3F7';
  if (t < 25) return '#66BB6A';
  if (t < 30) return '#FFEE58';
  if (t < 40) return '#FFA726';
  return '#EF5350';
}

export function parseThread(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const v = JSON.parse(raw || '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function getEncounterCount(thread) {
  const events = parseThread(thread);
  let count = 1;
  for (const e of events) {
    if (e && ENCOUNTER_EVENTS.has(e.type)) {
      count += 1;
    }
  }
  return count;
}

export function tempAt(source, thread, createdAt, at = new Date()) {
  const atMs = at.getTime();
  const baseVal = BASELINE[source || 'bulk_import'] !== undefined ? BASELINE[source || 'bulk_import'] : 8;
  let temp = baseVal;
  let last = createdAt ? new Date(createdAt).getTime() : atMs;
  let decaySpanMs = NINETY_DAYS_MS;

  const events = (Array.isArray(thread) ? thread : [])
    .filter((e) => e && e.timestamp && new Date(e.timestamp).getTime() <= atMs)
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  for (const e of events) {
    const ts = new Date(e.timestamp).getTime();
    if (e.type === 'manual_warmth_correction') {
      if (e.new_anchor !== undefined && e.new_anchor !== null) {
        temp = Number(e.new_anchor);
      }
      last = ts;
      decaySpanMs = NINETY_DAYS_MS;
      continue;
    }
    if (e.type === 'decay_refreshed_180d') {
      temp = Math.max(temp, baseVal || 20);
      last = ts;
      decaySpanMs = ONE_EIGHTY_DAYS_MS;
      continue;
    }
    if (e.type === 're_scan' || e.type === 'reactivated') {
      temp = Math.max(temp, baseVal || 20);
      last = ts;
      decaySpanMs = NINETY_DAYS_MS;
      continue;
    }
    temp += WEIGHTS[e.type] || 0;
    if (RESETS_CLOCK.has(e.type)) {
      last = ts;
    }
  }

  const elapsedMs = Math.max(0, atMs - last);
  const decayRatio = Math.max(0, 1 - elapsedMs / decaySpanMs);
  return Math.round(Math.max(0, Math.min(50, temp * decayRatio)) * 10) / 10;
}

export function getRetentionState(row, now = new Date()) {
  const nowMs = now.getTime();
  const thread = parseThread(row?.notes_thread);
  const encounterCount = getEncounterCount(thread);

  const originStr = row?.encounter_date || row?.created_at;
  let lastActivityMs = originStr ? new Date(originStr).getTime() : nowMs;
  let lastRefreshMs = null;
  let lastDeepDiveDecisionMs = null;

  const sorted = thread
    .filter((e) => e && e.timestamp)
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  for (const e of sorted) {
    const ts = new Date(e.timestamp).getTime();
    if (RESETS_CLOCK.has(e.type) || e.type === 'manual_warmth_correction') {
      lastActivityMs = Math.max(lastActivityMs, ts);
    }
    if (e.type === 'decay_refreshed_180d') {
      lastRefreshMs = ts;
    }
    if (e.type === 'deep_dive_utilized' || e.type === 'deep_dive_deferred') {
      lastDeepDiveDecisionMs = ts;
    }
  }

  const daysInactive = Math.max(0, Math.floor((nowMs - lastActivityMs) / DAY_MS));
  const isSnowflakeRefreshed =
    lastRefreshMs !== null && nowMs - lastRefreshMs < ONE_EIGHTY_DAYS_MS;

  const relStatus = row?.relationship_status || 'active';

  let stage = 'active';
  if (relStatus === 'do_not_contact' || relStatus === 'disqualified') {
    stage = 'suppressed';
  } else if (relStatus === 'archived' || (!isSnowflakeRefreshed && daysInactive > 180)) {
    stage = 'archive';
  } else if (!isSnowflakeRefreshed && daysInactive > 90) {
    stage = 'frozen';
  }

  const daysOnFrozen = stage === 'frozen' ? Math.max(0, daysInactive - 90) : 0;
  const enteredFrozenMs = lastActivityMs + NINETY_DAYS_MS;
  const deepDiveResolvedThisCycle =
    lastDeepDiveDecisionMs !== null && lastDeepDiveDecisionMs >= enteredFrozenMs;

  const deepDiveEligible =
    stage === 'frozen' && daysOnFrozen >= 30 && !deepDiveResolvedThisCycle;

  return {
    stage,
    daysInactive,
    daysOnFrozen,
    deepDiveEligible,
    isSnowflakeRefreshed,
    encounterCount,
  };
}

export function tempInfo(row) {
  const fallback = Number(row?.current_temp ?? 0);
  const retention = getRetentionState(row);
  if (!row || (!row.created_at && !row.encounter_date)) {
    return {
      temp: fallback,
      trend: 'flat',
      ...retention,
    };
  }
  const thread = parseThread(row.notes_thread);
  const origin = row.encounter_date || row.created_at;
  const now = new Date();
  const past = new Date(now.getTime() - WEEK_MS);
  const nowT = tempAt(row.ingestion_source, thread, origin, now);
  const pastT = tempAt(row.ingestion_source, thread, origin, past);
  const diff = nowT - pastT;
  return {
    temp: nowT,
    trend: diff >= 0.5 ? 'up' : diff <= -0.5 ? 'down' : 'flat',
    ...retention,
  };
}