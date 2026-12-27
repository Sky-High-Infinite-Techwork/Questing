// Tells search engines to stay away from every site that isn't the live one.
import type { MetadataRoute } from "next";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const rule = process.env.QUESTING_SITE === "live" ? { allow: "/" } : { disallow: "/" };
  return { rules: { userAgent: "*", ...rule } };
}
