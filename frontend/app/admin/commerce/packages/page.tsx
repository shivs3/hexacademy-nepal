import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PackagesList } from "@/components/commerce/admin/packages-list";
import { PageHeader } from "@/components/ui/feedback";
import { requireStaff } from "@/lib/auth";
import { hasPerm } from "@/lib/permissions";

export const metadata: Metadata = { title: "Offer packages" };

export default async function PackagesAdminPage() {
  const user = await requireStaff();
  if (!hasPerm(user, "commerce.manage_packages")) redirect("/admin");
  return (
    <>
      <PageHeader
        title="Offer packages"
        description="Sell several courses and exams together at one price. Published packages appear in the home page slider and, if you choose, on the Notices page."
      />
      <PackagesList />
    </>
  );
}
