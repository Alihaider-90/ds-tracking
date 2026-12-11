import { redirect, Form, useActionData, useLoaderData } from "react-router";
import { login } from "../../shopify.server";
import { loginErrorMessage } from "./error.server";
import styles from "./styles.module.css";

export const loader = async ({ request }) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export const action = async ({ request }) => {
  const errors = loginErrorMessage(await login(request));

  return { errors };
};

export default function App() {
  const { showForm } = useLoaderData();
  const actionData = useActionData();
  const errors = actionData?.errors;

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>DS TRACKING</h1>
        <p className={styles.text}>
          A branded order tracking page for your store, so customers can
          check where their package is without emailing you.
        </p>
        {showForm && (
          <Form className={styles.form} method="post">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>{errors?.shop ?? "e.g: my-shop-domain.myshopify.com"}</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>Tracking page on your store</strong>. Customers track
            orders at yourstore.com/apps/track with their order number and
            email.
          </li>
          <li>
            <strong>Carrier and tracking number</strong>. Shows the carrier,
            tracking number and delivery timeline for every shipped order.
          </li>
          <li>
            <strong>Your branding</strong>. Customise the page title, help
            text and accent colour to match your store.
          </li>
        </ul>
      </div>
    </div>
  );
}