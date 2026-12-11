// august-research — NMC CRM edge function
// Ports the exact working cascade pattern from auralens_index.ts
// Called by: (1) database trigger on new contact, (2) Re-research button in the app

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-goog-api-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Matches ONLY core multimodal text/vision Flash models (excludes -tts, -image, -live, -omni, -preview)
const CORE_FLASH_REGEX = /^models\/gemini-\d+(\.\d+)?-flash(-lite)?$/;

// Exact same cascade as auralens_index.ts — queries live model list, falls back if unavailable
async function getDynamicModelCascade(apiKey: string): Promise<string[]> {
  const fallbackList = ["models/gemini-3.8-flash",
  "models/gemini-3.6-flash",
  "models/gemini-3.5-flash-lite"];
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    if (!res.ok) return fallbackList;
    const data = await res.json();
    if (!data.models || !Array.isArray(data.models)) return fallbackList;
    const flashModels = data.models
      .filter((m: any) => typeof m.name === "string" &&
          CORE_FLASH_REGEX.test(m.name) &&
          !m.name.includes("2.0") && // Retired June 2026
          !m.name.includes("2.5-flash") && // Deprecated Dec 1, 2026 (keep 2.5-flash-lite if needed, or exclude)
          Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods?.includes("generateContent"))
      .map((m: any) => m.name);
    flashModels.sort((a: string, b: string) => b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" }));
    const unique = Array.from(new Set(flashModels)) as string[];
    return unique.length >= 1 ? unique.slice(0, 3) : fallbackList;
  } catch {
    return fallbackList;
  }
}

function extractJson(text: string): Record<string, unknown> | null {
  try { return JSON.parse(text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders, status: 200 });

  const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
  if (!GEMINI_API_KEY) return new Response(JSON.stringify({ error: "GEMINI_API_KEY missing" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  let body: { contact_id: string; name?: string; company?: string; job_title?: string; trigger?: string };
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: "invalid body" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }); }

  const { contact_id } = body;
  if (!contact_id) return new Response(JSON.stringify({ error: "contact_id required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  let name = body.name || "";
  let company = body.company || "";
  let jobTitle = body.job_title || "";
  if (!name) {
    const { data: c } = await sb.from("platform_contacts").select("full_name,company_node,job_title").eq("id", contact_id).single();
    if (c) { name = c.full_name || ""; company = c.company_node || ""; jobTitle = c.job_title || ""; }
  }
  if (!name) return new Response(JSON.stringify({ error: "contact not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  const prompt = `You are an executive CRM research assistant for Nnamdi Media Consultants, a commercial, media production company in Cincinnati, OH.
Research this person for business outreach. Name: "${name}". Company: "${company}". Title: "${jobTitle}".
Return ONLY a JSON object with these keys:
- person_summary: 2 sentences about who they are professionally
- company_summary: 2 sentences about their company
- recent_news: 1 sentence about recent news (or null if none)
- outreach_angle: 1 specific actionable sentence for a first outreach email
- has_news_trigger: true if recent_news is not null, false otherwise
JSON only. No markdown.`;

  // 3x3 cascade — same pattern as auralens_index.ts
  const modelCascade = await getDynamicModelCascade(GEMINI_API_KEY);
  let lastError: unknown = null;
  let rawText = "";
  let usedModel = "";

  for (const modelPath of modelCascade) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/${modelPath}:generateContent?key=${GEMINI_API_KEY}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3 } }),
      });
      const data = await res.json();
      if (res.ok) {
        rawText = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
        if (rawText) { usedModel = modelPath; break; }
      }
      lastError = data;
      if (res.status === 429 || res.status === 503) {
        await new Promise(r => setTimeout(r, 600 * attempt));
      } else {
        break;
      }
    }
    if (rawText) break;
  }

  if (!rawText) {
    console.error("All cascade models exhausted for", name, JSON.stringify(lastError)?.slice(0, 200));
    return new Response(JSON.stringify({ error: "ALL_MODELS_EXHAUSTED", last: lastError }), { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  console.log("august-research model:", usedModel, "contact:", name);
  const parsed = extractJson(rawText);
  if (!parsed) {
    console.error("parse failed:", rawText.slice(0, 200));
    return new Response(JSON.stringify({ error: "parse_failed", raw: rawText.slice(0, 300) }), { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  const now = new Date().toISOString();
  await sb.from("contact_research").update({ is_current: false }).eq("contact_id", contact_id).eq("author", "august_automated");

  const entries: object[] = [];
  if (parsed.person_summary)  entries.push({ contact_id, research_type: "person",         content: parsed.person_summary,  sources: [], author: "august_automated", is_current: true });
  if (parsed.company_summary) entries.push({ contact_id, research_type: "company",        content: parsed.company_summary, sources: [], author: "august_automated", is_current: true });
  if (parsed.outreach_angle)  entries.push({ contact_id, research_type: "outreach_angle", content: parsed.outreach_angle,  sources: [], author: "august_automated", is_current: true });
  if (parsed.recent_news && parsed.recent_news !== "null") entries.push({ contact_id, research_type: "news_trigger", content: parsed.recent_news, sources: [], author: "august_automated", is_current: true });

  if (entries.length) {
    const { error: ie } = await sb.from("contact_research").insert(entries);
    if (ie) { console.error("insert error:", ie.message); return new Response(JSON.stringify({ error: ie.message }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }); }
  }

  const update: Record<string, unknown> = { research_updated_at: now, updated_at: now };
  if (parsed.has_news_trigger === true || parsed.has_news_trigger === "true") {
    update.outreach_window_active = true;
    update.outreach_window_expires_at = new Date(Date.now() + 72 * 3600000).toISOString();
    update.window_hours_remaining = 72;
  }
  await sb.from("platform_contacts").update(update).eq("id", contact_id);

  console.log("done:", entries.length, "entries, news:", parsed.has_news_trigger);
  return new Response(JSON.stringify({ status: "ok", entries: entries.length, model: usedModel, news: parsed.has_news_trigger }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
});