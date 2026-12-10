// DS TRACKING — Professional tracking page (FIXED for App Proxy)
// Route: app/routes/proxy.jsx
// Served by the App Proxy at /apps/track
//
// FIX 1 — React Router template, NOT Remix:
//   Use "react-router", NOT "@remix-run/node" / "@remix-run/react".
//   Return plain objects from the loader.
//
// FIX 2 — App Proxy only supports GET, NOT POST:
//   The page loads fine with GET, but a POST form submit to /apps/track
//   gives Shopify's "Something went wrong. 404 Not Found".
//   So the form MUST be method="get" and the lookup MUST live in
//   loader(), reading orderNumber/email from the URL.
//   There is NO action() in this file on purpose.
//
// FIX 3 — Do NOT use React Router <Form> here:
//   <Form> does client-side navigation to the app's internal route,
//   /proxy, so after submit the browser went to
//   ds-tracking-test.myshopify.com/proxy?orderNumber=1003&email=...
//   and Shopify storefront gave a 404 Page not found.
//   Use a plain HTML <form action="/apps/track" method="get"> instead,
//   so the browser does a full reload through the App Proxy.

import { useLoaderData } from "react-router";
import { useState } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

const DEFAULT_SETTINGS = {
  pageTitle: "Track your order",
  helpText: "Enter your order number and email to see where your package is.",
  accentColor: "#4f46e5",
};

// ---------------------------------------------------------------------------
// Loader: get the shop name, and if orderNumber + email are in the URL,
// look up the order and verify the email.
// ---------------------------------------------------------------------------
export async function loader({ request }) {
  const { admin, session } = await authenticate.public.appProxy(request);
  const url = new URL(request.url);
  const rawOrderNumber = (url.searchParams.get("orderNumber") || "").trim();
  const email = (url.searchParams.get("email") || "").trim().toLowerCase();
  const orderNumber = rawOrderNumber.replace(/^#/, "").trim();

  // Branding saved by the merchant in admin (app/routes/app._index.jsx).
  // App Proxy passes ?shop=..., and the appProxy session also has the shop.
  // Fall back to defaults on a fresh install, before anything is saved.
  const shopDomain = session?.shop || url.searchParams.get("shop") || "";
  let settings = DEFAULT_SETTINGS;
  if (shopDomain) {
    try {
      const saved = await prisma.shopSettings.findUnique({ where: { shop: shopDomain } });
      if (saved) {
        settings = {
          pageTitle: saved.pageTitle || DEFAULT_SETTINGS.pageTitle,
          helpText: saved.helpText || DEFAULT_SETTINGS.helpText,
          accentColor: saved.accentColor || DEFAULT_SETTINGS.accentColor,
        };
      }
    } catch {
      // Database not ready yet — keep the defaults, tracking can still work.
    }
  }

  let shopName = "Your Store";
  try {
    const shopResponse = await admin.graphql(
      `#graphql
      query ShopName {
        shop {
          name
        }
      }`,
    );
    const shopData = await shopResponse.json();
    shopName = shopData?.data?.shop?.name || shopName;
  } catch {
    // Keep the fallback shop name — tracking can still work.
  }

  // First visit: no search yet, just show the form.
  if (!rawOrderNumber && !email) {
    return { shopName, settings, result: null, orderNumber: "", email: "" };
  }

  if (!orderNumber || !email) {
    return {
      shopName,
    settings,
      result: {
        ok: false,
        code: "MISSING_FIELDS",
        message: "Please enter your order number and email address.",
      },
      orderNumber,
      email,
    };
  }

  const response = await admin.graphql(
    `#graphql
    query GetOrderByName($query: String!) {
      orders(first: 1, query: $query) {
        edges {
          node {
            id
            name
            email
            createdAt
            displayFulfillmentStatus
            fulfillments(first: 5) {
              trackingInfo(first: 5) {
                company
                number
                url
              }
            }
          }
        }
      }
    }`,
    { variables: { query: `name:${orderNumber}` } },
  );

  const data = await response.json();
  const order = data?.data?.orders?.edges?.[0]?.node;

  if (!order) {
    return {
      shopName,
    settings,
      result: {
        ok: false,
        code: "NOT_FOUND",
        message: "We couldn't find that order. Check the order number and try again.",
      },
      orderNumber,
      email,
    };
  }

  if ((order.email || "").toLowerCase() !== email) {
    return {
      shopName,
    settings,
      result: {
        ok: false,
        code: "EMAIL_MISMATCH",
        message: "That email doesn't match this order. Please check it and try again.",
      },
      orderNumber,
      email,
    };
  }

  const tracking = order.fulfillments
    ?.flatMap((f) => f.trackingInfo || [])
    ?.find((t) => t?.number);

  if (!order.fulfillments?.length) {
    return {
      shopName,
    settings,
      result: {
        ok: false,
        code: "NOT_SHIPPED",
        orderName: order.name,
        orderDate: order.createdAt,
        message: "Your order is confirmed, but it hasn't shipped yet. Check back soon.",
      },
      orderNumber,
      email,
    };
  }

  if (!tracking) {
    return {
      shopName,
    settings,
      result: {
        ok: false,
        code: "NO_TRACKING",
        orderName: order.name,
        orderDate: order.createdAt,
        message: "Your order has shipped, but no tracking number was added yet.",
      },
      orderNumber,
      email,
    };
  }

  return {
    shopName,
    settings,
    result: {
      ok: true,
      orderName: order.name,
      orderDate: order.createdAt,
      fulfillmentStatus: order.displayFulfillmentStatus,
      carrier: tracking.company || "Carrier",
      trackingNumber: tracking.number,
      trackingUrl: tracking.url || null,
    },
    orderNumber,
    email,
  };
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------
const STEPS = ["Order placed", "Shipped", "Out for delivery", "Delivered"];

function stepIndexFor(status) {
  switch (status) {
    case "UNFULFILLED":
      return 0;
    case "PARTIALLY_FULFILLED":
    case "FULFILLED":
      return 1;
    default:
      return 1;
  }
}

function formatDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function TrackOrder() {
  const { shopName, settings, result, orderNumber, email } = useLoaderData();
  const [copied, setCopied] = useState(false);
  const accent = settings?.accentColor || "#4f46e5";
  const pageTitle = settings?.pageTitle || "Track your order";
  const helpText =
    settings?.helpText || "Enter your order number and email to see where your package is.";

  const currentStep = result?.ok ? stepIndexFor(result.fulfillmentStatus) : 0;

  const copyTrackingNumber = async () => {
    if (!result?.trackingNumber) return;
    try {
      await navigator.clipboard.writeText(result.trackingNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (older browsers) — user can still select the text.
    }
  };

  return (
    <div className="track-page">
      <style>{`
        * { box-sizing: border-box; }
        .track-page {
          min-height: 100vh;
          margin: 0;
          padding: 48px 16px 64px;
          background: #f6f7f9;
          color: #111827;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        }
        .track-wrap { max-width: 680px; margin: 0 auto; }
        .track-brand { text-align: center; margin-bottom: 24px; }
        .track-badge {
          display: inline-block;
          padding: 6px 12px;
          border-radius: 999px;
          background: #eef2ff;
          color: #4f46e5;
          font-size: 12px;
          font-weight: 700;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }
        .track-brand h1 {
          margin: 14px 0 8px;
          font-size: 32px;
          line-height: 1.15;
          font-weight: 800;
          letter-spacing: -0.02em;
        }
        .track-brand p { margin: 0; color: #6b7280; font-size: 16px; line-height: 1.5; }
        .track-card {
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-radius: 16px;
          box-shadow: 0 10px 30px rgba(17, 24, 39, 0.06);
          padding: 28px;
        }
        .track-form label {
          display: block;
          margin: 0 0 6px;
          font-size: 14px;
          font-weight: 600;
        }
        .track-form input {
          width: 100%;
          padding: 13px 14px;
          border: 1px solid #d1d5db;
          border-radius: 10px;
          font-size: 15px;
          outline: none;
          background: #fff;
        }
        .track-form input:focus { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.15); }
        .track-field { margin-bottom: 16px; }
        .track-hint { margin: -8px 0 16px; color: #6b7280; font-size: 13px; }
        .track-button {
          width: 100%;
          padding: 14px;
          border: 0;
          border-radius: 10px;
          background: #111827;
          color: #fff;
          font-size: 16px;
          font-weight: 700;
          cursor: pointer;
        }
        .track-button:hover { background: #1f2937; }
        .track-button:disabled { opacity: 0.65; cursor: wait; }
        .track-note { margin: 16px 0 0; text-align: center; color: #6b7280; font-size: 13px; }
        .track-alert {
          display: flex;
          gap: 12px;
          margin-top: 20px;
          padding: 16px;
          border-radius: 12px;
          font-size: 15px;
          line-height: 1.5;
        }
        .track-alert.info { background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; }
        .track-alert.error { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
        .track-result { margin-top: 20px; }
        .track-order-head {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 16px;
          padding-bottom: 20px;
          border-bottom: 1px solid #e5e7eb;
        }
        .track-order-head h2 { margin: 0 0 4px; font-size: 20px; }
        .track-order-head p { margin: 0; color: #6b7280; font-size: 14px; }
        .track-status {
          flex-shrink: 0;
          padding: 6px 12px;
          border-radius: 999px;
          background: #dcfce7;
          color: #166534;
          font-size: 13px;
          font-weight: 700;
        }
        .track-progress { height: 8px; margin: 24px 0 20px; border-radius: 999px; background: #e5e7eb; overflow: hidden; }
        .track-progress-fill { height: 100%; border-radius: 999px; background: #4f46e5; transition: width 0.4s ease; }
        .track-steps { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 24px; }
        .track-step { font-size: 12px; font-weight: 600; color: #9ca3af; text-align: center; }
        .track-step.active { color: #111827; }
        .track-step.done { color: #4f46e5; }
        .track-detail {
          display: flex;
          justify-content: space-between;
          gap: 16px;
          padding: 14px 0;
          border-top: 1px solid #f3f4f6;
          font-size: 15px;
        }
        .track-detail span:first-child { color: #6b7280; }
        .track-detail span:last-child { font-weight: 600; text-align: right; }
        .track-number { display: flex; align-items: center; gap: 8px; }
        .track-copy {
          padding: 6px 10px;
          border: 1px solid #d1d5db;
          border-radius: 8px;
          background: #fff;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
        }
        .track-carrier-link {
          display: inline-block;
          margin-top: 20px;
          padding: 12px 18px;
          border-radius: 10px;
          background: #4f46e5;
          color: #fff;
          font-weight: 700;
          text-decoration: none;
        }
        .track-carrier-link:hover { background: #4338ca; }
        .track-footer { margin-top: 24px; text-align: center; color: #9ca3af; font-size: 13px; }
        @media (max-width: 560px) {
          .track-page { padding: 28px 12px 48px; }
          .track-brand h1 { font-size: 26px; }
          .track-card { padding: 20px; }
          .track-steps { font-size: 11px; }
        }
      `}</style>

      <div className="track-wrap">
        <div className="track-brand">
          <span className="track-badge" style={{ color: accent }}>Order Tracking</span>
          <h1>{pageTitle}</h1>
          <p>{helpText}</p>
        </div>

        <div className="track-card">
          <form method="get" action="/apps/track" className="track-form">
            <div className="track-field">
              <label htmlFor="orderNumber">Order number</label>
              <input
                id="orderNumber"
                name="orderNumber"
                type="text"
                placeholder="e.g. 1003"
                autoComplete="off"
                defaultValue={orderNumber}
                required
              />
            </div>
            <p className="track-hint">You will find this in your order confirmation email.</p>

            <div className="track-field">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                name="email"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                defaultValue={email}
                required
              />
            </div>

            <button className="track-button" type="submit">
              Track my order
            </button>
          </form>

          <p className="track-note">
            Tracking for orders from {shopName}. Your details are only used to find your order.
          </p>

          {result && !result.ok && (
            <div className={`track-alert ${result.code === "NOT_SHIPPED" || result.code === "NO_TRACKING" ? "info" : "error"}`} role="alert">
              <span aria-hidden="true">{result.code === "NOT_SHIPPED" || result.code === "NO_TRACKING" ? "ℹ️" : "⚠️"}</span>
              <span>
                {result.orderName ? <strong>{result.orderName} — </strong> : null}
                {result.message}
              </span>
            </div>
          )}

          {result?.ok && (
            <div className="track-result">
              <div className="track-order-head">
                <div>
                  <h2>Order {result.orderName}</h2>
                  <p>Placed on {formatDate(result.orderDate)}</p>
                </div>
                <span className="track-status">Shipped</span>
              </div>

              <div className="track-progress" aria-hidden="true">
                <div
                  className="track-progress-fill"
                  style={{ width: `${((currentStep + 1) / STEPS.length) * 100}%`, background: accent }}
                />
              </div>

              <div className="track-steps">
                {STEPS.map((step, index) => (
                  <div
                    key={step}
                    className={`track-step ${index < currentStep ? "done" : index === currentStep ? "active" : ""}`}
                  >
                    {index < currentStep ? "✓ " : ""}
                    {step}
                  </div>
                ))}
              </div>

              <div className="track-detail">
                <span>Carrier</span>
                <span>{result.carrier}</span>
              </div>
              <div className="track-detail">
                <span>Tracking number</span>
                <span className="track-number">
                  {result.trackingNumber}
                  <button type="button" className="track-copy" onClick={copyTrackingNumber}>
                    {copied ? "Copied" : "Copy"}
                  </button>
                </span>
              </div>
              <div className="track-detail">
                <span>Status</span>
                <span>Your package is on its way</span>
              </div>

              {result.trackingUrl && (
                <a className="track-carrier-link" href={result.trackingUrl} target="_blank" rel="noreferrer" style={{ background: accent }}>
                  Track on {result.carrier} →
                </a>
              )}
            </div>
          )}
        </div>

        <p className="track-footer">Need help? Contact {shopName} support and quote your order number.</p>
      </div>
    </div>
  );
}
