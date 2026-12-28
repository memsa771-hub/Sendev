// Public privacy policy (linked from the Shopify App Store listing and the app's footer).
import type { MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { PublicPage, publicStyles as styles } from "../components/PublicPage";

export const meta: MetaFunction = () => [{ title: "Privacy policy · Sendev: Smart WA Automation" }];

export const loader = async () => ({ contact: process.env.SUPPORT_EMAIL || null });

const UPDATED = "17 December 2026";

export default function Privacy() {
  const { contact } = useLoaderData<typeof loader>();
  const email = contact ? <a href={`mailto:${contact}`}>{contact}</a> : <a href="https://sendev.org">sendev.org</a>;
  return (
    <PublicPage>
      <article className={styles.doc}>
        <h1>Privacy policy</h1>
        <p className={styles.muted}>Sendev: Smart WA Automation · last updated {UPDATED}</p>

        <p>
          Sendev: Smart WA Automation (&quot;the app&quot;, &quot;we&quot;) is a Shopify app made by Sendev. It sends WhatsApp
          messages about orders on behalf of the Shopify stores that install it (&quot;merchants&quot;). This policy explains what
          personal information the app handles, why, and how merchants and their customers can control it.
        </p>

        <h2>Information we handle</h2>
        <ul>
          <li><b>About the merchant:</b> the store&apos;s Shopify domain, name, country and city, the plan chosen, app settings, the access token Shopify gives the app and, when the store connects its own WhatsApp number, that number&apos;s Meta account IDs, access token and App secret.</li>
          <li><b>About the merchant&apos;s customers</b>, received from Shopify when an order is placed, fulfilled or a checkout is abandoned: name, phone number, order number and total, payment method, city, the items in an abandoned checkout and, when a customer asks to change it, the shipping address.</li>
          <li><b>WhatsApp messages:</b> the messages the app sends, their delivery and read status, the buttons customers tap and the messages customers send to the store&apos;s WhatsApp number.</li>
          <li><b>Marketing consent:</b> whether a customer signed up for or unsubscribed from WhatsApp offers, when and how.</li>
        </ul>

        <h2>How we use it</h2>
        <ul>
          <li>To send order confirmations, cash-on-delivery checks, shipping updates, cart reminders, review requests and campaigns the merchant switched on.</li>
          <li>To update the merchant&apos;s Shopify orders (for example tag an order Confirmed or cancel it when the customer asks).</li>
          <li>To show the merchant a message log, inbox and reports, and to bill the merchant&apos;s plan through Shopify.</li>
        </ul>
        <p>Marketing messages (cart reminders and campaigns) are only sent to customers who signed up for WhatsApp offers. A customer can reply STOP at any time to stop them.</p>

        <h2>Who we share it with</h2>
        <ul>
          <li><b>Meta (WhatsApp Business Platform)</b>, to deliver WhatsApp messages: the customer&apos;s phone number and the message content.</li>
          <li><b>Anthropic (Claude)</b>, only when the merchant uses AI Command: store statistics and message statuses needed to answer the question, not customer names or phone numbers. A merchant who adds their own AI key sends this to the provider of that key instead.</li>
          <li><b>Our hosting provider</b>, which stores the app&apos;s database on our behalf.</li>
        </ul>
        <p>We do not sell personal information or use it for advertising.</p>

        <h2>How long we keep it</h2>
        <ul>
          <li>The text of WhatsApp messages is removed after 90 days at most; delivery records stay for the merchant&apos;s reports.</li>
          <li>When a merchant uninstalls the app, Shopify asks us to delete the store&apos;s data 48 hours later, and we delete it, including all customer information. Billing and security records without customer data are kept as required for accounting.</li>
          <li>When a customer asks a merchant to delete their data, Shopify forwards the request to us and we delete that customer&apos;s information.</li>
        </ul>

        <h2>Security</h2>
        <p>Data is sent over HTTPS. WhatsApp access tokens, Meta App secrets and merchants&apos; AI keys are also encrypted in our database, and database backups are encrypted. Access to the database and admin tools is limited to our team.</p>

        <h2>Data processing terms for merchants</h2>
        <p>By installing the app, the merchant and Sendev agree to the following for the personal data of the merchant&apos;s customers:</p>
        <ul>
          <li>The merchant controls the data. Sendev processes it only to provide the app&apos;s features the merchant switches on, and never for its own purposes, advertising or sale.</li>
          <li>Only the data listed above is used: the customer&apos;s name, phone number, address and order details. Email addresses are not used.</li>
          <li>Sendev uses only the service providers listed above, and requires them to protect the data.</li>
          <li>Access is limited to Sendev staff who need it, with named accounts, and is logged.</li>
          <li>If a security incident affects the merchant&apos;s data, Sendev tells the merchant without undue delay, and within 72 hours of becoming aware of it.</li>
          <li>Sendev helps the merchant answer customers&apos; requests to see or delete their data, and deletes the store&apos;s data after the app is uninstalled, as described above.</li>
        </ul>

        <h2>Your rights</h2>
        <p>
          Customers: to see or delete the information a store holds about you, contact the store you ordered from; Shopify passes
          the request to us. Merchants: you can export your data from the app and ask us questions at any time.
        </p>

        <h2>Contact</h2>
        <p>Questions about this policy or your data: {email}.</p>
      </article>
    </PublicPage>
  );
}
