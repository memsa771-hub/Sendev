// Any unknown address inside the app shows a "not found" page with a way back.
import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { useT } from "../components/admin";
import { Section } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

export default function NotFound() {
  const t = useT();
  return (
    <s-page heading="Page not found">
      <Section>
        <s-stack gap="base">
          <s-paragraph>This page doesn&apos;t exist or was moved.</s-paragraph>
          <s-stack direction="inline" gap="small">
            <s-button variant="primary" href="/app">{t("Home")}</s-button>
            <s-button href="/app/settings">{t("Settings")}</s-button>
          </s-stack>
        </s-stack>
      </Section>
    </s-page>
  );
}
