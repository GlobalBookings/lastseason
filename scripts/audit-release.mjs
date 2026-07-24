import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import sharp from "sharp";

const root = process.cwd();
const dist = join(root, "dist");
const site = "https://lastseason.co.uk";
const required = [
  "/",
  "/scores/",
  "/premier-league/",
  "/championship/",
  "/la-liga/",
  "/bundesliga/",
  "/serie-a/",
  "/ligue-1/",
  "/scottish-premiership/",
  "/premier-league/2025-26/",
  "/championship/2025-26/",
  "/bundesliga/2025-26/",
  "/serie-a/2025-26/",
  "/la-liga/2025-26/",
  "/ligue-1/2025-26/",
  "/compare/",
  "/compare/arsenal-2025-26-vs-invincibles-2003-04/",
  "/football-shirts/",
  "/daily/",
  "/games/",
  "/games/player-path/",
  "/games/missing-club/",
  "/on-this-day/",
  "/fantasy-football/",
  "/fantasy-football/pro/",
  "/fantasy-football/squad-builder/",
  "/fantasy-football/fixture-planner/",
  "/fantasy-football/captain-picker/",
  "/fantasy-football/team-name-generator/",
  "/fantasy-football/team-names/",
  "/fantasy-football/team-names/liverpool/",
  "/fantasy-football/team-names/leeds-united/",
  "/fantasy-football/team-names/manchester-united/",
  "/fantasy-football/team-names/chelsea/",
  "/fantasy-football/team-names/tottenham-hotspur/",
  "/fantasy-football/team-names/coventry-city/",
  "/fantasy-football/team-names/styles/funny/",
  "/fantasy-football/team-names/styles/clean/",
  "/fantasy-football/team-names/players/erling-haaland/",
  "/fantasy-football/league-name-generator/",
  "/fantasy-football/club-guides/",
  "/fantasy-football/club-guides/liverpool/",
  "/fantasy-football/budget-players/",
  "/fantasy-football/set-piece-takers/",
  "/fantasy-football/promoted-teams/",
  "/fantasy-football/this-week/",
  "/fantasy-football/newsletter/",
  "/fantasy-football/gameweek-1/",
  "/fantasy-football/gameweek-2/",
  "/fantasy-football/gameweek-3/",
  "/fantasy-football/gameweek-4/",
  "/fantasy-football/gameweek-5/",
  "/fantasy-football/gameweek-6/",
  "/fantasy-football/transfer-planner/",
  "/fantasy-football/updates/",
];

function outputPath(urlPath) {
  const clean = decodeURIComponent(urlPath.split(/[?#]/)[0]);
  if (clean === "/") return join(dist, "index.html");
  if (clean.endsWith("/")) return join(dist, clean, "index.html");
  return join(dist, clean);
}

const errors = [];
const sitemapFiles = readdirSync(dist).filter((name) => /^sitemap-\d+\.xml$/.test(name));
const sitemap = sitemapFiles.map((name) => readFileSync(join(dist, name), "utf8")).join("\n");

for (const urlPath of required) {
  const file = outputPath(urlPath);
  if (!existsSync(file)) {
    errors.push(`Missing required output: ${urlPath}`);
    continue;
  }
  const html = readFileSync(file, "utf8");
  const canonical = `<link rel="canonical" href="${site}${urlPath}">`;
  if (!html.includes(canonical)) errors.push(`Missing self-canonical: ${urlPath}`);
  if (/name="robots" content="[^"]*noindex/i.test(html)) errors.push(`Required page is noindex: ${urlPath}`);
  if (!sitemap.includes(`<loc>${site}${urlPath}</loc>`)) errors.push(`Required page absent from sitemap: ${urlPath}`);
  const socialImage = html.match(/<meta property="og:image" content="([^"]+)">/i)?.[1];
  if (!socialImage) {
    errors.push(`Missing Open Graph image: ${urlPath}`);
  } else {
    const socialImagePath = outputPath(new URL(socialImage).pathname);
    if (!existsSync(socialImagePath)) {
      errors.push(`Open Graph image does not exist: ${urlPath} -> ${socialImage}`);
    } else {
      const metadata = await sharp(socialImagePath).metadata();
      if (metadata.width !== 1200 || metadata.height !== 630) errors.push(`Open Graph image is not 1200x630: ${urlPath}`);
    }
  }
  for (const tag of [
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta property="og:image:alt"',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:image:alt"',
  ]) {
    if (!html.includes(tag)) errors.push(`Missing social metadata ${tag}: ${urlPath}`);
  }
}

const htmlFiles = readdirSync(dist, { recursive: true })
  .filter((entry) => typeof entry === "string" && entry.endsWith(".html"));
for (const entry of htmlFiles) {
  const file = join(dist, entry);
  const html = readFileSync(file, "utf8");
  const isIndexable = !/name="robots" content="[^"]*noindex/i.test(html);
  if (isIndexable) {
    const h1Count = (html.match(/<h1(?:\s|>)/gi) ?? []).length;
    if (h1Count !== 1) errors.push(`${relative(dist, file)} has ${h1Count} H1 elements; expected exactly 1`);
    for (const [label, pattern] of [
      ["title", /<title>[^<]{3,}<\/title>/i],
      ["meta description", /<meta name="description" content="[^"]{20,}">/i],
      ["canonical", /<link rel="canonical" href="https:\/\/lastseason\.co\.uk\/[^"]*">/i],
      ["Open Graph title", /<meta property="og:title" content="[^"]+">/i],
      ["Open Graph image", /<meta property="og:image" content="https:\/\/lastseason\.co\.uk\/[^"]+">/i],
      ["Twitter card", /<meta name="twitter:card" content="summary_large_image">/i],
      ["structured data", /<script type="application\/ld\+json">/i],
    ]) {
      if (!pattern.test(html)) errors.push(`${relative(dist, file)} is indexable but missing ${label}`);
    }
  }
  for (const match of html.matchAll(/href="(\/[^"#]*)"/g)) {
    const href = match[1];
    if (href.startsWith("//") || href.includes("{")) continue;
    if (!existsSync(outputPath(href))) errors.push(`${relative(dist, file)} links to missing ${href}`);
  }
}

for (const [leaguePath, leagueName] of [
  ["/premier-league/", "Premier League"],
  ["/championship/", "Championship"],
  ["/la-liga/", "La Liga"],
  ["/bundesliga/", "Bundesliga"],
  ["/serie-a/", "Serie A"],
  ["/ligue-1/", "Ligue 1"],
  ["/scottish-premiership/", "Scottish Premiership"],
]) {
  const html = readFileSync(outputPath(leaguePath), "utf8");
  for (const expected of [
    'id="current-season-title"',
    'id="latest-table"',
    `${leagueName} table:`,
    'data-season-grid',
    `Historical ${leagueName} tables`,
    '"@type":"ItemList"',
  ]) {
    if (!html.includes(expected)) errors.push(`${leaguePath} is missing league discovery markup: ${expected}`);
  }
}

const shirtGuide = readFileSync(outputPath("/football-shirts/"), "utf8");
for (const requiredAffiliateMarkup of [
  "https://www.classicfootballshirts.co.uk/?ref=yjq4zjv&#38;cid=&#38;utm_source=tapfiliate&#38;utm_medium=affiliate",
  'rel="sponsored nofollow noopener"',
  'data-retailer="classic-football-shirts"',
  'data-affiliate="true"',
  "Last Season may receive a commission at no extra cost to you",
]) {
  if (!shirtGuide.includes(requiredAffiliateMarkup)) {
    errors.push(`Football shirt guide is missing approved affiliate markup: ${requiredAffiliateMarkup}`);
  }
}

const fantasyPro = readFileSync(outputPath("/fantasy-football/pro/"), "utf8");
for (const expected of ["£19", "automatic renewal", "/api/fantasy-checkout"]) {
  if (!fantasyPro.includes(expected)) errors.push(`Fantasy Pro page is missing: ${expected}`);
}

const fantasyAccount = readFileSync(outputPath("/fantasy-football/account/"), "utf8");
for (const expected of ["private sign-in link", "/api/fantasy-auth/request"]) {
  if (!fantasyAccount.includes(expected)) errors.push(`Fantasy account page is missing: ${expected}`);
}
if (!/name="robots" content="[^"]*noindex/i.test(fantasyAccount)) {
  errors.push("Fantasy account page should be noindex");
}

const workerSource = readFileSync(join(root, "src", "worker.js"), "utf8");
for (const expected of [
  "/api/fantasy-auth/request",
  "/api/fantasy-auth/verify",
  "/api/fantasy-account",
  "/api/fantasy-plan",
  "/api/fantasy-checkout",
  "/api/stripe-webhook",
  "ls_fantasy_session",
  "Your Last Season sign-in link — expires in 15 minutes",
  "Your choices are saved",
  "This is a functional account email, not a newsletter subscription",
]) {
  if (!workerSource.includes(expected)) errors.push(`Worker is missing fantasy product route or control: ${expected}`);
}

for (const fantasyAffiliatePage of [
  "/fantasy-football/team-name-generator/",
  "/fantasy-football/team-names/leeds-united/",
  "/fantasy-football/team-names/liverpool/",
]) {
  const html = readFileSync(outputPath(fantasyAffiliatePage), "utf8");
  for (const requiredAffiliateMarkup of [
    "ref=yjq4zjv",
    'rel="sponsored nofollow noopener"',
    'data-affiliate-partner="classic-football-shirts"',
    'data-affiliate-placement="fantasy-team-name',
    'data-affiliate="true"',
    "Affiliate link: Last Season may receive a commission at no extra cost to you",
    '"retailer_click"',
  ]) {
    if (!html.includes(requiredAffiliateMarkup)) {
      errors.push(`${fantasyAffiliatePage} is missing affiliate markup: ${requiredAffiliateMarkup}`);
    }
  }
}

for (const [fantasyClubPage, expectedSearch] of [
  ["/fantasy-football/team-names/leeds-united/", "catalogsearch/result/?q=Leeds+United+football+shirts"],
  ["/fantasy-football/team-names/liverpool/", "catalogsearch/result/?q=Liverpool+football+shirts"],
]) {
  const html = readFileSync(outputPath(fantasyClubPage), "utf8");
  if (!html.includes(expectedSearch)) {
    errors.push(`${fantasyClubPage} does not deep-link to its club-specific CFS search`);
  }
}

if (errors.length) {
  console.error(`Release audit failed with ${errors.length} issue(s):`);
  for (const error of errors.slice(0, 100)) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Release audit passed: ${required.length} launch pages and ${htmlFiles.length} generated HTML files checked.`);
