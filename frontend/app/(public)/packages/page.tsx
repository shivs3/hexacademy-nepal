import { Package as PackageIcon } from "lucide-react";
import type { Metadata } from "next";

import { PackageCard } from "@/components/commerce/package-card";
import { EmptyState } from "@/components/ui/feedback";
import { buildMetadata, getSiteSettings } from "@/lib/cms";
import { getPackages } from "@/lib/packages";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettings();
  return buildMetadata(settings, {
    title: "Offer packages",
    seo: { meta_description: `Courses and exams bundled at one price from ${settings.site_name}.` },
    path: "/packages",
  });
}

export default async function PackagesPage() {
  const packages = await getPackages();
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6">
      <header className="max-w-2xl">
        <h1 className="text-4xl font-bold">Offer packages</h1>
        <p className="mt-3 text-lg text-muted">Courses and exams together, at one price.</p>
      </header>
      {packages.length === 0 ? (
        <EmptyState className="mt-10" icon={PackageIcon} title="No packages right now" description="Check back later for new offers." />
      ) : (
        <ul className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {packages.map((pkg) => (
            <li key={pkg.id}>
              <PackageCard pkg={pkg} headingLevel="h2" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
