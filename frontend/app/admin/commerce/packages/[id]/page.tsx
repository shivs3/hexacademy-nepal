import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { PackageEditor } from "@/components/commerce/admin/package-editor";
import { requireStaff } from "@/lib/auth";
import { hasPerm } from "@/lib/permissions";

export const metadata: Metadata = { title: "Offer package" };

type Props = { params: Promise<{ id: string }> };

export default async function PackageEditorPage({ params }: Props) {
  const user = await requireStaff();
  if (!hasPerm(user, "commerce.manage_packages")) redirect("/admin");
  const { id } = await params;
  if (id !== "new" && !/^\d+$/.test(id)) notFound();
  return <PackageEditor packageId={id === "new" ? null : Number(id)} canUpload={hasPerm(user, "cms.manage_media")} />;
}
