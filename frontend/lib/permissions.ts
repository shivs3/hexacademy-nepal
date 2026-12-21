import type { CurrentUser } from "@/types/accounts";

/**
 * UI-only permission checks (hide controls the user cannot use). The backend
 * enforces every permission independently; never rely on these for security.
 */
export function hasPerm(user: Pick<CurrentUser, "permissions" | "is_superuser"> | null, perm: string): boolean {
  if (!user) return false;
  return user.is_superuser || user.permissions.includes(perm);
}

export function hasAnyPerm(user: Pick<CurrentUser, "permissions" | "is_superuser"> | null, perms: string[]): boolean {
  return perms.some((p) => hasPerm(user, p));
}

/** Staff who see courses in the staff area: catalog managers, publishers, and anyone on a teaching team. */
export function canOpenCatalog(user: Pick<CurrentUser, "permissions" | "is_superuser" | "roles"> | null): boolean {
  if (!user) return false;
  return (
    hasAnyPerm(user, ["catalog.manage_catalog", "catalog.publish_courses", "catalog.author_assigned_courses"]) ||
    user.roles.includes("teaching_assistant")
  );
}

/** Staff who see learners' enrollments: support staff, and teaching staff for their own courses. */
export function canOpenEnrollments(user: Pick<CurrentUser, "permissions" | "is_superuser" | "roles"> | null): boolean {
  if (!user) return false;
  return (
    hasAnyPerm(user, ["learning.manage_enrollments", "learning.view_learner_progress", "catalog.manage_catalog"]) ||
    user.roles.includes("instructor") ||
    user.roles.includes("teaching_assistant")
  );
}

/** Question bank: managers, and instructors authoring their own courses' questions. */
export function canOpenBank(user: Pick<CurrentUser, "permissions" | "is_superuser"> | null): boolean {
  return hasAnyPerm(user, ["assessments.manage_question_bank", "assessments.manage_exams", "assessments.author_course_assessments"]);
}

/** Exams: managers, course authors, and teaching assistants (results of their courses' exams). */
export function canOpenExams(user: Pick<CurrentUser, "permissions" | "is_superuser" | "roles"> | null): boolean {
  if (!user) return false;
  return canOpenBank(user) || user.roles.includes("teaching_assistant");
}

/** Orders: finance staff and support staff (support can look orders up but not act on them). */
export function canOpenOrders(user: Pick<CurrentUser, "permissions" | "is_superuser"> | null): boolean {
  return hasAnyPerm(user, ["commerce.view_orders", "commerce.manage_orders", "commerce.manage_refunds", "commerce.view_revenue"]);
}

/** Live classes: managers, support staff (read-only, never links) and teaching staff for their courses. */
export function canOpenLiveClasses(user: Pick<CurrentUser, "permissions" | "is_superuser"> | null): boolean {
  return hasAnyPerm(user, ["live_classes.manage_all_classes", "live_classes.view_all_classes", "live_classes.teach_assigned_classes"]);
}

/** Assignments: course authors and managers write them; the teaching team reviews submissions. */
export function canOpenAssignments(user: Pick<CurrentUser, "permissions" | "is_superuser" | "roles"> | null): boolean {
  if (!user) return false;
  return canOpenCatalog(user) || hasPerm(user, "learning.grade_all_submissions");
}

/** Certificates: managers (templates, rules, revocation) and support staff (read-only list). */
export function canOpenCertificates(user: Pick<CurrentUser, "permissions" | "is_superuser"> | null): boolean {
  return hasAnyPerm(user, ["certificates.manage_certificates", "certificates.view_certificates"]);
}

/** Approve or reject checkout requests for paid courses and exams. */
export function canHandleAccessRequests(user: Pick<CurrentUser, "permissions" | "is_superuser"> | null): boolean {
  return hasAnyPerm(user, ["learning.manage_enrollments", "commerce.manage_orders"]);
}

/** Marking written answer sheets: assigned reviewers, exam managers and course authors (their exams' sheets). */
export function canOpenReviews(user: Pick<CurrentUser, "permissions" | "is_superuser"> | null): boolean {
  return hasAnyPerm(user, ["assessments.review_written_answers", "assessments.manage_exams", "assessments.author_course_assessments"]);
}
