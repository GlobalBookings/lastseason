import {
  FANTASY_PASS,
  fantasyCheckoutForm,
  fantasyCheckoutIdempotencyKey,
  fantasyPassFulfillment,
  verifyStripeSignature,
} from "./utils/stripe.js";

const SCORE_LEAGUES = {
  "premier-league": { id: "4328", name: "Premier League", maxRound: 38 },
  championship: { id: "4329", name: "Championship", maxRound: 46 },
  "la-liga": { id: "4335", name: "La Liga", maxRound: 38 },
  bundesliga: { id: "4331", name: "Bundesliga", maxRound: 34 },
  "serie-a": { id: "4332", name: "Serie A", maxRound: 38 },
  "ligue-1": { id: "4334", name: "Ligue 1", maxRound: 34 },
  "scottish-premiership": { id: "4330", name: "Scottish Premiership", maxRound: 38 },
};

const SCORE_SOURCE = "https://www.thesportsdb.com/api/v1/json/123";
const RESEND_API = "https://api.resend.com";
const RESEND_FROM = "Last Season <briefing@lastseason.co.uk>";
const RESEND_REPLY_TO = "jack@lastseason.co.uk";
const DAILY_REPORT_FROM = "Last Season Reports <briefing@lastseason.co.uk>";
const DEFAULT_DAILY_REPORT_RECIPIENT = "jack@spiresdigital.com";
const RESEND_TOPICS = {
  briefing: "7656cc08-ff15-4060-aec5-861a35e64eff",
  supporter: "60b0331e-8471-496c-9205-1d936493295a",
};
const FANTASY_SESSION_COOKIE = "ls_fantasy_session";
const FANTASY_SESSION_SECONDS = 60 * 60 * 24 * 30;
const FANTASY_PRO_EXPIRES = "2027-06-30T23:59:59.000Z";
const STRIPE_WEBHOOK_MAX_BYTES = 256 * 1024;
const ANALYTICS_EVENT_NAMES = new Set([
  "page_view",
  "fantasy_account_created",
  "fantasy_account_link_requested",
  "fantasy_content_depth",
  "fantasy_internal_click",
  "fantasy_league_name_generate",
  "fantasy_league_name_save",
  "fantasy_league_name_share",
  "fantasy_mini_league_copy",
  "fantasy_mini_league_generate",
  "fantasy_mini_league_report",
  "fantasy_name_copy",
  "fantasy_name_generate",
  "fantasy_name_save",
  "fantasy_name_share",
  "fantasy_name_vote",
  "fantasy_page_share",
  "fantasy_plan_save",
  "fantasy_plan_sync",
  "fantasy_pro_checkout_start",
  "fantasy_pro_cta_click",
  "fantasy_reminder_download",
  "fantasy_return_hub_view",
  "fantasy_squad_diagnosed",
  "fantasy_squad_download",
  "fantasy_squad_generate",
  "fantasy_squad_share",
  "fantasy_tool_complete",
  "newsletter_signup",
  "retailer_click",
]);
const ANALYTICS_PARAMETER_NAMES = new Set([
  "account_tier",
  "affiliate_club",
  "affiliate_context",
  "affiliate_partner",
  "affiliate_placement",
  "club",
  "commerce_context",
  "completion_type",
  "control_id",
  "destination",
  "destination_host",
  "destination_path",
  "managers",
  "minutes_flags",
  "percent_scrolled",
  "personalised",
  "plan_has_squad",
  "players",
  "price",
  "reminder",
  "retailer",
  "score",
  "season",
  "source",
  "style",
  "supporter_interest",
  "tone",
  "week",
]);

export function cleanEvent(event, maxRound = 50) {
  if (!event) return null;
  const rawRound = Number(event.intRound);
  const round = Number.isInteger(rawRound) && rawRound >= 1 && rawRound <= maxRound
    ? rawRound
    : null;
  return {
    id: event.idEvent,
    home: event.strHomeTeam,
    away: event.strAwayTeam,
    homeScore: event.intHomeScore === null ? null : Number(event.intHomeScore),
    awayScore: event.intAwayScore === null ? null : Number(event.intAwayScore),
    date: event.dateEvent,
    timestamp: event.strTimestamp || `${event.dateEvent}T${event.strTime || "00:00:00"}`,
    status: event.strStatus,
    round,
    venue: event.strVenue || null,
    season: event.strSeason || null,
  };
}

async function readEvents(path, leagueId) {
  const response = await fetch(`${SCORE_SOURCE}/${path}.php?id=${leagueId}`, {
    cf: { cacheEverything: true, cacheTtl: 900 },
    headers: { "User-Agent": "lastseason.co.uk scores/1.0" },
  });
  if (!response.ok) throw new Error(`Scores provider returned ${response.status}`);
  const payload = await response.json();
  return Array.isArray(payload.events) ? payload.events : [];
}

function json(payload, status = 200, options = {}) {
  const { private: isPrivate = false, headers = {} } = options;
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": isPrivate || status !== 200
        ? "no-store"
        : "public, max-age=120, s-maxage=900, stale-while-revalidate=86400",
      "access-control-allow-origin": "https://lastseason.co.uk",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
}

function cleanNickname(value) {
  return String(value || "Archive fan").replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 24) || "Archive fan";
}

function cleanShortText(value, max = 80) {
  return String(value || "").replace(/[^\p{L}\p{N} '&().,_-]/gu, "").trim().slice(0, max);
}

function cleanEmail(value) {
  const email = String(value || "").trim().toLowerCase().slice(0, 254);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : "";
}

function cleanPagePath(value) {
  const path = String(value || "").trim().slice(0, 240);
  return path.startsWith("/") && !/[\s<>"'\\]/.test(path) ? path : "/";
}

function datePartsInTimeZone(value, timeZone = "Europe/London") {
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(value);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}

export function reportDateInLondon(value = new Date()) {
  const parts = datePartsInTimeZone(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function shiftIsoDate(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

function londonMidnightUtc(date) {
  const [year, month, day] = date.split("-").map(Number);
  const desired = Date.UTC(year, month - 1, day);
  let guess = desired;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const formatted = new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
      minute: "2-digit",
      month: "2-digit",
      second: "2-digit",
      timeZone: "Europe/London",
      year: "numeric",
    }).formatToParts(new Date(guess));
    const parts = Object.fromEntries(
      formatted.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]),
    );
    const represented = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour === 24 ? 0 : parts.hour,
      parts.minute,
      parts.second,
    );
    guess += desired - represented;
  }
  return new Date(guess).toISOString();
}

export function utcBoundsForLondonDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid report date");
  return {
    start: londonMidnightUtc(date),
    end: londonMidnightUtc(shiftIsoDate(date, 1)),
  };
}

export function safeOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  let requestOrigin;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }
  return origin === requestOrigin
    || (requestOrigin === "https://lastseason.co.uk" && origin === "https://www.lastseason.co.uk")
    || (requestOrigin === "https://www.lastseason.co.uk" && origin === "https://lastseason.co.uk");
}

function parseCookies(request) {
  return Object.fromEntries(
    String(request.headers.get("cookie") || "")
      .split(";")
      .map((entry) => entry.trim().split("="))
      .filter(([key]) => key)
      .map(([key, ...value]) => [key, decodeURIComponent(value.join("="))]),
  );
}

function randomToken(bytes = 32) {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function privateJson(payload, status = 200, headers = {}) {
  return json(payload, status, { private: true, headers });
}

function redirect(location, status = 303, headers = {}) {
  return new Response(null, {
    status,
    headers: {
      location,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      ...headers,
    },
  });
}

function sessionCookie(token) {
  return `${FANTASY_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${FANTASY_SESSION_SECONDS}`;
}

function clearSessionCookie() {
  return `${FANTASY_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function activeTier(user) {
  if (user?.tier === "pro" && user.pro_expires_at && Date.parse(user.pro_expires_at) > Date.now()) return "pro";
  return "free";
}

async function sessionUser(request, env) {
  if (!env.COMMUNITY_DB) return null;
  const token = parseCookies(request)[FANTASY_SESSION_COOKIE];
  if (!token || token.length < 32 || token.length > 128) return null;
  const tokenHash = await sha256(token);
  const user = await env.COMMUNITY_DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.tier, u.pro_expires_at,
            u.stripe_customer_id, u.created_at
     FROM fantasy_sessions s
     JOIN fantasy_users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now')
     LIMIT 1`,
  ).bind(tokenHash).first();
  if (!user) return null;
  env.COMMUNITY_DB.prepare(
    "UPDATE fantasy_sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE token_hash = ?",
  ).bind(tokenHash).run().catch(() => {});
  return { ...user, tier: activeTier(user), sessionTokenHash: tokenHash };
}

function emailHtml({
  preheader,
  eyebrow,
  title,
  intro,
  sections,
  buttonLabel,
  buttonUrl,
  footnote,
  showFallbackUrl = false,
}) {
  const escape = (value) => String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const safeUrl = escape(buttonUrl);
  const sectionHtml = sections.map((section) => `
    <tr><td style="padding:0 0 12px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;background:#eef4ef;border:1px solid #d2ded6;border-left:4px solid #397a51;border-radius:0 10px 10px 0">
        <tr><td style="padding:15px 16px">
          <div style="color:#236b42;font-size:11px;line-height:1.3;font-weight:800;letter-spacing:.09em;text-transform:uppercase">${escape(section.label)}</div>
          <div style="margin-top:4px;color:#12251d;font-size:17px;line-height:1.35;font-weight:800">${escape(section.title)}</div>
          <div style="margin-top:5px;color:#34484f;font-size:15px;line-height:1.6">${escape(section.copy)}</div>
        </td></tr>
      </table>
    </td></tr>`).join("");
  const fallbackUrl = showFallbackUrl
    ? `<p style="margin:22px 0 0;color:#53646a;font-size:12px;line-height:1.6">If the button does not open, copy this address into your browser:<br><a href="${safeUrl}" style="color:#174f31;word-break:break-all">${safeUrl}</a></p>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#edf1ed;color:#12251d;font-family:Arial,Helvetica,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escape(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#edf1ed">
    <tr><td align="center" style="padding:32px 14px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:620px;border-collapse:separate">
        <tr><td style="padding:28px 30px;background:#09141d;border-radius:18px 18px 0 0">
          <div style="color:#b7ff5a;font-size:12px;line-height:1.3;font-weight:800;letter-spacing:.12em;text-transform:uppercase">${escape(eyebrow)}</div>
          <h1 style="margin:10px 0 0;color:#fff;font-size:32px;line-height:1.12;letter-spacing:-.035em">${escape(title)}</h1>
        </td></tr>
        <tr><td style="padding:30px;background:#fff;border:1px solid #cbd8d0;border-top:0;border-radius:0 0 18px 18px">
          <p style="margin:0 0 22px;color:#263b42;font-size:17px;line-height:1.7">${escape(intro)}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate">${sectionHtml}</table>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:12px"><tr><td style="border-radius:10px;background:#b7ff5a">
            <a href="${safeUrl}" style="display:inline-block;padding:14px 20px;color:#09141d;font-size:15px;font-weight:800;text-decoration:none">${escape(buttonLabel)}</a>
          </td></tr></table>
          ${fallbackUrl}
          <p style="margin:24px 0 0;padding-top:20px;border-top:1px solid #dce4df;color:#53646a;font-size:13px;line-height:1.65">${escape(footnote)}</p>
          <p style="margin:10px 0 0;color:#66757a;font-size:12px;line-height:1.6">Last Season is an independent football archive and fantasy planning helper.<br><a href="https://lastseason.co.uk/privacy/" style="color:#315d42">Privacy</a> · <a href="https://lastseason.co.uk/terms/" style="color:#315d42">Terms</a> · Questions? Reply to this email.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

function magicLinkEmail(email, verifyUrl) {
  return {
    from: RESEND_FROM,
    to: [email],
    reply_to: RESEND_REPLY_TO,
    subject: "Your Last Season sign-in link — expires in 15 minutes",
    text: `Sign in to your Last Season fantasy plan\n\nOpen this private link:\n${verifyUrl}\n\nWhat happens next:\n- The link signs you in without a password.\n- It works once and expires after 15 minutes.\n- Your existing browser plan can then sync to your account.\n\nThis email does not subscribe you to marketing. If you did not request it, ignore it; nothing will change.\n\nQuestions? Reply to this email.\nLast Season — independent fantasy planning`,
    html: emailHtml({
      preheader: "Open your private sign-in link within 15 minutes.",
      eyebrow: "Last Season Fantasy · secure sign in",
      title: "Your private sign-in link",
      intro: "Use the button below to open your saved squad, watchlist and decision desk. You do not need a password and we never ask for your official fantasy-game login.",
      sections: [
        { label: "Security", title: "One link, one use", copy: "This link expires after 15 minutes and stops working as soon as it has been opened successfully." },
        { label: "Your plan", title: "Your browser work is preserved", copy: "After sign-in, the plan already saved on this device can sync securely to your Last Season account." },
      ],
      buttonLabel: "Sign in to my fantasy plan",
      buttonUrl: verifyUrl,
      footnote: "You received this because someone entered this email address on the Last Season sign-in page. This is a functional account email, not a newsletter subscription. If it was not you, ignore it and nothing will change.",
      showFallbackUrl: true,
    }),
  };
}

async function resendRequest(env, path, options = {}) {
  if (!env.RESEND_API_KEY) return { ok: false, status: 0, data: null };
  try {
    const response = await fetch(`${RESEND_API}${path}`, {
      ...options,
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        "content-type": "application/json",
        ...(options.headers || {}),
      },
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    console.error("Resend request failed", path, error);
    return { ok: false, status: 0, data: null };
  }
}

function welcomeEmail(email, briefing, supporter) {
  const chosen = [
    briefing ? "Fantasy gameweek briefing" : "",
    supporter ? "Founding Pro season-pass updates" : "",
  ].filter(Boolean);
  const choiceText = chosen.length > 1 ? `${chosen[0]} and ${chosen[1]}` : chosen[0];
  const cadenceText = briefing
    ? "We plan one concise briefing near active deadlines. It will focus on meaningful changes, fixture swings, minutes or role concerns, and the next decision worth making."
    : "We will only email when there is a meaningful update about the £19 founding season pass.";
  return {
    from: RESEND_FROM,
    to: [email],
    reply_to: RESEND_REPLY_TO,
    subject: briefing ? "Welcome to the Last Season fantasy briefing" : "Your Last Season Pro update preference is saved",
    text: `Your Last Season email choices are saved\n\nYou chose: ${choiceText}.\n\nWhat to expect:\n${cadenceText}\n\nOur promise:\n- Sponsorship never changes a recommendation.\n- We separate confirmed information from watch items.\n- We do not sell your email address.\n- Every marketing email includes unsubscribe and preference links.\n\nOpen this week's planner:\nhttps://lastseason.co.uk/fantasy-football/this-week/\n\nQuestions? Reply to this email.\nLast Season — independent football history and fantasy planning`,
    html: emailHtml({
      preheader: `Your choices are saved: ${choiceText}.`,
      eyebrow: "Last Season · email preferences",
      title: "Your choices are saved",
      intro: `You chose: ${choiceText}. ${cadenceText}`,
      sections: [
        { label: "What arrives", title: briefing ? "A five-minute decision brief" : "Only meaningful Pro news", copy: briefing ? "Confirmed changes, useful fixture context, role or minutes concerns, and a transparent captain or transfer question." : "We will tell you when founding checkout opens or when a material part of the offer changes." },
        { label: "Editorial promise", title: "Independent recommendations", copy: "Sponsorship never changes a player ranking, captain choice or transfer suggestion, and uncertainty is labelled rather than hidden." },
        { label: "Your control", title: "Change your mind at any time", copy: "Every marketing email includes clear unsubscribe and preference-management links. We do not sell your address." },
      ],
      buttonLabel: "Open this week's planner",
      buttonUrl: "https://lastseason.co.uk/fantasy-football/this-week/",
      footnote: "You received this confirmation because this address was submitted on the Last Season fantasy briefing page. Your email choices are separate from your fantasy account and can be changed from any future briefing.",
    }),
  };
}

async function syncResendContact(env, email, briefing, supporter, sendWelcome) {
  if (!env.RESEND_API_KEY) return false;
  const topics = [
    { id: RESEND_TOPICS.briefing, subscription: briefing ? "opt_in" : "opt_out" },
    { id: RESEND_TOPICS.supporter, subscription: supporter ? "opt_in" : "opt_out" },
  ];
  let contact = await resendRequest(env, "/contacts", {
    method: "POST",
    body: JSON.stringify({ email, unsubscribed: false, topics }),
  });

  if (!contact.ok && [409, 422].includes(contact.status)) {
    contact = await resendRequest(env, `/contacts/${encodeURIComponent(email)}`, {
      method: "PATCH",
      body: JSON.stringify({ unsubscribed: false }),
    });
    if (contact.ok) {
      const topicUpdate = await resendRequest(env, `/contacts/${encodeURIComponent(email)}/topics`, {
        method: "PATCH",
        body: JSON.stringify({ topics }),
      });
      if (!topicUpdate.ok) console.error("Resend topic update failed", topicUpdate.status, topicUpdate.data);
    }
  }

  if (!contact.ok) {
    console.error("Resend contact sync failed", contact.status, contact.data);
    return false;
  }

  if (briefing && env.RESEND_BRIEFING_SEGMENT_ID) {
    const segment = await resendRequest(
      env,
      `/contacts/${encodeURIComponent(email)}/segments/${encodeURIComponent(env.RESEND_BRIEFING_SEGMENT_ID)}`,
      { method: "POST" },
    );
    if (!segment.ok && segment.status !== 409) {
      console.error("Resend briefing segment sync failed", segment.status, segment.data);
    }
  }

  if (sendWelcome) {
    const sent = await resendRequest(env, "/emails", {
      method: "POST",
      body: JSON.stringify(welcomeEmail(email, briefing, supporter)),
    });
    if (!sent.ok) console.error("Resend welcome email failed", sent.status, sent.data);
  }
  return true;
}

function sanitiseAnalyticsParameters(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const clean = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!ANALYTICS_PARAMETER_NAMES.has(key)) continue;
    if (!["string", "number", "boolean"].includes(typeof raw)) continue;
    clean[key] = cleanShortText(String(raw), 120);
  }
  return clean;
}

async function writeAnalyticsEvent(request, env) {
  if (!env.COMMUNITY_DB) return new Response(null, { status: 204 });
  if (!safeOrigin(request)) return privateJson({ error: "Invalid request origin." }, 403);
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > 8192) return privateJson({ error: "Payload too large." }, 413);
  let body;
  try { body = await request.json(); } catch { return privateJson({ error: "Invalid JSON" }, 400); }
  const eventId = String(body.eventId || "");
  const eventName = String(body.eventName || "");
  const visitorId = String(body.visitorId || "");
  if (
    !/^[a-zA-Z0-9-]{16,64}$/.test(eventId)
    || !/^[a-zA-Z0-9-]{16,64}$/.test(visitorId)
    || !ANALYTICS_EVENT_NAMES.has(eventName)
  ) {
    return privateJson({ error: "Invalid analytics event." }, 400);
  }
  const eventDate = reportDateInLondon();
  const recent = await env.COMMUNITY_DB.prepare(
    "SELECT COUNT(*) AS total FROM analytics_events WHERE event_date = ? AND visitor_id = ?",
  ).bind(eventDate, visitorId).first();
  if (Number(recent?.total || 0) >= 1000) return new Response(null, { status: 204 });
  await env.COMMUNITY_DB.prepare(
    `INSERT OR IGNORE INTO analytics_events (
       id, event_date, event_name, visitor_id, page_path, params_json
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(
    eventId,
    eventDate,
    eventName,
    visitorId,
    cleanPagePath(body.pagePath),
    JSON.stringify(sanitiseAnalyticsParameters(body.parameters)),
  ).run();
  return new Response(null, {
    status: 204,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function reportNumber(value) {
  return Number(value || 0);
}

function escapeReportHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function reportDisplayDate(date) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/London",
    year: "numeric",
  }).format(new Date(`${date}T12:00:00Z`));
}

function reportDisplayRange(report) {
  const startDate = report.startDate || report.date;
  const endDate = report.endDate || report.date;
  if (startDate === endDate) return reportDisplayDate(endDate);
  const start = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/London",
  }).format(new Date(`${startDate}T12:00:00Z`));
  return `${start}–${reportDisplayDate(endDate)}`;
}

export async function readReportRange(env, startDate, endDate = startDate) {
  if (!env.COMMUNITY_DB) throw new Error("Daily reporting database is unavailable");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
    throw new Error("Invalid report range");
  }
  const start = utcBoundsForLondonDate(startDate).start;
  const end = utcBoundsForLondonDate(endDate).end;
  const [activity, topPages, affiliatePartners, accounts, proSnapshot] = await Promise.all([
    env.COMMUNITY_DB.prepare(
      `SELECT
         COUNT(DISTINCT CASE WHEN event_name = 'page_view' THEN visitor_id END) AS visitors,
         SUM(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS page_views,
         COUNT(DISTINCT CASE WHEN event_name IN (
           'fantasy_name_generate', 'fantasy_name_copy', 'fantasy_name_save',
           'fantasy_name_share', 'fantasy_name_vote', 'fantasy_league_name_generate',
           'fantasy_league_name_save', 'fantasy_league_name_share'
         ) THEN visitor_id END) AS name_users,
         SUM(CASE WHEN event_name IN (
           'fantasy_name_generate', 'fantasy_name_copy', 'fantasy_name_save',
           'fantasy_name_share', 'fantasy_name_vote', 'fantasy_league_name_generate',
           'fantasy_league_name_save', 'fantasy_league_name_share'
         ) THEN 1 ELSE 0 END) AS name_actions,
         COUNT(DISTINCT CASE WHEN event_name IN (
           'fantasy_squad_generate', 'fantasy_squad_share', 'fantasy_squad_download',
           'fantasy_squad_diagnosed', 'fantasy_plan_save', 'fantasy_plan_sync',
           'fantasy_mini_league_generate', 'fantasy_mini_league_copy',
           'fantasy_mini_league_report'
         ) THEN visitor_id END) AS team_users,
         SUM(CASE WHEN event_name IN (
           'fantasy_squad_generate', 'fantasy_squad_share', 'fantasy_squad_download',
           'fantasy_squad_diagnosed', 'fantasy_plan_save', 'fantasy_plan_sync',
           'fantasy_mini_league_generate', 'fantasy_mini_league_copy',
           'fantasy_mini_league_report'
         ) THEN 1 ELSE 0 END) AS team_actions,
         SUM(CASE WHEN event_name = 'retailer_click' THEN 1 ELSE 0 END) AS affiliate_clicks,
         COUNT(DISTINCT CASE
           WHEN event_name = 'page_view' AND page_path = '/fantasy-football/pro/'
           THEN visitor_id END) AS pro_page_users,
         SUM(CASE WHEN event_name = 'fantasy_pro_cta_click' THEN 1 ELSE 0 END) AS pro_clicks,
         SUM(CASE WHEN event_name = 'fantasy_pro_checkout_start' THEN 1 ELSE 0 END) AS checkout_starts
       FROM analytics_events
       WHERE event_date >= ? AND event_date <= ?`,
    ).bind(startDate, endDate).first(),
    env.COMMUNITY_DB.prepare(
      `SELECT page_path, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS users
       FROM analytics_events
       WHERE event_date >= ? AND event_date <= ? AND event_name = 'page_view'
       GROUP BY page_path
       ORDER BY views DESC, page_path ASC
       LIMIT 7`,
    ).bind(startDate, endDate).all(),
    env.COMMUNITY_DB.prepare(
      `SELECT
         COALESCE(NULLIF(json_extract(params_json, '$.affiliate_partner'), ''), 'unknown') AS partner,
         COUNT(*) AS clicks
       FROM analytics_events
       WHERE event_date >= ? AND event_date <= ? AND event_name = 'retailer_click'
       GROUP BY partner
       ORDER BY clicks DESC, partner ASC
       LIMIT 7`,
    ).bind(startDate, endDate).all(),
    env.COMMUNITY_DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM fantasy_users
          WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)) AS new_accounts,
         (SELECT COUNT(*) FROM fantasy_magic_links
          WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)) AS sign_in_requests,
         (SELECT COUNT(*) FROM fantasy_plans
          WHERE datetime(updated_at) >= datetime(?) AND datetime(updated_at) < datetime(?)) AS plans_updated,
         (SELECT COUNT(*) FROM fantasy_interests
          WHERE datetime(consent_at) >= datetime(?) AND datetime(consent_at) < datetime(?)) AS newsletter_signups,
         (SELECT COUNT(*) FROM fantasy_billing_events
          WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)) AS pro_sales,
         (SELECT COALESCE(SUM(amount_total), 0) FROM fantasy_billing_events
          WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)) AS revenue_pence`,
    ).bind(
      start, end,
      start, end,
      start, end,
      start, end,
      start, end,
      start, end,
    ).first(),
    env.COMMUNITY_DB.prepare(
      `SELECT
         COUNT(*) AS registered_users,
         SUM(CASE WHEN tier = 'pro' AND datetime(pro_expires_at) > datetime('now') THEN 1 ELSE 0 END) AS active_pro_users
       FROM fantasy_users`,
    ).first(),
  ]);
  return {
    date: endDate,
    startDate,
    endDate,
    activity: {
      visitors: reportNumber(activity?.visitors),
      pageViews: reportNumber(activity?.page_views),
      nameUsers: reportNumber(activity?.name_users),
      nameActions: reportNumber(activity?.name_actions),
      teamUsers: reportNumber(activity?.team_users),
      teamActions: reportNumber(activity?.team_actions),
      affiliateClicks: reportNumber(activity?.affiliate_clicks),
      proPageUsers: reportNumber(activity?.pro_page_users),
      proClicks: reportNumber(activity?.pro_clicks),
      checkoutStarts: reportNumber(activity?.checkout_starts),
    },
    accounts: {
      newAccounts: reportNumber(accounts?.new_accounts),
      signInRequests: reportNumber(accounts?.sign_in_requests),
      plansUpdated: reportNumber(accounts?.plans_updated),
      newsletterSignups: reportNumber(accounts?.newsletter_signups),
      proSales: reportNumber(accounts?.pro_sales),
      revenuePence: reportNumber(accounts?.revenue_pence),
      registeredUsers: reportNumber(proSnapshot?.registered_users),
      activeProUsers: reportNumber(proSnapshot?.active_pro_users),
    },
    topPages: topPages?.results || [],
    affiliatePartners: affiliatePartners?.results || [],
  };
}

export async function readDailyReport(env, reportDate) {
  return readReportRange(env, reportDate, reportDate);
}

export async function readDailyReportBundle(env, reportDate) {
  const trailingStartDate = shiftIsoDate(reportDate, -6);
  const [day, trailing7] = await Promise.all([
    readDailyReport(env, reportDate),
    readReportRange(env, trailingStartDate, reportDate),
  ]);
  return { day, trailing7 };
}

function reportMetric(label, value, note) {
  return `<td width="50%" style="padding:6px">
    <div style="min-height:108px;padding:17px;background:#f4f8f4;border:1px solid #d8e3da;border-top:4px solid #397a51;border-radius:12px">
      <div style="color:#397a51;font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase">${escapeReportHtml(label)}</div>
      <div style="margin-top:6px;color:#09141d;font-size:32px;line-height:1;font-weight:900;letter-spacing:-.04em">${escapeReportHtml(value)}</div>
      <div style="margin-top:7px;color:#53646a;font-size:12px;line-height:1.45">${escapeReportHtml(note)}</div>
    </div>
  </td>`;
}

function reportRows(rows, emptyText, mapper) {
  if (!rows.length) return `<tr><td colspan="2" style="padding:13px 14px;background:#f6f8f6;border-radius:9px;color:#66757a;font-size:13px">${escapeReportHtml(emptyText)}</td></tr>`;
  return rows.map((row) => {
    const [label, value] = mapper(row);
    return `<tr>
      <td style="padding:10px 0;border-bottom:1px solid #e1e7e3;color:#263b42;font-size:13px;line-height:1.45">${escapeReportHtml(label)}</td>
      <td align="right" style="padding:10px 0 10px 12px;border-bottom:1px solid #e1e7e3;color:#09141d;font-size:13px;line-height:1.45;font-weight:800;white-space:nowrap">${escapeReportHtml(value)}</td>
    </tr>`;
  }).join("");
}

function reportTitleCase(value) {
  return String(value || "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function reportPageLabel(path) {
  const cleanPath = cleanPagePath(path);
  const segments = cleanPath.split("/").filter(Boolean);
  if (segments[0] === "fantasy-football" && segments[1] === "team-names" && segments[2]) {
    return `${reportTitleCase(segments[2])} fantasy team names`;
  }
  const known = {
    "/": "Homepage",
    "/fantasy-football/": "Fantasy football hub",
    "/fantasy-football/pro/": "Fantasy Pro",
    "/fantasy-football/squad-builder/": "Fantasy squad builder",
    "/fantasy-football/team-name-generator/": "Fantasy team-name generator",
  };
  return known[cleanPath] || reportTitleCase(segments.at(-1) || "Homepage");
}

function dailyReportInsight(report) {
  const { activity, accounts } = report;
  if (!activity.visitors) {
    return {
      eyebrow: "Quiet day",
      title: "No consented traffic was recorded",
      copy: "Account, signup and revenue totals are still included below. Check GA4 before treating this as zero total traffic.",
    };
  }
  if (accounts.proSales > 0) {
    return {
      eyebrow: "Commercial win",
      title: `${accounts.proSales} Pro sale${accounts.proSales === 1 ? "" : "s"} landed`,
      copy: `${activity.proClicks} Pro click${activity.proClicks === 1 ? "" : "s"} produced ${accounts.proSales} completed purchase${accounts.proSales === 1 ? "" : "s"}. Review the winning landing path and repeat it.`,
    };
  }
  if (activity.nameUsers > 0 && activity.proClicks === 0) {
    return {
      eyebrow: "Yesterday’s clearest signal",
      title: "Fantasy names are winning attention",
      copy: `${activity.nameUsers} people used the name tools, but nobody clicked towards Pro. The next opportunity is a better contextual bridge from names into the free planner and Pro.`,
    };
  }
  if (activity.proClicks > 0 && !activity.checkoutStarts) {
    return {
      eyebrow: "Funnel watch",
      title: "People showed Pro intent but did not reach checkout",
      copy: `${activity.proClicks} Pro clicks produced no checkout start. Check the account requirement, offer clarity and CTA hand-off.`,
    };
  }
  return {
    eyebrow: "Daily signal",
    title: `${activity.visitors} consented visitor${activity.visitors === 1 ? "" : "s"} reached Last Season`,
    copy: `${activity.nameUsers} used name tools, ${activity.teamUsers} planned teams and ${activity.proClicks} clicked towards Pro.`,
  };
}

function reportFunnelStep(label, value, highlight = false) {
  return `<td align="center" style="padding:11px 5px;background:${highlight ? "#b7ff5a" : "#14252d"};border-right:1px solid #2b3d43">
    <div style="color:${highlight ? "#09141d" : "#b7ff5a"};font-size:21px;line-height:1;font-weight:900">${escapeReportHtml(value)}</div>
    <div style="margin-top:5px;color:${highlight ? "#25402f" : "#bed0c7"};font-size:9px;font-weight:800;letter-spacing:.07em;text-transform:uppercase">${escapeReportHtml(label)}</div>
  </td>`;
}

export function dailyReportEmail(report, recipient = DEFAULT_DAILY_REPORT_RECIPIENT, options = {}) {
  const day = report.day || report;
  const trailing7 = report.trailing7 || report;
  const { activity, accounts } = day;
  const isTest = options.test === true;
  const dateLabel = reportDisplayDate(day.date);
  const rangeLabel = reportDisplayRange(trailing7);
  const dailyRevenue = `£${(accounts.revenuePence / 100).toFixed(2)}`;
  const weeklyRevenue = `£${(trailing7.accounts.revenuePence / 100).toFixed(2)}`;
  const insight = dailyReportInsight(day);
  const dailyTopPages = reportRows(
    day.topPages,
    "No consented page views were recorded.",
    (row) => [reportPageLabel(row.page_path), `${reportNumber(row.users)} users · ${reportNumber(row.views)} views`],
  );
  const dailyPartners = reportRows(
    day.affiliatePartners,
    "No affiliate exits were recorded.",
    (row) => [reportTitleCase(row.partner), `${reportNumber(row.clicks)} clicks`],
  );
  const weeklyTopPages = reportRows(
    trailing7.topPages,
    "No consented page views were recorded across the seven-day period.",
    (row) => [reportPageLabel(row.page_path), `${reportNumber(row.users)} users · ${reportNumber(row.views)} views`],
  );
  const weeklyPartners = reportRows(
    trailing7.affiliatePartners,
    "No affiliate exits were recorded across the seven-day period.",
    (row) => [reportTitleCase(row.partner), `${reportNumber(row.clicks)} clicks`],
  );
  const subjectPrefix = isTest ? "[TEST] " : "";
  const subject = `${subjectPrefix}Last Season: ${activity.visitors} users yesterday · ${trailing7.activity.visitors} over 7 days — ${dateLabel}`;
  const text = `${isTest ? "TEST EMAIL — " : ""}Last Season performance report

YESTERDAY — ${dateLabel}

Audience
- ${activity.visitors} consented users
- ${activity.pageViews} page views

Fantasy tools
- ${activity.nameUsers} name planners / ${activity.nameActions} name actions
- ${activity.teamUsers} team planners / ${activity.teamActions} team actions

Commercial funnel
- ${activity.affiliateClicks} affiliate clicks
- ${activity.proPageUsers} Pro page visitors
- ${activity.proClicks} Pro CTA clicks
- ${activity.checkoutStarts} checkout starts
- ${accounts.proSales} Pro sales / ${dailyRevenue} revenue

Accounts
- ${accounts.newAccounts} new accounts
- ${accounts.signInRequests} sign-in requests
- ${accounts.plansUpdated} account plans updated
- ${accounts.newsletterSignups} newsletter signups
- ${accounts.registeredUsers} registered users total
- ${accounts.activeProUsers} active Pro users total

TRAILING 7 DAYS — ${rangeLabel}

Audience
- ${trailing7.activity.visitors} consented users
- ${trailing7.activity.pageViews} page views

Fantasy tools
- ${trailing7.activity.nameUsers} name planners / ${trailing7.activity.nameActions} name actions
- ${trailing7.activity.teamUsers} team planners / ${trailing7.activity.teamActions} team actions

Commercial funnel
- ${trailing7.activity.affiliateClicks} affiliate clicks
- ${trailing7.activity.proPageUsers} Pro page visitors
- ${trailing7.activity.proClicks} Pro CTA clicks
- ${trailing7.activity.checkoutStarts} checkout starts
- ${trailing7.accounts.proSales} Pro sales / ${weeklyRevenue} revenue

Accounts over 7 days
- ${trailing7.accounts.newAccounts} new accounts
- ${trailing7.accounts.signInRequests} sign-in requests
- ${trailing7.accounts.plansUpdated} account plans updated
- ${trailing7.accounts.newsletterSignups} newsletter signups

The audience and interaction figures include only visitors who allowed analytics. Account, signup and payment figures come from the production database.

Open GA4: https://analytics.google.com/analytics/web/#/p531571688/reports/intelligenthome
Open Last Season: https://lastseason.co.uk/
`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#edf1ed;color:#12251d;font-family:Arial,Helvetica,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${activity.visitors} users yesterday and ${trailing7.activity.visitors} over the trailing seven days.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf1ed;border-collapse:collapse">
    <tr><td align="center" style="padding:28px 12px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:680px;border-collapse:separate">
        ${isTest ? `<tr><td align="center" style="padding:9px 16px;background:#b7ff5a;border-radius:12px 12px 0 0;color:#09141d;font-size:11px;font-weight:900;letter-spacing:.12em;text-transform:uppercase">Test email · scheduled delivery is unaffected</td></tr>` : ""}
        <tr><td style="padding:25px 28px;background:#09141d;${isTest ? "" : "border-radius:18px 18px 0 0"}">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
            <td width="54" valign="middle"><div style="width:42px;height:42px;border-radius:12px;background:#b7ff5a;color:#09141d;font-size:17px;line-height:42px;font-weight:900;text-align:center;letter-spacing:-.04em">LS</div></td>
            <td valign="middle">
              <div style="color:#fff;font-size:19px;line-height:1;font-weight:900;letter-spacing:.06em">LAST SEASON</div>
              <div style="margin-top:6px;color:#87a296;font-size:10px;font-weight:800;letter-spacing:.13em;text-transform:uppercase">Football intelligence · performance pulse</div>
            </td>
            <td align="right" valign="middle"><div style="color:#b7ff5a;font-size:12px;font-weight:800">${escapeReportHtml(dateLabel)}</div></td>
          </tr></table>
          <h1 style="margin:24px 0 0;color:#fff;font-size:34px;line-height:1.08;letter-spacing:-.045em">${activity.visitors} people visited yesterday.<br><span style="color:#b7ff5a">${trailing7.activity.visitors} visited over 7 days.</span></h1>
          <p style="margin:12px 0 0;color:#a9c1b5;font-size:14px;line-height:1.6">Yesterday and your trailing week, covering audience, product use and the commercial funnel.</p>
        </td></tr>
        <tr><td style="padding:0;background:#14252d">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
            ${reportFunnelStep("Visitors", activity.visitors)}
            ${reportFunnelStep("Name users", activity.nameUsers)}
            ${reportFunnelStep("Team users", activity.teamUsers)}
            ${reportFunnelStep("Pro clicks", activity.proClicks)}
            ${reportFunnelStep("Sales", accounts.proSales, accounts.proSales > 0)}
          </tr></table>
        </td></tr>
        <tr><td style="padding:23px 22px 26px;background:#fff;border:1px solid #cbd8d0;border-top:0;border-radius:0 0 18px 18px">
          <div style="margin:0 6px 12px;color:#397a51;font-size:10px;font-weight:900;letter-spacing:.12em;text-transform:uppercase">Yesterday · ${escapeReportHtml(dateLabel)}</div>
          <div style="margin:0 6px 18px;padding:17px 18px;background:#edf5ef;border-left:4px solid #397a51;border-radius:0 11px 11px 0">
            <div style="color:#397a51;font-size:10px;font-weight:900;letter-spacing:.1em;text-transform:uppercase">${escapeReportHtml(insight.eyebrow)}</div>
            <div style="margin-top:5px;color:#12251d;font-size:18px;line-height:1.3;font-weight:900">${escapeReportHtml(insight.title)}</div>
            <div style="margin-top:5px;color:#53646a;font-size:13px;line-height:1.55">${escapeReportHtml(insight.copy)}</div>
          </div>

          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              ${reportMetric("Consented users", activity.visitors, `${activity.pageViews} page views`)}
              ${reportMetric("Name planners", activity.nameUsers, `${activity.nameActions} actions`)}
            </tr>
            <tr>
              ${reportMetric("Team planners", activity.teamUsers, `${activity.teamActions} actions`)}
              ${reportMetric("Affiliate exits", activity.affiliateClicks, "Tracked outbound clicks")}
            </tr>
            <tr>
              ${reportMetric("Pro intent", activity.proClicks, `${activity.proPageUsers} page visitor${activity.proPageUsers === 1 ? "" : "s"} · ${activity.checkoutStarts} checkout start${activity.checkoutStarts === 1 ? "" : "s"}`)}
              ${reportMetric("Sales", accounts.proSales, `${dailyRevenue} collected`)}
            </tr>
          </table>

          <h2 style="margin:24px 6px 8px;color:#12251d;font-size:18px;letter-spacing:-.02em">Accounts & retention</h2>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 6px;width:calc(100% - 12px)">
            ${reportRows([
              ["New accounts", accounts.newAccounts],
              ["Sign-in requests", accounts.signInRequests],
              ["Account plans updated", accounts.plansUpdated],
              ["Newsletter signups", accounts.newsletterSignups],
              ["Registered users total", accounts.registeredUsers],
              ["Active Pro users total", accounts.activeProUsers],
            ], "", (row) => row)}
          </table>

          <h2 style="margin:24px 6px 8px;color:#12251d;font-size:18px;letter-spacing:-.02em">Top pages</h2>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 6px;width:calc(100% - 12px)">${dailyTopPages}</table>

          <h2 style="margin:24px 6px 8px;color:#12251d;font-size:18px;letter-spacing:-.02em">Affiliate partners</h2>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 6px;width:calc(100% - 12px)">${dailyPartners}</table>

          <div style="margin:30px 6px 0;padding-top:26px;border-top:3px solid #09141d">
            <div style="color:#397a51;font-size:10px;font-weight:900;letter-spacing:.12em;text-transform:uppercase">Trailing 7 complete days</div>
            <h2 style="margin:6px 0 4px;color:#09141d;font-size:26px;line-height:1.2;letter-spacing:-.035em">${escapeReportHtml(rangeLabel)}</h2>
            <p style="margin:0 0 16px;color:#66757a;font-size:13px;line-height:1.5">A steadier view of audience behaviour and commercial momentum.</p>
          </div>

          <div style="margin:0 6px 18px;background:#14252d;border-radius:11px;overflow:hidden">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
              ${reportFunnelStep("Visitors", trailing7.activity.visitors)}
              ${reportFunnelStep("Name users", trailing7.activity.nameUsers)}
              ${reportFunnelStep("Team users", trailing7.activity.teamUsers)}
              ${reportFunnelStep("Pro clicks", trailing7.activity.proClicks)}
              ${reportFunnelStep("Sales", trailing7.accounts.proSales, trailing7.accounts.proSales > 0)}
            </tr></table>
          </div>

          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              ${reportMetric("7-day users", trailing7.activity.visitors, `${trailing7.activity.pageViews} page views · ${Math.round(trailing7.activity.visitors / 7)} avg/day`)}
              ${reportMetric("Name planners", trailing7.activity.nameUsers, `${trailing7.activity.nameActions} actions over 7 days`)}
            </tr>
            <tr>
              ${reportMetric("Team planners", trailing7.activity.teamUsers, `${trailing7.activity.teamActions} actions over 7 days`)}
              ${reportMetric("Affiliate exits", trailing7.activity.affiliateClicks, "Tracked outbound clicks")}
            </tr>
            <tr>
              ${reportMetric("Pro intent", trailing7.activity.proClicks, `${trailing7.activity.proPageUsers} page visitors · ${trailing7.activity.checkoutStarts} checkout starts`)}
              ${reportMetric("Sales", trailing7.accounts.proSales, `${weeklyRevenue} collected`)}
            </tr>
          </table>

          <h2 style="margin:24px 6px 8px;color:#12251d;font-size:18px;letter-spacing:-.02em">7-day account activity</h2>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 6px;width:calc(100% - 12px)">
            ${reportRows([
              ["New accounts", trailing7.accounts.newAccounts],
              ["Sign-in requests", trailing7.accounts.signInRequests],
              ["Account plans updated", trailing7.accounts.plansUpdated],
              ["Newsletter signups", trailing7.accounts.newsletterSignups],
              ["Pro sales", trailing7.accounts.proSales],
              ["Revenue", weeklyRevenue],
            ], "", (row) => row)}
          </table>

          <h2 style="margin:24px 6px 8px;color:#12251d;font-size:18px;letter-spacing:-.02em">Top pages over 7 days</h2>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 6px;width:calc(100% - 12px)">${weeklyTopPages}</table>

          <h2 style="margin:24px 6px 8px;color:#12251d;font-size:18px;letter-spacing:-.02em">Affiliate partners over 7 days</h2>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 6px;width:calc(100% - 12px)">${weeklyPartners}</table>

          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:26px 6px 0"><tr>
            <td style="border-radius:9px;background:#b7ff5a"><a href="https://analytics.google.com/analytics/web/#/p531571688/reports/intelligenthome" style="display:inline-block;padding:14px 19px;color:#09141d;font-size:14px;font-weight:900;text-decoration:none">Open full analytics →</a></td>
            <td style="padding-left:14px"><a href="https://lastseason.co.uk/" style="color:#315d42;font-size:14px;font-weight:800;text-decoration:none">Visit site</a></td>
          </tr></table>

          <p style="margin:22px 6px 0;padding-top:18px;border-top:1px solid #dce4df;color:#66757a;font-size:12px;line-height:1.6">Audience and interaction figures include only visitors who allowed analytics. Account, signup and payment figures come from the production database. This operational report was sent only to ${escapeReportHtml(recipient)}.</p>
          <p style="margin:10px 6px 0;color:#8a9891;font-size:10px;letter-spacing:.04em;text-transform:uppercase">Last Season · independent football history and fantasy planning</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  return {
    from: DAILY_REPORT_FROM,
    to: [recipient],
    reply_to: RESEND_REPLY_TO,
    subject,
    text,
    html,
  };
}

export async function sendDailyReport(env, reportDate) {
  const recipient = cleanEmail(env.DAILY_REPORT_RECIPIENT || DEFAULT_DAILY_REPORT_RECIPIENT);
  if (!recipient) throw new Error("Daily report recipient is invalid");
  const existing = await env.COMMUNITY_DB.prepare(
    "SELECT status FROM daily_report_deliveries WHERE report_date = ? LIMIT 1",
  ).bind(reportDate).first();
  if (existing?.status === "sent") return { sent: false, skipped: true, reportDate };

  const report = await readDailyReportBundle(env, reportDate);
  const sent = await resendRequest(env, "/emails", {
    method: "POST",
    headers: { "Idempotency-Key": `lastseason-daily-${reportDate}` },
    body: JSON.stringify(dailyReportEmail(report, recipient)),
  });
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO daily_report_deliveries (
       report_date, recipient, status, provider_id, attempted_at
     ) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(report_date) DO UPDATE SET
       recipient = excluded.recipient,
       status = excluded.status,
       provider_id = excluded.provider_id,
       attempted_at = CURRENT_TIMESTAMP`,
  ).bind(
    reportDate,
    recipient,
    sent.ok ? "sent" : "failed",
    cleanShortText(sent.data?.id, 120) || null,
  ).run();
  if (!sent.ok) throw new Error(`Daily report delivery failed with status ${sent.status}`);
  return { sent: true, reportDate, providerId: sent.data?.id || null };
}

export async function sendDailyReportTest(env, reportDate) {
  const recipient = cleanEmail(env.DAILY_REPORT_RECIPIENT || DEFAULT_DAILY_REPORT_RECIPIENT);
  if (!recipient) throw new Error("Daily report recipient is invalid");
  const report = await readDailyReportBundle(env, reportDate);
  const sent = await resendRequest(env, "/emails", {
    method: "POST",
    headers: { "Idempotency-Key": `lastseason-daily-test-${reportDate}-${crypto.randomUUID()}` },
    body: JSON.stringify(dailyReportEmail(report, recipient, { test: true })),
  });
  if (!sent.ok) throw new Error(`Daily report test delivery failed with status ${sent.status}`);
  return { sent: true, reportDate, providerId: sent.data?.id || null };
}

async function secureTokenMatches(value, expected) {
  if (!value || !expected || value.length !== expected.length) return false;
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(expected)),
  ]);
  const leftBytes = new Uint8Array(left);
  const rightBytes = new Uint8Array(right);
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

async function sendDailyReportTestRequest(request, env) {
  if (!safeOrigin(request)) return privateJson({ error: "Invalid request origin." }, 403);
  const authorization = String(request.headers.get("authorization") || "");
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!await secureTokenMatches(token, String(env.DAILY_REPORT_ADMIN_TOKEN || ""))) {
    return privateJson({ error: "Not found." }, 404);
  }
  let body = {};
  try { body = await request.json(); } catch {}
  const reportDate = String(body.date || shiftIsoDate(reportDateInLondon(), -1));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
    return privateJson({ error: "Invalid report date." }, 400);
  }
  try {
    const result = await sendDailyReportTest(env, reportDate);
    return privateJson(result);
  } catch (error) {
    console.error("Daily report test failed", error);
    return privateJson({ error: "The test report could not be sent." }, 502);
  }
}

async function readLeaderboard(env, url) {
  if (!env.COMMUNITY_DB) return json({ available: false, solved: 0, averageAttempts: null, leaders: [] });
  const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
  const mode = url.searchParams.get("mode") || "season";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: "Invalid date" }, 400);
  const summary = await env.COMMUNITY_DB.prepare(
    "SELECT COUNT(*) AS played, SUM(solved) AS solved, AVG(CASE WHEN solved = 1 THEN attempts END) AS averageAttempts FROM daily_scores WHERE puzzle_date = ? AND mode = ?"
  ).bind(date, mode).first();
  const leaders = await env.COMMUNITY_DB.prepare(
    "SELECT nickname, attempts FROM daily_scores WHERE puzzle_date = ? AND mode = ? AND solved = 1 ORDER BY attempts ASC, duration_ms ASC, created_at ASC LIMIT 20"
  ).bind(date, mode).all();
  return json({
    available: true,
    played: Number(summary?.played || 0),
    solved: Number(summary?.solved || 0),
    averageAttempts: summary?.averageAttempts === null ? null : Number(summary.averageAttempts),
    leaders: leaders.results || [],
  });
}

async function writeLeaderboard(request, env) {
  if (!env.COMMUNITY_DB) return json({ available: false }, 202);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const date = String(body.date || "");
  const mode = String(body.mode || "");
  const playerId = String(body.playerId || "").slice(0, 64);
  const attempts = Number(body.attempts);
  const durationMs = Math.max(1000, Math.min(3_600_000, Number(body.durationMs) || 1000));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !["season", "player", "missing-club"].includes(mode) || !/^[a-zA-Z0-9-]{12,64}$/.test(playerId) || !Number.isInteger(attempts) || attempts < 1 || attempts > 6) {
    return json({ error: "Invalid score" }, 400);
  }
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO daily_scores (puzzle_date, mode, player_id, nickname, attempts, solved, duration_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(puzzle_date, mode, player_id) DO UPDATE SET
       nickname = excluded.nickname,
       attempts = MIN(daily_scores.attempts, excluded.attempts),
       solved = MAX(daily_scores.solved, excluded.solved),
       duration_ms = MIN(daily_scores.duration_ms, excluded.duration_ms)`
  ).bind(date, mode, playerId, cleanNickname(body.nickname), attempts, body.solved ? 1 : 0, durationMs).run();
  return json({ saved: true }, 201);
}

async function readFantasyVotes(env, url) {
  if (!env.COMMUNITY_DB) return json({ available: false, votes: {} });
  const club = cleanShortText(url.searchParams.get("club"), 48);
  if (!/^[a-z0-9-]{2,48}$/.test(club)) return json({ error: "Invalid club" }, 400);
  const rows = await env.COMMUNITY_DB.prepare(
    "SELECT name, COUNT(*) AS votes FROM fantasy_name_votes WHERE club_slug = ? GROUP BY name ORDER BY votes DESC LIMIT 100"
  ).bind(club).all();
  return json({ available: true, votes: Object.fromEntries((rows.results || []).map((row) => [row.name, Number(row.votes || 0)])) });
}

async function writeFantasyVote(request, env) {
  if (!env.COMMUNITY_DB) return json({ available: false }, 202);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const club = cleanShortText(body.club, 48);
  const name = cleanShortText(body.name, 80);
  const voterId = String(body.voterId || "").slice(0, 64);
  if (!/^[a-z0-9-]{2,48}$/.test(club) || name.length < 2 || !/^[a-zA-Z0-9-]{12,64}$/.test(voterId)) {
    return json({ error: "Invalid vote" }, 400);
  }
  await env.COMMUNITY_DB.prepare(
    "INSERT OR IGNORE INTO fantasy_name_votes (club_slug, name, voter_id) VALUES (?, ?, ?)"
  ).bind(club, name, voterId).run();
  const total = await env.COMMUNITY_DB.prepare(
    "SELECT COUNT(*) AS votes FROM fantasy_name_votes WHERE club_slug = ? AND name = ?"
  ).bind(club, name).first();
  return json({ saved: true, votes: Number(total?.votes || 0) }, 201);
}

async function writeFantasyInterest(request, env) {
  if (!env.COMMUNITY_DB) return json({ available: false, message: "The signup list is temporarily unavailable." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  if (String(body.company || "").trim()) return json({ saved: true }, 201);
  const email = cleanEmail(body.email);
  const source = cleanShortText(body.source || "fantasy", 40) || "fantasy";
  const briefing = body.briefing !== false ? 1 : 0;
  const supporter = body.supporter ? 1 : 0;
  if (!email || (!briefing && !supporter)) return json({ error: "Enter a valid email and choose at least one update." }, 400);
  const existing = await env.COMMUNITY_DB.prepare(
    "SELECT email FROM fantasy_interests WHERE email = ? LIMIT 1"
  ).bind(email).first();
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO fantasy_interests (email, wants_briefing, wants_supporter, source)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       wants_briefing = MAX(fantasy_interests.wants_briefing, excluded.wants_briefing),
       wants_supporter = MAX(fantasy_interests.wants_supporter, excluded.wants_supporter),
       source = excluded.source,
       updated_at = CURRENT_TIMESTAMP,
       status = 'interested'`
  ).bind(email, briefing, supporter, source).run();
  const synced = await syncResendContact(env, email, Boolean(briefing), Boolean(supporter), !existing);
  return json({
    saved: true,
    synced,
    message: synced && !existing
      ? "You're in. Check your inbox for a welcome from Last Season."
      : synced
        ? "You're in. Your email preferences have been updated."
        : "You're in. Your preferences have been saved.",
  }, 201);
}

async function requestFantasySignIn(request, env) {
  if (!env.COMMUNITY_DB || !env.RESEND_API_KEY) {
    return privateJson({ error: "Secure sign-in is temporarily unavailable." }, 503);
  }
  if (!safeOrigin(request)) return privateJson({ error: "Invalid request origin." }, 403);
  let body;
  try { body = await request.json(); } catch { return privateJson({ error: "Invalid JSON" }, 400); }
  if (String(body.company || "").trim()) {
    return privateJson({ sent: true, message: "If that address is valid, a sign-in link is on its way." });
  }
  const email = cleanEmail(body.email);
  if (!email) return privateJson({ error: "Enter a valid email address." }, 400);
  const recent = await env.COMMUNITY_DB.prepare(
    "SELECT COUNT(*) AS total FROM fantasy_magic_links WHERE email = ? AND datetime(created_at) > datetime('now', '-1 hour')",
  ).bind(email).first();
  if (Number(recent?.total || 0) >= 5) {
    return privateJson({ error: "Too many sign-in requests. Please wait an hour and try again." }, 429);
  }

  const token = randomToken();
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare(
      "DELETE FROM fantasy_magic_links WHERE datetime(expires_at) <= datetime('now') OR used_at IS NOT NULL",
    ),
    env.COMMUNITY_DB.prepare(
      "INSERT INTO fantasy_magic_links (token_hash, email, expires_at) VALUES (?, ?, ?)",
    ).bind(tokenHash, email, expiresAt),
  ]);
  const verifyUrl = `https://lastseason.co.uk/api/fantasy-auth/verify?token=${encodeURIComponent(token)}`;
  const sent = await resendRequest(env, "/emails", {
    method: "POST",
    body: JSON.stringify(magicLinkEmail(email, verifyUrl)),
  });
  if (!sent.ok) {
    await env.COMMUNITY_DB.prepare("DELETE FROM fantasy_magic_links WHERE token_hash = ?").bind(tokenHash).run();
    return privateJson({ error: "We could not send the sign-in email. Please try again shortly." }, 502);
  }
  return privateJson({ sent: true, message: "Check your inbox. The secure link expires in 15 minutes." });
}

async function verifyFantasySignIn(env, url) {
  if (!env.COMMUNITY_DB) return redirect("/fantasy-football/account/?error=unavailable");
  const token = String(url.searchParams.get("token") || "");
  if (token.length < 32 || token.length > 128) return redirect("/fantasy-football/account/?error=invalid");
  const tokenHash = await sha256(token);
  const record = await env.COMMUNITY_DB.prepare(
    `SELECT email FROM fantasy_magic_links
     WHERE token_hash = ? AND used_at IS NULL AND datetime(expires_at) > datetime('now')
     LIMIT 1`,
  ).bind(tokenHash).first();
  if (!record?.email) return redirect("/fantasy-football/account/?error=expired");

  const used = await env.COMMUNITY_DB.prepare(
    "UPDATE fantasy_magic_links SET used_at = CURRENT_TIMESTAMP WHERE token_hash = ? AND used_at IS NULL",
  ).bind(tokenHash).run();
  if (!used.meta?.changes) return redirect("/fantasy-football/account/?error=expired");

  const userId = crypto.randomUUID();
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO fantasy_users (id, email, last_login_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(email) DO UPDATE SET last_login_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP`,
  ).bind(userId, record.email).run();
  const user = await env.COMMUNITY_DB.prepare(
    "SELECT id FROM fantasy_users WHERE email = ? LIMIT 1",
  ).bind(record.email).first();
  if (!user?.id) return redirect("/fantasy-football/account/?error=unavailable");

  const sessionToken = randomToken();
  const sessionHash = await sha256(sessionToken);
  const sessionExpires = new Date(Date.now() + FANTASY_SESSION_SECONDS * 1000).toISOString();
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare(
      "DELETE FROM fantasy_sessions WHERE datetime(expires_at) <= datetime('now')",
    ),
    env.COMMUNITY_DB.prepare(
      "INSERT INTO fantasy_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
    ).bind(sessionHash, user.id, sessionExpires),
  ]);
  return redirect("/fantasy-football/my-plan/?signed-in=1", 303, {
    "set-cookie": sessionCookie(sessionToken),
  });
}

async function readFantasyAccount(request, env) {
  const user = await sessionUser(request, env);
  if (!user) return privateJson({ signedIn: false, tier: "free" });
  return privateJson({
    signedIn: true,
    account: {
      id: user.id,
      email: user.email,
      displayName: user.display_name || "",
      tier: user.tier,
      proExpiresAt: user.pro_expires_at || null,
      createdAt: user.created_at,
    },
  });
}

async function logoutFantasyAccount(request, env) {
  if (!safeOrigin(request)) return privateJson({ error: "Invalid request origin." }, 403);
  const user = await sessionUser(request, env);
  if (user?.sessionTokenHash) {
    await env.COMMUNITY_DB.prepare("DELETE FROM fantasy_sessions WHERE token_hash = ?")
      .bind(user.sessionTokenHash).run();
  }
  return privateJson({ signedOut: true }, 200, { "set-cookie": clearSessionCookie() });
}

function parseStoredJson(value, fallback) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function boundedJson(value, fallback, maxLength) {
  try {
    const encoded = JSON.stringify(value ?? fallback);
    return encoded.length <= maxLength ? encoded : null;
  } catch {
    return null;
  }
}

async function readFantasyPlan(request, env) {
  const user = await sessionUser(request, env);
  if (!user) return privateJson({ error: "Sign in to access your saved plan." }, 401);
  const row = await env.COMMUNITY_DB.prepare(
    `SELECT squad_json, watchlist_json, names_json, chips_json, transfers_json,
            checklist_json, preferences_json, client_updated_at, updated_at
     FROM fantasy_plans WHERE user_id = ? LIMIT 1`,
  ).bind(user.id).first();
  if (!row) return privateJson({ plan: null, tier: user.tier });
  return privateJson({
    tier: user.tier,
    plan: {
      squad: parseStoredJson(row.squad_json, null),
      watchlist: parseStoredJson(row.watchlist_json, []),
      names: parseStoredJson(row.names_json, []),
      chips: parseStoredJson(row.chips_json, []),
      transfers: parseStoredJson(row.transfers_json, []),
      checklist: parseStoredJson(row.checklist_json, []),
      preferences: parseStoredJson(row.preferences_json, {}),
      updatedAt: Number(row.client_updated_at || 0),
      serverUpdatedAt: row.updated_at,
    },
  });
}

async function writeFantasyPlan(request, env) {
  if (!safeOrigin(request)) return privateJson({ error: "Invalid request origin." }, 403);
  const user = await sessionUser(request, env);
  if (!user) return privateJson({ error: "Sign in to save across devices." }, 401);
  let body;
  try { body = await request.json(); } catch { return privateJson({ error: "Invalid JSON" }, 400); }
  const squad = boundedJson(body.squad, null, 3000);
  const watchlist = boundedJson(body.watchlist, [], 12000);
  const names = boundedJson(body.names, [], 8000);
  const chips = boundedJson(body.chips, [], 5000);
  const transfers = boundedJson(body.transfers, [], 8000);
  const checklist = boundedJson(body.checklist, [], 2000);
  const preferences = boundedJson(body.preferences, {}, 5000);
  const clientUpdatedAt = Math.max(0, Math.min(Date.now() + 60_000, Number(body.updatedAt) || Date.now()));
  if ([squad, watchlist, names, chips, transfers, checklist, preferences].some((value) => value === null)) {
    return privateJson({ error: "Your plan is too large to save." }, 413);
  }
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO fantasy_plans (
       user_id, squad_json, watchlist_json, names_json, chips_json,
       transfers_json, checklist_json, preferences_json, client_updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       squad_json = excluded.squad_json,
       watchlist_json = excluded.watchlist_json,
       names_json = excluded.names_json,
       chips_json = excluded.chips_json,
       transfers_json = excluded.transfers_json,
       checklist_json = excluded.checklist_json,
       preferences_json = excluded.preferences_json,
       client_updated_at = excluded.client_updated_at,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    user.id, squad, watchlist, names, chips, transfers, checklist, preferences, clientUpdatedAt,
  ).run();
  return privateJson({ saved: true, updatedAt: clientUpdatedAt, tier: user.tier });
}

async function createFantasyCheckout(request, env) {
  if (!safeOrigin(request)) return privateJson({ error: "Invalid request origin." }, 403);
  const user = await sessionUser(request, env);
  if (!user) return privateJson({ error: "Sign in before starting the season pass." }, 401);
  if (user.tier === "pro") return privateJson({ alreadyPro: true, redirect: "/fantasy-football/my-plan/" });
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_FANTASY_PRICE_ID) {
    return privateJson({
      error: "Founding access is not open for payment yet. Join the briefing and we will email you as soon as checkout opens.",
      checkoutReady: false,
    }, 503);
  }
  const requestUrl = new URL(request.url);
  const origin = requestUrl.origin === "https://www.lastseason.co.uk"
    ? "https://lastseason.co.uk"
    : requestUrl.origin;
  const form = fantasyCheckoutForm({
    origin,
    priceId: env.STRIPE_FANTASY_PRICE_ID,
    user,
  });
  let response;
  try {
    response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        "content-type": "application/x-www-form-urlencoded",
        "idempotency-key": fantasyCheckoutIdempotencyKey(user.id),
      },
      body: form.toString(),
    });
  } catch {
    console.error("Stripe checkout request failed");
    return privateJson({ error: "Checkout could not be started. Please try again shortly." }, 502);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.url) {
    console.error("Stripe checkout creation failed", {
      code: cleanShortText(result?.error?.code, 80),
      requestId: cleanShortText(response.headers.get("request-id"), 80),
      status: response.status,
      type: cleanShortText(result?.error?.type, 80),
    });
    return privateJson({ error: "Checkout could not be started. Please try again shortly." }, 502);
  }
  return privateJson({ checkoutReady: true, url: result.url });
}

async function handleStripeWebhook(request, env) {
  if (!env.COMMUNITY_DB || !env.STRIPE_WEBHOOK_SECRET) {
    return privateJson({ error: "Webhook is not configured." }, 503);
  }
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > STRIPE_WEBHOOK_MAX_BYTES) {
    return privateJson({ error: "Payload too large." }, 413);
  }
  const payload = await request.text();
  if (new TextEncoder().encode(payload).byteLength > STRIPE_WEBHOOK_MAX_BYTES) {
    return privateJson({ error: "Payload too large." }, 413);
  }
  const valid = await verifyStripeSignature(
    payload,
    request.headers.get("stripe-signature"),
    env.STRIPE_WEBHOOK_SECRET,
  );
  if (!valid) return privateJson({ error: "Invalid signature." }, 400);
  let event;
  try { event = JSON.parse(payload); } catch { return privateJson({ error: "Invalid payload." }, 400); }
  const fulfillment = fantasyPassFulfillment(event);
  if (!fulfillment.eligible) {
    if (fulfillment.reason !== "unhandled_event") {
      console.warn("Stripe event not eligible for fantasy fulfilment", {
        eventId: cleanShortText(event?.id, 80),
        reason: fulfillment.reason,
      });
    }
    return privateJson({ received: true });
  }
  const { customerId, session, userId } = fulfillment;
  const billingUser = await env.COMMUNITY_DB.prepare(
    "SELECT id, stripe_customer_id FROM fantasy_users WHERE id = ? LIMIT 1",
  ).bind(userId).first();
  if (!billingUser) {
    console.warn("Stripe fantasy fulfilment user was not found", {
      eventId: cleanShortText(event.id, 80),
    });
    return privateJson({ received: true });
  }
  if (
    customerId
    && billingUser.stripe_customer_id
    && customerId !== billingUser.stripe_customer_id
  ) {
    console.warn("Stripe customer did not match the fantasy account", {
      eventId: cleanShortText(event.id, 80),
    });
    return privateJson({ received: true });
  }
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare(
      `UPDATE fantasy_users
       SET tier = 'pro',
           pro_expires_at = ?,
           stripe_customer_id = COALESCE(stripe_customer_id, ?),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).bind(FANTASY_PRO_EXPIRES, customerId, userId),
    env.COMMUNITY_DB.prepare(
      `INSERT OR IGNORE INTO fantasy_billing_events (
         stripe_event_id, user_id, event_type, amount_total, currency
       ) VALUES (?, ?, ?, ?, ?)`,
    ).bind(
      String(event.id || ""),
      userId,
      String(event.type || ""),
      Number(session.amount_total || 0),
      FANTASY_PASS.currency,
    ),
  ]);
  return privateJson({ received: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/admin/daily-report/test") {
      if (request.method === "POST") return sendDailyReportTestRequest(request, env);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/analytics") {
      if (request.method === "POST") return writeAnalyticsEvent(request, env);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/fantasy-auth/request") {
      if (request.method === "POST") return requestFantasySignIn(request, env);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/fantasy-auth/verify") {
      if (request.method === "GET") return verifyFantasySignIn(env, url);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/fantasy-auth/logout") {
      if (request.method === "POST") return logoutFantasyAccount(request, env);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/fantasy-account") {
      if (request.method === "GET") return readFantasyAccount(request, env);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/fantasy-plan") {
      if (request.method === "GET") return readFantasyPlan(request, env);
      if (request.method === "PUT") return writeFantasyPlan(request, env);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/fantasy-checkout") {
      if (request.method === "POST") return createFantasyCheckout(request, env);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/stripe-webhook") {
      if (request.method === "POST") return handleStripeWebhook(request, env);
      return privateJson({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/leaderboard") {
      if (request.method === "GET") return readLeaderboard(env, url);
      if (request.method === "POST") return writeLeaderboard(request, env);
      return json({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/fantasy-name-vote") {
      if (request.method === "GET") return readFantasyVotes(env, url);
      if (request.method === "POST") return writeFantasyVote(request, env);
      return json({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/fantasy-interest") {
      if (request.method === "POST") return writeFantasyInterest(request, env);
      return json({ error: "Method not allowed" }, 405);
    }
    if (url.pathname === "/api/scores") {
      const slug = url.searchParams.get("league") || "premier-league";
      const league = SCORE_LEAGUES[slug];
      if (!league) return json({ error: "Unknown league" }, 400);

      try {
        const [recent, upcoming] = await Promise.all([
          readEvents("eventspastleague", league.id),
          readEvents("eventsnextleague", league.id),
        ]);
        return json({
          league: { slug, name: league.name },
          recent: recent.slice(0, 5).map((event) => cleanEvent(event, league.maxRound)).filter(Boolean),
          upcoming: upcoming.slice(0, 5).map((event) => cleanEvent(event, league.maxRound)).filter(Boolean),
          updatedAt: new Date().toISOString(),
          attribution: { name: "TheSportsDB", url: "https://www.thesportsdb.com/" },
        });
      } catch {
        return json({ error: "Scores are temporarily unavailable. Please try again shortly." }, 502);
      }
    }

    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env, ctx) {
    const londonToday = reportDateInLondon(new Date(controller.scheduledTime));
    const reportDate = shiftIsoDate(londonToday, -1);
    ctx.waitUntil((async () => {
      await sendDailyReport(env, reportDate);
      await env.COMMUNITY_DB.prepare(
        "DELETE FROM analytics_events WHERE date(event_date) < date(?, '-120 days')",
      ).bind(reportDate).run();
    })());
  },
};
