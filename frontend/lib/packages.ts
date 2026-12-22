import { cache } from "react";

import { serverGet, serverGetOrNull } from "@/lib/api/server";
import type { PackageCard, PackageDetail } from "@/types/packages";

export type PackagePlacement = "slider" | "notices";

/** Live offer packages (published, with at least one published item). A failure shows none. */
export const getPackages = cache(async (placement?: PackagePlacement): Promise<PackageCard[]> => {
  try {
    return await serverGet<PackageCard[]>("/packages/", placement ? { placement } : undefined);
  } catch {
    return [];
  }
});

export const getPackage = cache((slug: string) => serverGetOrNull<PackageDetail>(`/packages/${encodeURIComponent(slug)}/`));
