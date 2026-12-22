"use client";

import { Package as PackageIcon, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { LoadError, Pager, SearchBox, TableSkeleton, th, theadClass } from "@/components/cms/admin/list-parts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge, EmptyState } from "@/components/ui/feedback";
import { Label, Select } from "@/components/ui/input";
import { useApiResource, useDebounced } from "@/hooks/use-api-resource";
import { formatPrice } from "@/lib/catalog";
import { formatDateTime } from "@/lib/utils";
import type { Paginated } from "@/types/accounts";
import type { AdminPackage, PackageStatus } from "@/types/packages";

export const PACKAGE_STATUS: Record<PackageStatus, { label: string; tone: "success" | "neutral" | "warning" }> = {
  draft: { label: "Draft", tone: "warning" },
  published: { label: "Published", tone: "success" },
  archived: { label: "Archived", tone: "neutral" },
};

export function PackagesList() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const { data, error, reload } = useApiResource<Paginated<AdminPackage>>("/admin/commerce/packages/", {
    search: q,
    status: status || undefined,
    page,
  });
  const filtered = Boolean(q || status);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          label="Search packages"
          placeholder="Title or slug"
        />
        <div className="flex items-center gap-2">
          <Label htmlFor="packages-status" className="sr-only">
            Status
          </Label>
          <Select
            id="packages-status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="archived">Archived</option>
          </Select>
        </div>
        <Button asChild className="sm:ml-auto">
          <Link href="/admin/commerce/packages/new">
            <Plus className="h-4 w-4" aria-hidden="true" />
            New package
          </Link>
        </Button>
      </div>

      {error && <LoadError message={error} onRetry={reload} />}

      {!data && !error ? (
        <TableSkeleton />
      ) : data && data.results.length === 0 ? (
        <EmptyState
          icon={PackageIcon}
          title={filtered ? "No packages match" : "No packages yet"}
          description={filtered ? undefined : "Bundle courses and exams into an offer learners can request at one price."}
        />
      ) : data ? (
        <Card className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[50rem] text-left text-sm">
              <thead className={theadClass}>
                <tr>
                  <th scope="col" className={th}>Package</th>
                  <th scope="col" className={th}>Contents</th>
                  <th scope="col" className={`${th} text-right`}>Price</th>
                  <th scope="col" className={th}>Shown in</th>
                  <th scope="col" className={th}>Status</th>
                  <th scope="col" className={`${th} text-right`}>Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.results.map((p) => {
                  const state = PACKAGE_STATUS[p.status];
                  const places = [p.show_in_slider && "Slider", p.show_in_notices && "Notices"].filter(Boolean).join(", ");
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-3">
                        <Link href={`/admin/commerce/packages/${p.id}`} className="font-medium text-navy hover:text-teal-700">
                          {p.title}
                        </Link>
                        <p className="text-xs text-muted">/packages/{p.slug}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {p.course_items.length} {p.course_items.length === 1 ? "course" : "courses"}, {p.exam_items.length}{" "}
                        {p.exam_items.length === 1 ? "exam" : "exams"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <span className="font-medium">{formatPrice(p.current_price)}</span>
                        {p.offer_is_live && <p className="text-xs text-muted line-through">{formatPrice(p.price)}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">{places || "Packages page only"}</td>
                      <td className="px-4 py-3">
                        <Badge tone={state.tone}>{state.label}</Badge>
                        {p.offer_is_live && p.offer_ends_at && <p className="mt-1 text-xs text-muted">offer until {formatDateTime(p.offer_ends_at)}</p>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {p.pending_requests > 0 ? (
                          <Link href="/admin/commerce/requests?status=pending" className="text-teal-700 hover:underline">
                            {p.pending_requests}
                          </Link>
                        ) : (
                          0
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager data={data} onPage={setPage} />
        </Card>
      ) : null}
    </div>
  );
}
