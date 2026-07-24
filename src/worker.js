const SCORE_LEAGUES = {
  "premier-league": { id: "4328", name: "Premier League" },
  championship: { id: "4329", name: "Championship" },
  "la-liga": { id: "4335", name: "La Liga" },
  bundesliga: { id: "4331", name: "Bundesliga" },
  "serie-a": { id: "4332", name: "Serie A" },
  "ligue-1": { id: "4334", name: "Ligue 1" },
  "scottish-premiership": { id: "4330", name: "Scottish Premiership" },
};

const SCORE_SOURCE = "https://www.thesportsdb.com/api/v1/json/123";
const RESEND_API = "https://api.resend.com";
const RESEND_FROM = "Last Season <briefing@lastseason.co.uk>";
const RESEND_REPLY_TO = "jack@lastseason.co.uk";
const RESEND_TOPICS = {
  briefing: "7656cc08-ff15-4060-aec5-861a35e64eff",
  supporter: "60b0331e-8471-496c-9205-1d936493295a",
};
const FANTASY_SESSION_COOKIE = "ls_fantasy_session";
const FANTASY_SESSION_SECONDS = 60 * 60 * 24 * 30;
const FANTASY_PRO_EXPIRES = "2027-06-30T23:59:59.000Z";

function cleanEvent(event) {
  if (!event) return null;
  return {
    id: event.idEvent,
    home: event.strHomeTeam,
    away: event.strAwayTeam,
    homeScore: event.intHomeScore === null ? null : Number(event.intHomeScore),
    awayScore: event.intAwayScore === null ? null : Number(event.intAwayScore),
    date: event.dateEvent,
    timestamp: event.strTimestamp || `${event.dateEvent}T${event.strTime || "00:00:00"}`,
    status: event.strStatus,
    round: event.intRound ? Number(event.intRound) : null,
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

function safeOrigin(request) {
  const origin = request.headers.get("origin");
  return !origin || origin === "https://lastseason.co.uk" || origin === "https://www.lastseason.co.uk";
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
    `SELECT u.id, u.email, u.display_name, u.tier, u.pro_expires_at, u.created_at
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

function magicLinkEmail(email, verifyUrl) {
  const safeUrl = String(verifyUrl).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return {
    from: RESEND_FROM,
    to: [email],
    reply_to: RESEND_REPLY_TO,
    subject: "Sign in to your Last Season fantasy plan",
    text: `Use this secure link to sign in to Last Season Fantasy:\n\n${verifyUrl}\n\nThe link expires in 15 minutes and can only be used once. If you did not request it, ignore this email.`,
    html: `<!doctype html><html><body style="margin:0;background:#f4f1e8;color:#17251f;font-family:Arial,sans-serif"><div style="max-width:600px;margin:0 auto;padding:32px 18px"><div style="background:#17251f;color:#fff;border-radius:16px 16px 0 0;padding:24px 28px"><div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#d5ff54">Last Season Fantasy</div><h1 style="font-size:30px;line-height:1.1;margin:10px 0 0">Your secure sign-in link.</h1></div><div style="background:#fff;border:1px solid #d9d4c7;border-top:0;border-radius:0 0 16px 16px;padding:28px"><p style="font-size:17px;line-height:1.6;margin-top:0">Open your saved squad, watchlist and personalised planning desk.</p><p style="margin:28px 0"><a href="${safeUrl}" style="display:inline-block;background:#d5ff54;color:#17251f;text-decoration:none;font-weight:700;padding:13px 18px;border-radius:8px">Sign in to my plan</a></p><p style="font-size:13px;line-height:1.5;color:#66706b;margin-bottom:0">This link expires in 15 minutes and works once. If you did not request it, you can safely ignore this email.</p></div></div></body></html>`,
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
    briefing ? "the fantasy gameweek briefing" : "",
    supporter ? "optional Pro season-pass updates" : "",
  ].filter(Boolean);
  const choiceText = chosen.length > 1 ? `${chosen[0]} and ${chosen[1]}` : chosen[0];
  return {
    from: RESEND_FROM,
    to: [email],
    reply_to: RESEND_REPLY_TO,
    subject: briefing ? "You're on the Last Season fantasy briefing" : "You're on the Last Season updates list",
    text: `You're in.\n\nYou've joined ${choiceText}.\n\nStart planning here: https://lastseason.co.uk/fantasy-football/this-week/\n\nFuture briefings include an unsubscribe and preference-management link. Questions? Reply to this email.\n\nLast Season — independent football history and fantasy tools`,
    html: `<!doctype html><html><body style="margin:0;background:#f4f1e8;color:#17251f;font-family:Arial,sans-serif"><div style="max-width:600px;margin:0 auto;padding:32px 18px"><div style="background:#17251f;color:#fff;border-radius:16px 16px 0 0;padding:24px 28px"><div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#d5ff54">Last Season</div><h1 style="font-size:30px;line-height:1.1;margin:10px 0 0">You're in.</h1></div><div style="background:#fff;border:1px solid #d9d4c7;border-top:0;border-radius:0 0 16px 16px;padding:28px"><p style="font-size:17px;line-height:1.6;margin-top:0">You've joined ${choiceText}.</p><p style="font-size:16px;line-height:1.6">We’ll send useful, independent guidance—not daily noise, paid rankings or false certainty.</p><p style="margin:28px 0"><a href="https://lastseason.co.uk/fantasy-football/this-week/" style="display:inline-block;background:#d5ff54;color:#17251f;text-decoration:none;font-weight:700;padding:13px 18px;border-radius:8px">Open this week’s planner</a></p><p style="font-size:13px;line-height:1.5;color:#66706b;margin-bottom:0">Future briefings include unsubscribe and preference-management links. Questions? Reply to this email.</p></div></div></body></html>`,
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
    message: synced
      ? "You're in. Check your inbox for a welcome from Last Season."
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
  const form = new URLSearchParams({
    mode: "payment",
    success_url: `${origin}/fantasy-football/my-plan/?upgraded=1`,
    cancel_url: `${origin}/fantasy-football/pro/?checkout=cancelled`,
    customer_email: user.email,
    client_reference_id: user.id,
    "line_items[0][price]": env.STRIPE_FANTASY_PRICE_ID,
    "line_items[0][quantity]": "1",
    "metadata[user_id]": user.id,
    "metadata[season]": "2026-27",
    "payment_intent_data[metadata][user_id]": user.id,
  });
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.url) {
    console.error("Stripe checkout creation failed", response.status, result);
    return privateJson({ error: "Checkout could not be started. Please try again shortly." }, 502);
  }
  return privateJson({ checkoutReady: true, url: result.url });
}

function timingSafeEqual(left, right) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

async function verifyStripeSignature(payload, signature, secret) {
  const parts = Object.fromEntries(
    String(signature || "").split(",").map((part) => part.split("=", 2)),
  );
  const timestamp = Number(parts.t);
  const provided = String(parts.v1 || "");
  if (!timestamp || !provided || Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`),
  );
  const expected = [...new Uint8Array(signed)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return timingSafeEqual(expected, provided);
}

async function handleStripeWebhook(request, env) {
  if (!env.COMMUNITY_DB || !env.STRIPE_WEBHOOK_SECRET) {
    return privateJson({ error: "Webhook is not configured." }, 503);
  }
  const payload = await request.text();
  const valid = await verifyStripeSignature(
    payload,
    request.headers.get("stripe-signature"),
    env.STRIPE_WEBHOOK_SECRET,
  );
  if (!valid) return privateJson({ error: "Invalid signature." }, 400);
  let event;
  try { event = JSON.parse(payload); } catch { return privateJson({ error: "Invalid payload." }, 400); }
  if (!["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type)) {
    return privateJson({ received: true });
  }
  const session = event.data?.object || {};
  const userId = cleanShortText(session.metadata?.user_id || session.client_reference_id, 64);
  if (!userId || !["paid", "no_payment_required"].includes(session.payment_status)) {
    return privateJson({ received: true });
  }
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare(
      `UPDATE fantasy_users
       SET tier = 'pro', pro_expires_at = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).bind(FANTASY_PRO_EXPIRES, userId),
    env.COMMUNITY_DB.prepare(
      `INSERT OR IGNORE INTO fantasy_billing_events (
         stripe_event_id, user_id, event_type, amount_total, currency
       ) VALUES (?, ?, ?, ?, ?)`,
    ).bind(
      String(event.id || ""),
      userId,
      String(event.type || ""),
      Number(session.amount_total || 0),
      cleanShortText(session.currency || "gbp", 8),
    ),
  ]);
  return privateJson({ received: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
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
          recent: recent.slice(0, 5).map(cleanEvent).filter(Boolean),
          upcoming: upcoming.slice(0, 5).map(cleanEvent).filter(Boolean),
          updatedAt: new Date().toISOString(),
          attribution: { name: "TheSportsDB", url: "https://www.thesportsdb.com/" },
        });
      } catch {
        return json({ error: "Scores are temporarily unavailable. Please try again shortly." }, 502);
      }
    }

    return env.ASSETS.fetch(request);
  },
};
