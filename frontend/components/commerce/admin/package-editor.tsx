"use client";

import { ArrowDown, ArrowLeft, ArrowUp, ExternalLink, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { LoadError } from "@/components/cms/admin/list-parts";
import { ImageInput } from "@/components/cms/admin/media-picker";
import { RichTextEditor } from "@/components/cms/admin/rich-text-editor";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Alert, Badge, Skeleton } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Label, Select, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useApiResource } from "@/hooks/use-api-resource";
import { useSaveShortcut, useUnsavedWarning } from "@/hooks/use-unsaved-warning";
import { api } from "@/lib/api/client";
import { errorMessage, isApiError } from "@/lib/api/errors";
import { decimalToMinor, formatPrice } from "@/lib/catalog";
import { fromNepalInput, toNepalInput } from "@/lib/live-classes";
import { formatDateTime } from "@/lib/utils";
import type { MediaRef } from "@/types/cms";
import type { AdminPackage, PackageOption, PackageOptions, PackageStatus } from "@/types/packages";

import { PACKAGE_STATUS } from "./packages-list";

type Draft = {
  title: string;
  slug: string;
  summary: string;
  description: string;
  badge: string;
  image: number | null;
  image_detail: MediaRef | null;
  price: string;
  offer_price: string;
  /** Nepal wall-clock value for the datetime-local input ("" = no end). */
  offer_ends_at: string;
  status: PackageStatus;
  show_in_slider: boolean;
  show_in_notices: boolean;
  position: string;
  courses: number[];
  exams: number[];
};

const EMPTY: Draft = {
  title: "",
  slug: "",
  summary: "",
  description: "",
  badge: "",
  image: null,
  image_detail: null,
  price: "",
  offer_price: "",
  offer_ends_at: "",
  status: "draft",
  show_in_slider: true,
  show_in_notices: false,
  position: "0",
  courses: [],
  exams: [],
};

function toDraft(p: AdminPackage): Draft {
  return {
    title: p.title,
    slug: p.slug,
    summary: p.summary,
    description: p.description,
    badge: p.badge,
    image: p.image,
    image_detail: p.image_detail,
    price: p.price,
    offer_price: p.offer_price ?? "",
    offer_ends_at: p.offer_ends_at ? toNepalInput(p.offer_ends_at) : "",
    status: p.status,
    show_in_slider: p.show_in_slider,
    show_in_notices: p.show_in_notices,
    position: String(p.position),
    courses: p.course_items.map((i) => i.id),
    exams: p.exam_items.map((i) => i.id),
  };
}

function payload(d: Draft) {
  return {
    title: d.title,
    slug: d.slug,
    summary: d.summary,
    description: d.description,
    badge: d.badge,
    image: d.image,
    price: d.price,
    offer_price: d.offer_price || null,
    offer_ends_at: d.offer_price && d.offer_ends_at ? fromNepalInput(d.offer_ends_at) : null,
    status: d.status,
    show_in_slider: d.show_in_slider,
    show_in_notices: d.show_in_notices,
    position: Number(d.position) || 0,
    courses: d.courses,
    exams: d.exams,
  };
}

export function PackageEditor({ packageId, canUpload }: { packageId: number | null; canUpload: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const res = useApiResource<AdminPackage>(packageId ? `/admin/commerce/packages/${packageId}/` : null);
  const options = useApiResource<PackageOptions>("/admin/commerce/package-options/");
  const [pkg, setPkg] = useState<AdminPackage | null>(null);
  const [draft, setDraft] = useState<Draft | null>(packageId ? null : EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (res.data && pkg === null) {
    setPkg(res.data);
    setDraft(toDraft(res.data));
  }

  const dirty = useMemo(() => {
    if (!draft) return false;
    const base = pkg ? toDraft(pkg) : EMPTY;
    return JSON.stringify(payload(draft)) !== JSON.stringify(payload(base));
  }, [draft, pkg]);
  useUnsavedWarning(dirty && !saving);

  const save = useCallback(async () => {
    if (!draft) return;
    setSaving(true);
    setFormError(null);
    try {
      const body = payload(draft);
      const saved = pkg
        ? await api.patch<AdminPackage>(`/admin/commerce/packages/${pkg.id}/`, body)
        : await api.post<AdminPackage>("/admin/commerce/packages/", body);
      setErrors({});
      setPkg(saved);
      setDraft(toDraft(saved));
      toast.success(saved.status === "published" ? "Package saved. It is live on the website." : "Package saved.");
      if (!pkg) router.replace(`/admin/commerce/packages/${saved.id}`);
    } catch (err) {
      const fields = isApiError(err) ? err.fieldErrors() : {};
      setErrors(fields);
      setFormError(Object.keys(fields).length ? "Some fields need attention." : errorMessage(err));
    } finally {
      setSaving(false);
    }
  }, [draft, pkg, router, toast]);
  useSaveShortcut(() => void save(), dirty);

  async function remove() {
    if (!pkg) return;
    setDeleting(true);
    try {
      await api.delete(`/admin/commerce/packages/${pkg.id}/`);
      toast.success("Package deleted.");
      router.push("/admin/commerce/packages");
    } catch (err) {
      toast.error(errorMessage(err));
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  if (res.error && !pkg) return <LoadError message={res.error} onRetry={res.reload} />;
  if (!draft) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const update = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const courseOptions = options.data?.courses ?? [];
  const examOptions = options.data?.exams ?? [];
  const separately = sumPrices(courseOptions, draft.courses) + sumPrices(examOptions, draft.exams);
  const unpublished = [
    ...courseOptions.filter((o) => draft.courses.includes(o.id) && o.status !== "published"),
    ...examOptions.filter((o) => draft.exams.includes(o.id) && o.status !== "published"),
  ];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href="/admin/commerce/packages" className="inline-flex items-center gap-1 text-sm text-muted hover:text-navy">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All packages
        </Link>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold">{draft.title || (pkg ? "Untitled package" : "New package")}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
            {pkg ? <Badge tone={PACKAGE_STATUS[pkg.status].tone}>{PACKAGE_STATUS[pkg.status].label}</Badge> : <Badge>Not saved yet</Badge>}
            {dirty && pkg && <Badge tone="warning">Unsaved edits</Badge>}
            {pkg?.status === "published" && (
              <a href={`/packages/${pkg.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-teal-700">
                /packages/{pkg.slug}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {pkg && (
            <Button variant="outline" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete
            </Button>
          )}
          <Button onClick={() => void save()} disabled={pkg ? !dirty : !draft.title.trim()} loading={saving}>
            {pkg ? "Save changes" : "Create package"}
          </Button>
        </div>
      </div>

      {pkg?.status === "published" && <Alert tone="info">This package is live: saving updates it for visitors immediately.</Alert>}
      {formError && <Alert tone="danger">{formError}</Alert>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <CardBody className="flex flex-col gap-4">
              <Field label="Title" htmlFor="package-title" error={errors.title} required>
                <Input value={draft.title} maxLength={200} onChange={(e) => update({ title: e.target.value })} />
              </Field>
              <Field label="URL slug" htmlFor="package-slug" error={errors.slug} hint="Leave empty to make one from the title.">
                <Input value={draft.slug} maxLength={220} onChange={(e) => update({ slug: e.target.value })} placeholder="engineering-starter-pack" />
              </Field>
              <Field label="Summary" htmlFor="package-summary" error={errors.summary} hint={`One or two sentences for the slider and cards. ${draft.summary.length}/300`}>
                <Textarea value={draft.summary} maxLength={300} rows={2} onChange={(e) => update({ summary: e.target.value })} />
              </Field>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="package-image">Image (optional)</Label>
                <ImageInput
                  id="package-image"
                  value={draft.image}
                  detail={draft.image_detail}
                  canUpload={canUpload}
                  invalid={!!errors.image}
                  onChange={(image, ref) => update({ image, image_detail: ref })}
                />
                {errors.image && <p className="text-xs text-danger">{errors.image}</p>}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="package-description">Description (optional)</Label>
                <RichTextEditor
                  id="package-description"
                  value={draft.description}
                  invalid={!!errors.description}
                  onChange={(description) => update({ description })}
                  placeholderLabel="What learners get, who it is for…"
                />
                {errors.description && <p className="text-xs text-danger">{errors.description}</p>}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>What&rsquo;s included</CardTitle>
            </CardHeader>
            <CardBody className="flex flex-col gap-5">
              {options.error && <LoadError message={options.error} onRetry={options.reload} />}
              <ItemPicker
                id="package-courses"
                label="Courses"
                options={courseOptions}
                loading={!options.data && !options.error}
                value={draft.courses}
                error={errors.courses}
                onChange={(courses) => update({ courses })}
              />
              <ItemPicker
                id="package-exams"
                label="Exams"
                options={examOptions}
                loading={!options.data && !options.error}
                value={draft.exams}
                error={errors.exams}
                onChange={(exams) => update({ exams })}
              />
              {unpublished.length > 0 && (
                <Alert tone="warning">
                  {unpublished.length === 1 ? "One item is" : `${unpublished.length} items are`} not published yet. Publish{" "}
                  {unpublished.length === 1 ? "it" : "them"} before publishing the package.
                </Alert>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>Price</CardTitle>
            </CardHeader>
            <CardBody className="flex flex-col gap-4">
              <Field label="Package price (NPR)" htmlFor="package-price" error={errors.price} required>
                <Input inputMode="decimal" value={draft.price} onChange={(e) => update({ price: e.target.value })} placeholder="2500" />
              </Field>
              <Field label="Offer price (optional)" htmlFor="package-offer" error={errors.offer_price} hint="Must be below the package price.">
                <Input inputMode="decimal" value={draft.offer_price} onChange={(e) => update({ offer_price: e.target.value })} />
              </Field>
              <Field
                label="Offer ends"
                htmlFor="package-offer-ends"
                error={errors.offer_ends_at}
                hint={draft.offer_price ? "Nepal time. Leave empty to keep the offer running." : "Set an offer price first."}
              >
                <Input
                  type="datetime-local"
                  value={draft.offer_ends_at}
                  disabled={!draft.offer_price}
                  onChange={(e) => update({ offer_ends_at: e.target.value })}
                />
              </Field>
              {separately > 0 && (
                <p className="text-xs text-muted">
                  Bought separately at today&rsquo;s prices: {formatPrice(minorToDecimal(separately))}. Exams sold only with their course are
                  not counted on the website.
                </p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Publishing</CardTitle>
            </CardHeader>
            <CardBody className="flex flex-col gap-4">
              <Field label="Status" htmlFor="package-status" error={errors.status}>
                <Select value={draft.status} onChange={(e) => update({ status: e.target.value as PackageStatus })}>
                  <option value="draft">Draft (hidden)</option>
                  <option value="published">Published</option>
                  <option value="archived">Archived (hidden)</option>
                </Select>
              </Field>
              <Field label="Badge (optional)" htmlFor="package-badge" error={errors.badge} hint="A short label such as “Dashain offer”.">
                <Input value={draft.badge} maxLength={40} onChange={(e) => update({ badge: e.target.value })} />
              </Field>
              <div className="flex items-start gap-2">
                <Checkbox id="package-slider" checked={draft.show_in_slider} onChange={(e) => update({ show_in_slider: e.target.checked })} />
                <Label htmlFor="package-slider" className="font-normal">
                  Show in the home page slider
                  <span className="block text-xs text-muted">The slider section lists packages marked here.</span>
                </Label>
              </div>
              <div className="flex items-start gap-2">
                <Checkbox id="package-notices" checked={draft.show_in_notices} onChange={(e) => update({ show_in_notices: e.target.checked })} />
                <Label htmlFor="package-notices" className="font-normal">
                  Show on the Notices page
                  <span className="block text-xs text-muted">Listed under “Current offers”.</span>
                </Label>
              </div>
              <Field label="Order" htmlFor="package-position" error={errors.position} hint="Lower numbers are shown first.">
                <Input type="number" min={0} value={draft.position} onChange={(e) => update({ position: e.target.value })} />
              </Field>
            </CardBody>
          </Card>
          {pkg && (
            <p className="text-xs text-muted">
              Created {formatDateTime(pkg.created_at)} · Last updated {formatDateTime(pkg.updated_at)}
              {pkg.pending_requests > 0 && ` · ${pkg.pending_requests} pending ${pkg.pending_requests === 1 ? "request" : "requests"}`}
            </p>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this package?"
        description="It disappears from the website. Packages with approved or pending requests can't be deleted; archive them instead."
        confirmLabel="Delete"
        tone="danger"
        loading={deleting}
        onConfirm={remove}
      />
    </div>
  );
}

function minorToDecimal(minor: number): string {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
}

/** Sum of the chosen options' current prices, in minor units (no floating-point money). */
function sumPrices(options: PackageOption[], ids: number[]): number {
  const byId = new Map(options.map((o) => [o.id, o]));
  return ids.reduce((total, id) => {
    const option = byId.get(id);
    return total + (option ? (decimalToMinor(option.price) ?? 0) : 0);
  }, 0);
}

const ANY_CATEGORY = "__any__";
const NO_CATEGORY = "__none__";

/** Chosen items in order (move up/down, remove), plus a list to add from that
 * can be narrowed by category and search, with several items ticked at once. */
export function ItemPicker({
  id,
  label,
  options,
  loading,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  options: PackageOption[];
  loading: boolean;
  value: number[];
  error?: string;
  onChange: (value: number[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(ANY_CATEGORY);
  const [ticked, setTicked] = useState<Set<number>>(() => new Set());
  const byId = useMemo(() => new Map(options.map((o) => [o.id, o])), [options]);
  const chosen = useMemo(() => new Set(value), [value]);
  const categories = useMemo(
    () => [...new Set(options.map((o) => o.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [options],
  );
  const hasUncategorised = options.some((o) => !o.category);
  const q = query.trim().toLowerCase();
  const available = options.filter(
    (o) =>
      !chosen.has(o.id) &&
      (category === ANY_CATEGORY || (category === NO_CATEGORY ? !o.category : o.category === category)) &&
      (!q || o.title.toLowerCase().includes(q)),
  );
  const tickedShown = available.filter((o) => ticked.has(o.id));
  const allShownTicked = available.length > 0 && tickedShown.length === available.length;
  const lower = label.toLowerCase();

  const move = (index: number, delta: number) => {
    const next = [...value];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    onChange(next);
  };
  const toggle = (optionId: number) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(optionId)) next.delete(optionId);
      else next.add(optionId);
      return next;
    });
  const toggleAllShown = () =>
    setTicked((prev) => {
      const next = new Set(prev);
      for (const o of available) {
        if (allShownTicked) next.delete(o.id);
        else next.add(o.id);
      }
      return next;
    });
  const addTicked = () => {
    onChange([...value, ...tickedShown.map((o) => o.id)]);
    setTicked(new Set());
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 flex w-full items-center justify-between gap-2 text-sm font-medium text-navy">
        <span>
          {label} <span className="font-normal text-muted">({value.length})</span>
        </span>
        {value.length > 1 && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>
            Remove all
          </Button>
        )}
      </legend>
      {value.length > 0 && (
        <ol className="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {value.map((itemId, index) => {
            const option = byId.get(itemId);
            const title = option?.title ?? `#${itemId}`;
            return (
              <li key={itemId} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-navy">{title}</span>
                  {option && (
                    <span className="text-xs text-muted">
                      {formatPrice(option.price)} · {option.detail}
                      {option.category && ` · ${option.category}`}
                      {option.status !== "published" && (
                        <Badge tone="warning" className="ml-2">
                          Not published
                        </Badge>
                      )}
                    </span>
                  )}
                </span>
                <Button type="button" variant="ghost" size="icon" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move ${title} up`}>
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={index === value.length - 1}
                  onClick={() => move(index, 1)}
                  aria-label={`Move ${title} down`}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button type="button" variant="ghost" size="icon" onClick={() => onChange(value.filter((v) => v !== itemId))} aria-label={`Remove ${title}`}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-col gap-2 rounded-lg border border-dashed border-line p-3">
        <p className="text-xs font-medium text-navy">Add {lower}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <Label htmlFor={`${id}-category`} className="sr-only">
              Category
            </Label>
            <Select id={`${id}-category`} value={category} onChange={(e) => setCategory(e.target.value)} disabled={loading}>
              <option value={ANY_CATEGORY}>All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              {hasUncategorised && categories.length > 0 && <option value={NO_CATEGORY}>No category</option>}
            </Select>
          </div>
          <div>
            <Label htmlFor={id} className="sr-only">
              Find {lower} to add
            </Label>
            <Input id={id} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={loading ? "Loading…" : `Search ${lower}`} disabled={loading} />
          </div>
        </div>
        {available.length > 0 ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs text-muted">
                <Checkbox checked={allShownTicked} onChange={toggleAllShown} />
                Select all {available.length} shown
              </label>
              <Button type="button" size="sm" disabled={tickedShown.length === 0} onClick={addTicked}>
                Add selected ({tickedShown.length})
              </Button>
            </div>
            <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-md border border-line">
              {available.map((o) => (
                <li key={o.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 text-sm hover:bg-page">
                    <Checkbox checked={ticked.has(o.id)} onChange={() => toggle(o.id)} />
                    <span className="min-w-0 flex-1 truncate">
                      {o.title}
                      <span className="ml-2 text-xs text-muted">
                        {o.detail}
                        {o.category && category === ANY_CATEGORY && ` · ${o.category}`}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted">{formatPrice(o.price)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        ) : (
          !loading && (
            <p className="text-xs text-muted">
              {options.length === 0 ? "Nothing to add yet." : `No ${lower} match, or they are all in the package already.`}
            </p>
          )
        )}
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </fieldset>
  );
}
