// DS TRACKING — Professional merchant admin dashboard
// Route: app/routes/app._index.jsx
// This is what a merchant sees when they open DS TRACKING in Shopify admin.
//
// React Router template — use "react-router", NOT "@remix-run/*".
// Uses Polaris, so it looks native to Shopify admin.
// Loader uses authenticate.admin() and real order data from the store.
//
// What it shows:
// - Live tracking page link: https://<shop>/apps/track
// - Stats from the most recent 20 orders: total, shipped, awaiting shipment,
//   with tracking number
// - Recent orders table: order, date, status, carrier, tracking number
// - Setup checklist
// - Branding settings (saved for real to Prisma ShopSettings —
//   the tracking page in app/routes/proxy.jsx reads them)
// - Free app: no billing, no plans, no redirect. Branding is free
//   for every shop, and the dashboard always opens directly.

import { useState } from "react";
import { Form, useActionData, useLoaderData } from "react-router";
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

const DEFAULT_SETTINGS = {
  pageTitle: "Track your order",
  helpText: "Enter your order number and email to see where your package is.",
  accentColor: "#4f46e5",
};

export async function loader({ request }) {
  const { admin, session } = await authenticate.admin(request);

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

  // Branding saved in Prisma, one row per shop. Fall back to defaults
  // on a fresh install, before the merchant has saved anything.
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
  };
}

export async function action({ request }) {
  const { session } = await authenticate.admin(request);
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
  const { shopName, shopDomain, stats, orders, settings } = useLoaderData();
  const actionData = useActionData();
  const saved = actionData?.saved;
  const trackingUrl = shopDomain ? `https://${shopDomain}/apps/track` : "/apps/track";

  // Polaris TextField needs value + onChange to let you type.
  // defaultValue alone does not work in Polaris — that is why the
  // fields looked empty and would not accept typing.
  // The Form below still submits these values to the action() above.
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

        {saved && (
          <Banner title="Branding saved" tone="success">
            <p>Your tracking page title, help text and colour are saved. Customers will see them at /apps/track.</p>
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
                  Test it with order #1003. The tracking page should show
                  99 Minutos: TEST123456 for that order.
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
                    <List.Item>Test order #1003 works</List.Item>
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
                    <TextField
                      label="Page title"
                      name="pageTitle"
                      value={pageTitle}
                      onChange={setPageTitle}
                      autoComplete="off"
                    />
                    <TextField
                      label="Help text"
                      name="helpText"
                      value={helpText}
                      onChange={setHelpText}
                      multiline={2}
                      autoComplete="off"
                    />
                    <TextField
                      label="Accent colour"
                      name="accentColor"
                      value={accentColor}
                      onChange={setAccentColor}
                      helpText="Used for buttons and the progress bar on the tracking page."
                      autoComplete="off"
                    />
                    <Button variant="primary" submit>
                      Save branding
                    </Button>
                    <Text as="p" variant="bodySm" tone="subdued">
                      Saved to the database for this shop. The tracking page
                      at /apps/track will use these settings.
                    </Text>
                  </BlockStack>
                </Form>
              </Card>

            </BlockStack>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
    </AppProvider>
  );
}
