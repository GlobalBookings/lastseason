export interface RetailLink {
  url: string;
  isAffiliate: boolean;
}

/**
 * Approved Classic Football Shirts referral URL supplied on 24 July 2026.
 * This is public campaign attribution, not a credential. Keep it unchanged
 * unless the partner portal issues a replacement.
 */
export const CFS_APPROVED_REFERRAL_LINK =
  "https://www.classicfootballshirts.co.uk/?ref=yjq4zjv&cid=&utm_source=tapfiliate&utm_medium=affiliate";

/**
 * Apply the exact approved CFS referral parameters to a relevant page on the
 * same retailer domain. Tapfiliate's enabled deeplink tool confirms that the
 * programme supports destination-page links.
 */
export function buildCfsDeepLink(destinationUrl: string): RetailLink {
  const destination = new URL(destinationUrl);
  const approvedReferral = new URL(CFS_APPROVED_REFERRAL_LINK);

  for (const [key, value] of approvedReferral.searchParams) {
    destination.searchParams.set(key, value);
  }

  return { url: destination.toString(), isAffiliate: true };
}

/**
 * Affiliate networks use different tracking formats. The approved tracking
 * template is therefore supplied unchanged by the partner account, with only
 * documented Last Season placeholders substituted at build time.
 */
export function buildRetailLink(
  directUrl: string,
  template: string | undefined,
  query: string,
  context: string,
): RetailLink {
  const approvedTemplate = template?.trim();
  if (!approvedTemplate) return { url: directUrl, isAffiliate: false };

  return {
    url: approvedTemplate
      .replaceAll("{destination}", encodeURIComponent(directUrl))
      .replaceAll("{query}", encodeURIComponent(query))
      .replaceAll("{context}", encodeURIComponent(context)),
    isAffiliate: true,
  };
}
