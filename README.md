# ΛURΛ CRM — NMC Relationship Intelligence Platform

React PWA. Single app replacing AuraLens, AuraRelease, and all CRM interfaces.

---

## Setup

```bash
npm install
npm run dev        # local dev server at localhost:5173
npm run build      # outputs to dist/
```

Requires Node.js 18+ and npm.

---

## First-time dependencies

```bash
npm install
```

Tesseract.js is loaded from CDN in Capture view. Add this script tag to `index.html` `<head>` before building:

```html
<script src="https://unpkg.com/tesseract.js@5/dist/tesseract.min.js"></script>
```

---

## Deploy to Supabase Storage

```bash
npm run build

# Install Supabase CLI if needed:
npm install -g supabase

# Upload dist/ to Supabase Storage bucket "aura-crm"
# (create the bucket first in Supabase Dashboard → Storage, set to public)
supabase storage cp dist/ ss:///aura-crm --recursive

# Access at:
# https://vpqglsjocmqrsgsmetip.supabase.co/storage/v1/object/public/aura-crm/index.html
```

Bookmark that URL. Install to home screen on mobile for full PWA experience.

---

## AuraRelease deployment

Upload `AuraRelease_v2.html` to Supabase Storage bucket `aura-public`:
```bash
supabase storage cp AuraRelease_v2.html ss:///aura-public/AuraRelease_v2.html
```

Update `RELEASE_URL` in `src/views/Release.jsx` with the public URL.

---

## MCP Connector — Sloane & August setup (one-time per machine)

### Step 1: Install Claude Desktop
Download at https://claude.ai/download

### Step 2: Get service role key
Supabase Dashboard → Project Settings → API → service_role key (keep secret)

### Step 3: Configure Claude Desktop
Open `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS)
or `%APPDATA%\Claude\claude_desktop_config.json` (Windows)

```json
{
  "mcpServers": {
    "supabase-nmc": {
      "command": "npx",
      "args": [
        "-y",
        "@supabase/mcp-server-supabase@latest",
        "--supabase-url", "https://vpqglsjocmqrsgsmetip.supabase.co",
        "--service-role-key", "YOUR_SERVICE_ROLE_KEY_HERE"
      ]
    }
  }
}
```

### Step 4: Restart Claude Desktop
The Supabase tool appears in Claude Desktop's tool list. Sloane can now query, insert, and update any table in plain English.

Example queries Sloane can run immediately:
- "Find all Tier 1 contacts below 20°C with no research entry"
- "Show me contacts with an active outreach window"
- "Write a news_trigger research entry for [contact name] about [topic]"
- "What does Charles's dashboard look like right now?"

**Security:** service role key bypasses RLS. Only install on trusted machines (Charles, Sloane, August).

---

## Supabase webhooks to disable

In Supabase Dashboard → Database → Webhooks:
- Disable any webhook pointing to `super-action` (function preserved, webhook removed)
- Ensure `send-release-pdf` webhook fires on `model_releases` INSERT only

---

## Views

| Route | View | Purpose |
|---|---|---|
| `/#/dashboard` | Dashboard | Charles's action queue — ACT_NOW, follow-ups, relationship checks |
| `/#/contacts` | Contacts | Full contact list with search and tier/status filters |
| `/#/contact/:id` | Contact | Detail, comm buttons, return prompt, notes thread, pipeline, edit |
| `/#/capture` | Capture | AuraLens camera capture — Tesseract + Claude Haiku |
| `/#/release` | Release | AuraRelease v2 embedded (iframe — full port next sprint) |
| `/#/research` | Research | Sloane + August research queue and entry writing |

---

## Next sprints

1. Full Release.jsx port (eliminate iframe)
2. Push notifications — VAPID keys + Web Push API
3. Gmail API webhook → auto-log `email_received` events
4. Google Calendar API webhook → pre-meeting briefs
5. Bulk import pipeline for phone/email scrape
