// DS TRACKING — Professional merchant admin dashboard
// Route: app/routes/app._index.jsx
//
// Plans — Shopify App Pricing (set up in Partner Dashboard, NOT in code):
//   Starter $5 = basic tracking only, NO customization
//   Growth $15 = Starter + full customization
//   Pro $30 = Growth + higher order limit, no DS TRACKING branding
//   All plans: 3-day trial. No email notifications in any plan.
//   No yearly plans.
//
// How plans are checked (Shopify's recommended way for App Pricing):
//   Partner API activeSubscription, in ../billing.server.js.
//   Server-only, token in .env, never in the browser.
//
// FIX — plans first, inside the app:
//   If a shop has no active plan, the dashboard sends them to
//   /app/plans (the in-app Plans page, 2nd menu item), NOT directly
//   to admin.shopify.com. Redirecting to admin.shopify.com from
//   the loader inside the app frame gave "admin.shopify.com
//   refused to connect" and looped. /app/plans is inside the app,
//   so it loads fine, and its button opens Shopify's pricing
//   page top-level, outside the frame.
//   Dashboard still opens normally for shops with a plan, and
//   for shops where the plan check is not configured yet.
//   Customization stays locked until a plan is detected.

import { useState } from "react";
import { Form, redirect, useActionData, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import {
  AppProvider,
  Banner,
  BlockStack,
  Button,
  Card,
  DataTable,
  InlineGrid,
  Layout,
  List,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";
import enTranslations from "@shopify/polaris/locales/en.json";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import {
  getActiveSubscription,
  planFromSubscription,
  pricingPageUrl,
} from "../billing.server";

const DEFAULT_SETTINGS = {
  pageTitle: "Track your order",
  helpText: "Enter your order number and email to see where your package is.",
  accentColor: "#4f46e5",
};

const APP_HANDLE = process.env.SHOPIFY_APP_HANDLE || "ds-tracking";

async function checkPlan({ admin, session }) {
  let shopGid = null;
  try {
    const shopResponse = await admin.graphql(
      `#graphql
      query ShopId {
        shop {
          id
        }
      }`,
    );
    const shopData = await shopResponse.json();
    shopGid = shopData?.data?.shop?.id || null;
  } catch {
    shopGid = null;
  }

  const subscription = await getActiveSubscription({
    appId: process.env.SHOPIFY_APP_GID,
    shopId: shopGid,
    partnerOrgId: process.env.SHOPIFY_PARTNER_ORG_ID,
    partnerToken: process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN,
  });

  if (subscription) {
    const configured = Boolean(
      process.env.SHOPIFY_APP_GID &&
        process.env.SHOPIFY_PARTNER_ORG_ID &&
        process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN,
    );
    return { subscription, configured, ...planFromSubscription(subscription) };
  }

  // Fallback — Partner API returned nothing, but the merchant may
  // have just picked a plan (URL has plan_handle + charge_id).
  // Check the Admin API's activeSubscriptions as a backup.
  // Shopify docs say not to gate ONLY on this, because it can show
  // a plan change that is not paid for yet, but as a fallback
  // when Partner API fails, it stops a paying shop being locked out.
  // If Partner API later works, it takes priority above.
  try {
    const subResponse = await admin.graphql(
      `#graphql
      query ActiveSubs {
        currentAppInstallation {
          activeSubscriptions {
            name
            status
          }
        }
      }`,
    );
    const subData = await subResponse.json();
    const active = (subData?.data?.currentAppInstallation?.activeSubscriptions || []).find(
      (s) => s?.status === "ACTIVE",
    );
    if (active?.name) {
      const fake = { items: [{ handle: active.name.toLowerCase(), description: active.name }] };
      return {
        subscription: fake,
        configured: Boolean(
          process.env.SHOPIFY_APP_GID &&
            process.env.SHOPIFY_PARTNER_ORG_ID &&
            process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN,
        ),
        ...planFromSubscription(fake),
      };
    }
  } catch (error) {
    console.error("Admin API activeSubscriptions fallback failed:", error?.message || error);
  }

  const configured = Boolean(
    process.env.SHOPIFY_APP_GID &&
      process.env.SHOPIFY_PARTNER_ORG_ID &&
      process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN,
  );

  return {
    subscription: null,
    configured,
    ...planFromSubscription(null),
  };
}

export async function loader({ request }) {
  const { admin, session } = await authenticate.admin(request);

  const plan = await checkPlan({ admin, session });
  const pricingUrl = pricingPageUrl({ shop: session?.shop, appHandle: APP_HANDLE });

  // Plans first: no active plan (and plan check is configured)
  // -> send them to the in-app Plans page, not to admin.shopify.com.
  // Shops with a plan, or with the check not configured yet,
  // fall through to the dashboard below.
  if (plan.configured && !plan.subscription) {
    const url = new URL(request.url);
    const params = new URLSearchParams();
    for (const key of ["shop", "host", "embedded"]) {
      const value = url.searchParams.get(key);
      if (value) params.set(key, value);
    }
    const query = params.toString();
    return redirect(query ? `/app/plans?${query}` : "/app/plans");
  }

  const response = await admin.graphql(
    `#graphql
    query DashboardOrders {
      shop {
        name
        myshopifyDomain
      }
      orders(first: 20, sortKey: CREATED_AT, reverse: true) {
        edges {
          node {
            name
            createdAt
            displayFulfillmentStatus
            fulfillments(first: 5) {
              trackingInfo(first: 5) {
                company
                number
              }
            }
          }
        }
      }
    }`,
  );

  const data = await response.json();
  const shop = data?.data?.shop || {};
  const orders = (data?.data?.orders?.edges || []).map((edge) => {
    const node = edge.node;
    const tracking = node.fulfillments
      ?.flatMap((f) => f.trackingInfo || [])
      ?.find((t) => t?.number);
    return {
      name: node.name,
      createdAt: node.createdAt,
      status: node.displayFulfillmentStatus,
      carrier: tracking?.company || "—",
      trackingNumber: tracking?.number || "—",
    };
  });

  const shipped = orders.filter(
    (o) => o.status === "FULFILLED" || o.status === "PARTIALLY_FULFILLED",
  ).length;
  const awaiting = orders.filter((o) => o.status === "UNFULFILLED").length;
  const withTracking = orders.filter((o) => o.trackingNumber !== "—").length;

  const savedSettings = session?.shop
    ? await prisma.shopSettings.findUnique({ where: { shop: session.shop } })
    : null;
  const settings = {
    pageTitle: savedSettings?.pageTitle || DEFAULT_SETTINGS.pageTitle,
    helpText: savedSettings?.helpText || DEFAULT_SETTINGS.helpText,
    accentColor: savedSettings?.accentColor || DEFAULT_SETTINGS.accentColor,
  };

  return {
    shopName: shop.name || "Your store",
    shopDomain: shop.myshopifyDomain || "",
    stats: {
      total: orders.length,
      shipped,
      awaiting,
      withTracking,
    },
    orders,
    settings,
    currentPlan: plan.planName,
    planHandle: plan.planHandle,
    canCustomize: plan.canCustomize,
    hasSubscription: Boolean(plan.subscription),
    planConfigured: plan.configured,
    pricingUrl,
  };
}

export async function action({ request }) {
  const { admin, session } = await authenticate.admin(request);

  const plan = await checkPlan({ admin, session });
  if (!plan.canCustomize) {
    return { error: "Customization is on Growth and Pro. Upgrade your plan to change the tracking page branding." };
  }

  const formData = await request.formData();
  const pageTitle = (formData.get("pageTitle") || "").toString().trim() || DEFAULT_SETTINGS.pageTitle;
  const helpText = (formData.get("helpText") || "").toString().trim() || DEFAULT_SETTINGS.helpText;
  const accentColor = (formData.get("accentColor") || "").toString().trim() || DEFAULT_SETTINGS.accentColor;

  await prisma.shopSettings.upsert({
    where: { shop: session.shop },
    update: { pageTitle, helpText, accentColor },
    create: { shop: session.shop, pageTitle, helpText, accentColor },
  });

  return { saved: true };
}

function statusLabel(status) {
  switch (status) {
    case "FULFILLED":
      return "Shipped";
    case "PARTIALLY_FULFILLED":
      return "Partially shipped";
    case "UNFULFILLED":
      return "Awaiting shipment";
    default:
      return status || "—";
  }
}

function formatDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function Dashboard() {
  const { shopName, shopDomain, stats, orders, settings, currentPlan, canCustomize, hasSubscription, planConfigured, pricingUrl } = useLoaderData();
  const actionData = useActionData();
  const saved = actionData?.saved;
  const saveError = actionData?.error;
  const trackingUrl = shopDomain ? `https://${shopDomain}/apps/track` : "/apps/track";

  const [pageTitle, setPageTitle] = useState(settings?.pageTitle || "Track your order");
  const [helpText, setHelpText] = useState(
    settings?.helpText || "Enter your order number and email to see where your package is.",
  );
  const [accentColor, setAccentColor] = useState(settings?.accentColor || "#4f46e5");

  const rows = orders.map((order) => [
    order.name,
    formatDate(order.createdAt),
    statusLabel(order.status),
    order.carrier,
    order.trackingNumber,
  ]);

  return (
    <AppProvider i18n={enTranslations}>
    <Page
      title="DS TRACKING"
      subtitle={`Order tracking for ${shopName}`}
      primaryAction={{
        content: "View tracking page",
        url: trackingUrl,
        external: true,
      }}
    >
      <BlockStack gap="500">
        <Banner
          title="Your tracking page is live"
          tone="success"
          action={{ content: "Open /apps/track", url: trackingUrl, external: true }}
        >
          <p>
            Customers can track their orders at <strong>{trackingUrl}</strong>.
            Add that link to your store menu so they can find it.
          </p>
        </Banner>

        {!planConfigured && (
          <Banner title="Plan check not configured" tone="warning">
            <p>
              The Partner API vars are missing from .env, so I could not check your plan.
              Branding is locked until you add SHOPIFY_APP_GID, SHOPIFY_PARTNER_ORG_ID and
              SHOPIFY_PARTNER_API_ACCESS_TOKEN to .env — add them, do not replace .env.
            </p>
          </Banner>
        )}

        {planConfigured && !hasSubscription && (
          <Banner
            title="Choose a plan to unlock DS TRACKING"
            tone="warning"
            action={{ content: "View plans", url: pricingUrl, external: true }}
          >
            <p>
              No active plan was found for this shop. Pick Starter, Growth, or Pro on
              Shopify's pricing page — every plan starts with a 3-day free trial.
              Tracking still works, but customization is locked until you pick a plan.
            </p>
          </Banner>
        )}

        {saved && (
          <Banner title="Branding saved" tone="success">
            <p>Your tracking page title, help text and colour are saved. Customers will see them at /apps/track.</p>
          </Banner>
        )}

        {saveError && (
          <Banner title="Could not save" tone="critical">
            <p>{saveError}</p>
          </Banner>
        )}

        <InlineGrid columns={{ xs: 2, sm: 2, md: 4 }} gap="400">
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Recent orders
              </Text>
              <Text as="p" variant="headingLg">
                {stats.total}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Last 20 orders
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Shipped
              </Text>
              <Text as="p" variant="headingLg">
                {stats.shipped}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Fulfilled or partially fulfilled
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Awaiting shipment
              </Text>
              <Text as="p" variant="headingLg">
                {stats.awaiting}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Not shipped yet
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                With tracking number
              </Text>
              <Text as="p" variant="headingLg">
                {stats.withTracking}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Ready to track
              </Text>
            </BlockStack>
          </Card>
        </InlineGrid>

        <Layout>
          <Layout.Section>
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">
                  Recent orders
                </Text>
                {orders.length === 0 ? (
                  <Text as="p" tone="subdued">
                    No orders yet. Once you have orders, the most recent 20 will
                    show here with their carrier and tracking number.
                  </Text>
                ) : (
                  <DataTable
                    columnContentTypes={["text", "text", "text", "text", "text"]}
                    headings={["Order", "Date", "Status", "Carrier", "Tracking number"]}
                    rows={rows}
                  />
                )}
                <Text as="p" variant="bodySm" tone="subdued">
                  Customers can look up any of these orders on your tracking
                  page with their order number and email.
                </Text>
              </BlockStack>
            </Card>
          </Layout.Section>

          <Layout.Section variant="oneThird">
            <BlockStack gap="500">
              <Card>
                <BlockStack gap="300">
                  <Text as="h2" variant="headingMd">
                    Setup checklist
                  </Text>
                  <List type="bullet">
                    <List.Item>App installed on {shopName}</List.Item>
                    <List.Item>Tracking page live at /apps/track</List.Item>
                    <List.Item>Tracking page shows carrier and tracking number</List.Item>
                    <List.Item>Add /apps/track to your store menu</List.Item>
                  </List>
                  <Button url={trackingUrl} external>
                    Test the tracking page
                  </Button>
                </BlockStack>
              </Card>

              <Card>
                <Form method="post">
                  <BlockStack gap="300">
                    <Text as="h2" variant="headingMd">
                      Tracking page branding
                    </Text>
                    {!canCustomize && (
                      <Text as="p" variant="bodySm" tone="subdued">
                        Customization is on Growth and Pro. Starter uses the default branding.
                      </Text>
                    )}
                    <TextField
                      label="Page title"
                      name="pageTitle"
                      value={pageTitle}
                      onChange={setPageTitle}
                      disabled={!canCustomize}
                      autoComplete="off"
                    />
                    <TextField
                      label="Help text"
                      name="helpText"
                      value={helpText}
                      onChange={setHelpText}
                      disabled={!canCustomize}
                      multiline={2}
                      autoComplete="off"
                    />
                    <TextField
                      label="Accent colour"
                      name="accentColor"
                      value={accentColor}
                      onChange={setAccentColor}
                      disabled={!canCustomize}
                      helpText="Used for buttons and the progress bar on the tracking page."
                      autoComplete="off"
                    />
                    <Button variant="primary" submit disabled={!canCustomize}>
                      Save branding
                    </Button>
                    <Text as="p" variant="bodySm" tone="subdued">
                      Saved to the database for this shop. The tracking page
                      at /apps/track will use these settings.
                    </Text>
                  </BlockStack>
                </Form>
              </Card>

              <Card>
                <BlockStack gap="300">
                  <Text as="h2" variant="headingMd">
                    Your plan
                  </Text>
                  <Text as="p">
                    {currentPlan ? `Current plan: ${currentPlan}` : "No active plan yet"}
                  </Text>
                  <Button url={pricingUrl} external>
                    View plans
                  </Button>
                </BlockStack>
              </Card>

            </BlockStack>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
    </AppProvider>
  );
}

// Shopify needs React Router to catch thrown auth responses (session-token bounce),
// otherwise a fresh install shows a blank page with "200".
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
