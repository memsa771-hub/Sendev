// The app installs from the Shopify App Store or admin only, so there is no login form.
// Anyone who lands here is sent to the public home page.
import { redirect, type LoaderFunctionArgs } from "react-router";

export const loader = ({ request }: LoaderFunctionArgs) => {
  const shop = new URL(request.url).searchParams.get("shop");
  return redirect(shop ? `/app?shop=${encodeURIComponent(shop)}` : "/");
};
