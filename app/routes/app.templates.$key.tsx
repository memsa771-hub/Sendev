// Moved: Templates are now in Settings.
import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { redirect } = await authenticate.admin(request);
  throw redirect(`/app/settings/templates/${params.key}${new URL(request.url).search}`);
};
