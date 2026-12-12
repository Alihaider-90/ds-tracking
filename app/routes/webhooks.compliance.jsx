// DS TRACKING — Mandatory GDPR / compliance webhooks
// Route file: app/routes/webhooks.compliance.jsx
// URL: /webhooks/compliance
//
// Handles the three compliance topics Shopify requires for
// App Store apps:
//   customers/data_request
//   customers/redact
//   shop/redact
//
// What DS TRACKING actually stores (prisma/schema.prisma):
//   Session      — merchant shop session (shop domain, access token)
//   ShopSettings — merchant branding (page title, help text, colour)
// It does NOT store customer names, emails, or orders. The tracking
// page looks an order up live from Shopify and does not save it.
// So there is no customer data to export or erase; the handlers
// below acknowledge those requests, and shop/redact erases the
// shop's own rows.
//
// authenticate.webhook verifies Shopify's HMAC signature and
// throws a 401 response for an invalid signature — that is the
// behaviour Shopify's compliance checker expects, so do not
// catch and swallow it.

import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const action = async ({ request }) => {
  const { topic, shop } = await authenticate.webhook(request);

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
      // No customer data is stored by DS TRACKING, so there is
      // nothing to provide. Do not log the payload — it contains
      // the customer's email address.
      console.log(`Compliance: customers/data_request for ${shop} — no customer data stored`);
      break;

    case "CUSTOMERS_REDACT":
      // No customer data is stored by DS TRACKING, so there is
      // nothing to erase. Do not log the payload.
      console.log(`Compliance: customers/redact for ${shop} — no customer data stored`);
      break;

    case "SHOP_REDACT":
      // Erase everything DS TRACKING holds for this shop.
      await prisma.shopSettings.deleteMany({ where: { shop } });
      await prisma.session.deleteMany({ where: { shop } });
      console.log(`Compliance: shop/redact for ${shop} — shop data erased`);
      break;

    default:
      console.log(`Compliance: unexpected topic ${topic} for ${shop}`);
      break;
  }

  return new Response();
};
