// DS TRACKING — Plans page (in-app)
// Route: app/routes/app.plans.jsx
// NEW FILE — do not replace any other file with this.
//
// This is the 2nd page in the left menu, replacing "Additional page".
// It shows the 3 Shopify App Pricing plans, and a button to
// Shopify's hosted pricing page where the merchant actually picks
// a plan. It does NOT create charges in code — plans are set up
// in Partner Dashboard, Shopify handles payment / trial.
//
//   Starter $5  = basic tracking only, NO customization
//   Growth  $15 = Starter + full customization
//   Pro     $30 = Growth + higher order limit, no DS TRACKING branding
//   All plans: 3-day trial. No email notifications. No yearly plans.
//
// When a shop with no active plan opens the app, the dashboard
// sends them here first (see app._index.jsx loader).
// This page itself never redirects, so there is no loop.

import { useLoaderData, useNavigate, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import {
  AppProvider,
  Banner,
  BlockStack,
  Button,
  Card,
  InlineGrid,
  Page,
  Text,
} from "@shopify/polaris";
import enTranslations from "@shopify/polaris/locales/en.json";
import { authenticate } from "../shopify.server";
import {
  getActiveSubscription,
  planFromSubscription,
  pricingPageUrl,
} from "../billing.server";

const APP_HANDLE = process.env.SHOPIFY_APP_HANDLE || "ds-tracking";

const PLANS = [
  {
    name: "Starter",
    price: "$5",
    per: "/month",
    tagline: "FOR SMALL STORES",
    description: "Basic order tracking for your store.",
    features: ["Basic tracking page", "Order number + email lookup", "3 days free trial"],
    popular: false,
  },
  {
    name: "Growth",
    price: "$15",
    per: "/month",
    tagline: "FOR GROWING STORES",
    description: "Tracking plus full customization.",
    features: [
      "Everything in Starter",
      "Full customization: page title, help text, accent colour",
      "3 days free trial",
    ],
    popular: true,
  },
  {
    name: "Pro",
    price: "$30",
    per: "/month",
    tagline: "FOR HIGH-VOLUME STORES",
    description: "Everything in Growth, for bigger stores.",
    features: [
      "Everything in Growth",
      "Higher order limit",
      "No DS TRACKING branding on the tracking page",
      "3 days free trial",
    ],
    popular: false,
  },
];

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
    return { subscription, ...planFromSubscription(subscription) };
  }

  // Fallback — same as dashboard: Partner API can return nothing
  // right after a plan is picked, Admin API sees it sooner.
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
      return { subscription: fake, ...planFromSubscription(fake) };
    }
  } catch {
    // Fall through to no subscription.
  }

  return { subscription: null, ...planFromSubscription(null) };
}

export async function loader({ request }) {
  const { admin, session } = await authenticate.admin(request);
  const plan = await checkPlan({ admin, session });
  const pricingUrl = pricingPageUrl({ shop: session?.shop, appHandle: APP_HANDLE });

  return {
    currentPlan: plan.planName,
    hasSubscription: Boolean(plan.subscription),
    pricingUrl,
  };
}

export default function Plans() {
  const { currentPlan, hasSubscription, pricingUrl } = useLoaderData();
  const navigate = useNavigate();

  return (
    <AppProvider i18n={enTranslations}>
    <Page
      title="Choose your plan"
      subtitle="No free plan — every plan starts with a 3-day free trial."
      primaryAction={{ content: "Back to dashboard", onAction: () => navigate("/app") }}
    >
      <BlockStack gap="500">
        {hasSubscription ? (
          <Banner title={`Current plan: ${currentPlan}`} tone="success">
            <p>
              You are on {currentPlan}. To change plan, pick a different one on
              Shopify's pricing page, then come back here.
            </p>
          </Banner>
        ) : (
          <Banner title="Pick a plan to unlock DS TRACKING" tone="warning">
            <p>
              Choose Starter, Growth, or Pro below. You will pick it on
              Shopify's pricing page, then you will come back to the dashboard.
            </p>
          </Banner>
        )}

        <InlineGrid columns={{ xs: 1, sm: 1, md: 3 }} gap="400">
          {PLANS.map((plan) => {
            const isCurrent = currentPlan === plan.name;
            return (
              <Card key={plan.name}>
                <BlockStack gap="300">
                  {plan.popular && (
                    <Text as="p" variant="bodySm" tone="success">
                      <strong>MOST POPULAR</strong>
                    </Text>
                  )}
                  <Text as="h2" variant="headingMd">
                    {plan.name}
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    {plan.tagline}
                  </Text>
                  <Text as="p" variant="bodySm">
                    {plan.description}
                  </Text>
                  <Text as="p" variant="headingXl">
                    {plan.price}
                    <Text as="span" variant="bodyMd" tone="subdued">
                      {" "}
                      {plan.per}
                    </Text>
                  </Text>
                  <Text as="p" variant="bodySm" tone="success">
                    Get your first 3 days free
                  </Text>
                  <BlockStack gap="100">
                    {plan.features.map((feature) => (
                      <Text key={feature} as="p" variant="bodySm">
                        ✓ {feature}
                      </Text>
                    ))}
                  </BlockStack>
                  <Button
                    variant={isCurrent ? "secondary" : "primary"}
                    url={pricingUrl}
                    external
                    disabled={isCurrent}
                  >
                    {isCurrent ? "Current plan" : `Choose ${plan.name}`}
                  </Button>
                </BlockStack>
              </Card>
            );
          })}
        </InlineGrid>

        <Text as="p" variant="bodySm" tone="subdued">
          Prices in USD. After your 3-day trial, you are charged monthly until you cancel.
          No email notifications in any plan.
        </Text>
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
