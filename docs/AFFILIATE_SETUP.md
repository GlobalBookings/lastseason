# Affiliate link setup

Last Season never fabricates a partner ID. Direct retailer links remain active until an approved affiliate account supplies a tracking link.

## Active approved partner

Classic Football Shirts approved Last Season on 24 July 2026. Its supplied fixed referral URL is configured in the codebase as the safe production fallback:

`https://www.classicfootballshirts.co.uk/?ref=yjq4zjv&cid=&utm_source=tapfiliate&utm_medium=affiliate`

The supplied commercial terms state a 10% commission from the conversion amount. Confirm the current rate in Tapfiliate before using it in forecasts. The fixed URL is used unchanged; a future portal-generated deep-link template can override it with `PUBLIC_CFS_AFFILIATE_LINK_TEMPLATE`.

The programme's Tapfiliate Deeplink Generator is enabled. `buildCfsDeepLink()` applies the exact approved referral parameters to CFS category and search destinations, allowing club and season pages to reduce the distance between editorial context and available stock.

## GA4 linkout reporting

Approved affiliate links carry `data-affiliate-*` attributes and emit the `retailer_click` event for visitors who allow analytics. Its parameters are:

- `affiliate_partner`
- `affiliate_placement`
- `affiliate_context`
- `affiliate_club`
- `destination_host`
- `destination_path`

The legacy `retailer` and `commerce_context` parameters remain on the event for reporting continuity. Register the affiliate parameters as event-scoped custom dimensions in GA4 and use `retailer_click` for daily linkout volume. Keeping one event per outbound click prevents inflated totals.

## Supported build variables

- `PUBLIC_EBAY_AFFILIATE_LINK_TEMPLATE`
- `PUBLIC_CFS_AFFILIATE_LINK_TEMPLATE`
- `PUBLIC_VFS_AFFILIATE_LINK_TEMPLATE`

Paste the exact tracking-link format supplied by the relevant partner portal. Templates may contain:

- `{destination}` — URL-encoded direct retailer search URL
- `{query}` — URL-encoded club, season and shirt query
- `{context}` — URL-encoded Last Season page identifier for campaign reporting

If the partner portal produces a fixed tracking URL, it can be used without placeholders. If a network documents a destination/deep-link parameter, put `{destination}` in that parameter. Do not edit or guess tracking-code fields.

## Release checklist

1. Obtain written approval from the retailer or affiliate network.
2. Generate and test a tracking link in the partner portal.
3. Add the corresponding build variable in Cloudflare without committing credentials to Git. Public fixed referral URLs may be kept as an explicit code fallback when this avoids silently losing attribution.
4. Deploy and inspect a kit detail page. The disclosure must say the link may earn commission and the link must have `rel="sponsored nofollow noopener"`.
5. Make one normal click and confirm the `retailer_click` event in GA4 DebugView and the click in the partner portal when reporting becomes available.
6. Review conversion rate, earnings per click and broken retailer searches every 28 days.

eBay also offers Smart Links through its Partner Network portal. If that route is chosen, use eBay's supplied code unchanged and review the site's consent/privacy position before enabling it.
