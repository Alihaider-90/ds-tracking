// DS TRACKING — Partner API subscription check
// Server-only file. Never import this from a browser component.
// Used only to check which Shopify App Pricing plan a shop is on.
//
// Shopify's own docs for Shopify App Pricing say to gate on the
// Partner API's activeSubscription query — NOT on
// currentAppInstallation.activeSubscriptions from the Admin API,
// which can show a plan the merchant does not pay for yet.
// Source: https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing
//
// The Partner API token lives in .env as
// SHOPIFY_PARTNER_API_ACCESS_TOKEN. It must never be committed
// to Git, never be pasted in chat, and never be sent to the browser.
// If any env var is missing, this returns null instead of crashing
// the app, so the dashboard can show a clear warning instead of
// a blank page.

const PARTNER_API_VERSION = "2026-10";

function cleanOrgId(raw) {
  if (!raw) return "";
  // Accept "123456", "gid://shopify/Organization/123456", or a URL.
  const match = String(raw).match(/(\d+)\s*$/);
  return match ? match[1] : String(raw).trim();
}

export async function getActiveSubscription({ appId, shopId, partnerOrgId, partnerToken }) {
  if (!appId || !shopId || !partnerOrgId || !partnerToken) {
    return null;
  }

  const orgId = cleanOrgId(partnerOrgId);
  const url = `https://partners.shopify.com/${orgId}/api/${PARTNER_API_VERSION}/graphql.json`;

  let text = "";
  try {
    const response = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": partnerToken,
      },
      body: JSON.stringify({
        query: `
          query ActiveSubscription($appId: ID!, $shopId: ID!) {
            activeSubscription(appId: $appId, shopId: $shopId) {
              billingPeriod
              cancelAtEndOfCycle
              trialEndsAt
              items {
                handle
                description
              }
            }
          }
        `,
        variables: { appId, shopId },
      }),
    });

    text = await response.text();
    if (!response.ok) {
      console.error("Partner API activeSubscription failed:", response.status, text.slice(0, 500));
      return null;
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      console.error("Partner API returned non-JSON:", text.slice(0, 500));
      return null;
    }

    if (data?.errors?.length) {
      console.error("Partner API activeSubscription errors:", data.errors);
      return null;
    }

    return data?.data?.activeSubscription || null;
  } catch (error) {
    console.error("Partner API activeSubscription error:", error?.message || error);
    return null;
  }
}

// Plan handles come from Partner Dashboard > Pricing.
// Starter = basic tracking only, no customization.
// Growth / Pro = customization allowed.
// Handles are matched loosely (starter / growth / pro, including
// annual variants like starter-annual), so an exact handle
// mismatch does not lock a paying shop out.
export function planFromSubscription(subscription) {
  const handle = (subscription?.items?.[0]?.handle || "").toLowerCase();
  if (!handle) return { planHandle: null, planName: null, canCustomize: false };
  if (handle.includes("pro")) return { planHandle: handle, planName: "Pro", canCustomize: true };
  if (handle.includes("growth")) return { planHandle: handle, planName: "Growth", canCustomize: true };
  if (handle.includes("starter")) return { planHandle: handle, planName: "Starter", canCustomize: false };
  // Unknown paid plan: treat as paid, allow customization, so we
  // never lock out a shop that is paying for something new.
  return { planHandle: handle, planName: handle, canCustomize: true };
}

export function pricingPageUrl({ shop, appHandle }) {
  const storeHandle = String(shop || "").replace(/\.myshopify\.com$/i, "");
  return `https://admin.shopify.com/store/${storeHandle}/charges/${appHandle}/pricing_plans`;
}
