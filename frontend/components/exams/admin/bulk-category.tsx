"use client";

import { useState } from "react";

import { LoadError, Pager, SearchBox, TableSkeleton } from "@/components/cms/admin/list-parts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Alert, Badge } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Checkbox, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useApiResource, useDebounced } from "@/hooks/use-api-resource";
import { api } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import { EXAM_FORMAT_LABEL, EXAM_STATUS, categoryTree } from "@/lib/assessments";
import type { Paginated } from "@/types/accounts";
import type { AdminExamCategory, AdminExamSummary } from "@/types/assessments";

/** The server accepts at most this many exams per change (MAX_BULK_EXAMS). */
export const MAX_BULK_EXAMS = 500;

export function categoryLabel(c: AdminExamCategory & { depth: 0 | 1 }): string {
  return `${c.depth ? `${c.parent_name} › ${c.name}` : c.name}${c.is_active ? "" : " (hidden)"}`;
}

/** <option>s for every category and section, sections under their category. */
export function CategoryOptions({ categories }: { categories: AdminExamCategory[] }) {
  return (
    <>
      {categoryTree(categories).map((c) => (
        <option key={c.id} value={c.id}>
          {categoryLabel(c)}
        </option>
      ))}
    </>
  );
}

async function moveExams(exams: number[], category: number | null): Promise<number> {
  const res = await api.post<{ updated: number }>("/admin/assessments/exams/bulk-category/", { exams, category });
  return res.updated;
}

/** Put the chosen exams in one category (or take them out of any). */
export function MoveExamsDialog({
  examIds,
  categories,
  onClose,
  onDone,
}: {
  examIds: number[];
  categories: AdminExamCategory[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = examIds.length;

  async function submit() {
    if (target === "") {
      setError("Choose a category.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await moveExams(examIds, target === "none" ? null : Number(target));
      toast.success(`${updated} exam${updated === 1 ? "" : "s"} ${target === "none" ? "taken out of their category" : "moved"}.`);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !saving && onClose()}
      title={`Move ${count} exam${count === 1 ? "" : "s"} to a category`}
      description="Each exam belongs to one category. Moving it here takes it out of its current one."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={saving}>
            Move
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Category" htmlFor="bulk-category">
          <Select id="bulk-category" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Choose a category</option>
            <option value="none">No category</option>
            <CategoryOptions categories={categories} />
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}

/** Pick any exams (from any category or none) and put them in this category. */
export function AddExamsDialog({ category, onClose, onDone }: { category: AdminExamCategory; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<Map<number, AdminExamSummary>>(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useDebounced(search);
  const exams = useApiResource<Paginated<AdminExamSummary>>("/admin/assessments/exams/", { search: q, page });
  const pageRows = (exams.data?.results ?? []).filter((e) => e.category !== category.id);
  const allOnPage = pageRows.length > 0 && pageRows.every((e) => chosen.has(e.id));

  function toggle(exam: AdminExamSummary) {
    setChosen((m) => {
      const next = new Map(m);
      if (next.has(exam.id)) next.delete(exam.id);
      else next.set(exam.id, exam);
      return next;
    });
  }

  function togglePage() {
    setChosen((m) => {
      const next = new Map(m);
      for (const e of pageRows) {
        if (allOnPage) next.delete(e.id);
        else next.set(e.id, e);
      }
      return next;
    });
  }

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      const updated = await moveExams([...chosen.keys()], category.id);
      toast.success(`${updated} exam${updated === 1 ? "" : "s"} added to ${category.name}.`);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !saving && onClose()}
      title={`Add exams to ${category.parent_name ? `${category.parent_name} › ` : ""}${category.name}`}
      description="Choose exams from any category. An exam already in another category moves here."
      className="max-w-3xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button disabled={chosen.size === 0 || chosen.size > MAX_BULK_EXAMS} loading={saving} onClick={() => void submit()}>
            Add {chosen.size || ""} exam{chosen.size === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <Alert tone="danger">{error}</Alert>}
        {chosen.size > MAX_BULK_EXAMS && <Alert tone="warning">Add at most {MAX_BULK_EXAMS} exams at a time.</Alert>}
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          label="Search exams"
          placeholder="Search title or address"
        />
        {exams.error && <LoadError message={exams.error} onRetry={exams.reload} />}
        {!exams.data && !exams.error ? (
          <TableSkeleton rows={4} />
        ) : exams.data ? (
          <>
            {pageRows.length > 0 && (
              <label className="flex items-center gap-2 text-sm font-medium text-navy">
                <Checkbox checked={allOnPage} onChange={togglePage} />
                Select all on this page
              </label>
            )}
            <ul className="flex max-h-[50vh] flex-col divide-y divide-line overflow-y-auto rounded-md border border-line">
              {exams.data.results.length === 0 && <li className="p-4 text-sm text-muted">No exams match.</li>}
              {exams.data.results.map((exam) => {
                const here = exam.category === category.id;
                return (
                  <li key={exam.id}>
                    <label className="flex cursor-pointer items-start gap-3 p-3 hover:bg-page has-[:disabled]:cursor-default has-[:disabled]:opacity-70">
                      <Checkbox checked={here || chosen.has(exam.id)} disabled={here} onChange={() => toggle(exam)} className="mt-0.5" />
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="font-medium text-navy">{exam.title}</span>
                        <span className="block text-xs text-muted">
                          {EXAM_FORMAT_LABEL[exam.format]} · {exam.course_title || "No course"} · {here ? "already here" : exam.category_name || "No category"}
                        </span>
                      </span>
                      <Badge tone={EXAM_STATUS[exam.status].tone}>{EXAM_STATUS[exam.status].label}</Badge>
                    </label>
                  </li>
                );
              })}
            </ul>
            <Pager data={exams.data} onPage={setPage} />
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
