// Public home page. Merchants install and open the app from Shopify (App Store or admin), so this page never
// asks for a store address: requests that carry ?shop= go straight into the embedded app.
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { redirect } from "react-router";
import { PublicPage, publicStyles as styles } from "../../components/PublicPage";

export const meta: MetaFunction = () => [
  { title: "Sendev: Smart WA Automation" },
  { name: "description", content: "WhatsApp order confirmation, COD verification and cart recovery for Shopify stores." },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (url.searchParams.get("shop")) throw redirect(`/app?${url.searchParams.toString()}`);
  return null;
};

export default function Home() {
  return (
    <PublicPage>
      <section className={styles.hero}>
        <div>
          <h1 className={styles.heading}>WhatsApp order confirmation for Shopify</h1>
          <p className={styles.lead}>
            Confirm every order on WhatsApp, verify cash-on-delivery orders with one tap, send shipping updates and
            recover abandoned carts, all through Meta&apos;s official WhatsApp Cloud API.
          </p>
          <p className={styles.note}>Install Sendev from the Shopify App Store, then open it from your Shopify admin.</p>
        </div>
        <img src="/icon-512.png" alt="Sendev logo" width={300} height={300} />
      </section>
      <ul className={styles.features}>
        <li><strong>Confirm every order</strong>Customers get a WhatsApp message as soon as they order, then a shipping update.</li>
        <li><strong>Stop fake COD orders</strong>Customers confirm or cancel cash-on-delivery orders with one tap; the order is tagged in Shopify.</li>
        <li><strong>Recover carts</strong>Shoppers who signed up for WhatsApp offers get reminders, with optional single-use discount codes.</li>
      </ul>
    </PublicPage>
  );
}
