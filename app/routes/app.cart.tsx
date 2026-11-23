// Moved: Cart recovery is now a tab in Orders & COD.
import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { redirect } = await authenticate.admin(request);
  throw redirect(`/app/cod/cart${new URL(request.url).search}`);
};
