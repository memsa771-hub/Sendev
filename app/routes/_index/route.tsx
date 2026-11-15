import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { redirect, Form, useActionData, useLoaderData } from "react-router";

import { login } from "../../shopify.server";
import { loginErrorMessage } from "./error.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const errors = loginErrorMessage(await login(request));

  return { errors };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const errors = actionData?.errors;

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Sendev: AI WhatsApp COD Alerts</h1>
        <p className={styles.text}>
          Confirm orders, verify cash on delivery and recover carts on WhatsApp.
        </p>
        {showForm && (
          <Form className={styles.form} method="post">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" placeholder="your-store.myshopify.com" autoComplete="off" />
              <span className={styles.hint}>{errors?.shop ?? "Enter your store's myshopify.com address"}</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>Confirm every order</strong>. Customers get a WhatsApp
            message as soon as they order, then shipping updates.
          </li>
          <li>
            <strong>Catch fake COD orders</strong>. Customers confirm or cancel
            cash-on-delivery orders with one tap.
          </li>
          <li>
            <strong>Recover abandoned carts</strong>. Opted-in shoppers get
            reminders with a personal discount code.
          </li>
        </ul>
      </div>
    </div>
  );
}
