import type { Metadata } from "next";

import { AppShell, type NavItem, type NavSection } from "@/components/shell/app-shell";
import { requireStaff } from "@/lib/auth";
import { canOpenAssignments, canOpenBank, canOpenCertificates, canOpenCatalog, canOpenEnrollments, canOpenExams, canOpenLiveClasses, canOpenOrders, canOpenReviews, canHandleAccessRequests, hasAnyPerm, hasPerm } from "@/lib/permissions";

export const metadata: Metadata = { title: { default: "Staff", template: "%s | Staff | Hexacademy Nepal" }, robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireStaff();

  // Each later milestone adds its section here, gated by the permission its API requires.
  const people: NavItem[] = [];
  if (hasPerm(user, "accounts.view_user_directory")) people.push({ href: "/admin/users", label: "Users", icon: "users" });

  const learning: NavItem[] = [];
  if (canOpenCatalog(user)) learning.push({ href: "/admin/catalog", label: "Courses", icon: "courses", exact: true, match: ["/admin/catalog/courses", "/admin/catalog/lessons"] });
  if (hasPerm(user, "catalog.manage_catalog"))
    learning.push({ href: "/admin/catalog/categories", label: "Course categories", icon: "categories" });
  if (canOpenEnrollments(user)) learning.push({ href: "/admin/learning/enrollments", label: "Enrollments", icon: "enrollments" });
  if (hasPerm(user, "learning.manage_enrollments")) learning.push({ href: "/admin/access", label: "Assign access", icon: "users" });
  if (canOpenAssignments(user)) learning.push({ href: "/admin/learning/assignments", label: "Assignments", icon: "assignments" });
  if (canOpenLiveClasses(user)) learning.push({ href: "/admin/live-classes", label: "Live classes", icon: "live" });
  if (canOpenCertificates(user)) learning.push({ href: "/admin/certificates", label: "Certificates", icon: "certificates" });

  const assessments: NavItem[] = [];
  if (canOpenExams(user)) assessments.push({ href: "/admin/assessments/exams", label: "Exams", icon: "exams" });
  if (hasPerm(user, "assessments.manage_exams"))
    assessments.push({ href: "/admin/assessments/categories", label: "Exam categories", icon: "categories" });
  if (canOpenReviews(user)) assessments.push({ href: "/admin/assessments/reviews", label: "Marking", icon: "assignments" });
  if (canOpenBank(user)) assessments.push({ href: "/admin/assessments/questions", label: "Question bank", icon: "bank" });
  if (hasPerm(user, "assessments.manage_question_bank"))
    assessments.push({ href: "/admin/assessments/subjects", label: "Subjects & topics", icon: "categories" });

  const commerce: NavItem[] = [];
  if (canHandleAccessRequests(user)) commerce.push({ href: "/admin/commerce/requests", label: "Access requests", icon: "requests" });
  if (canOpenOrders(user)) commerce.push({ href: "/admin/commerce/orders", label: "Orders", icon: "orders" });
  if (hasPerm(user, "commerce.manage_packages"))
    commerce.push({ href: "/admin/commerce/packages", label: "Offer packages", icon: "packages" });
  if (hasPerm(user, "commerce.manage_coupons")) commerce.push({ href: "/admin/commerce/coupons", label: "Coupons", icon: "coupons" });
  if (hasPerm(user, "commerce.view_revenue")) commerce.push({ href: "/admin/commerce/revenue", label: "Revenue", icon: "analytics" });
  if (hasPerm(user, "commerce.manage_payment_settings"))
    commerce.push({ href: "/admin/commerce/settings", label: "Payment settings", icon: "settings" });

  const website: NavItem[] = [];
  if (hasAnyPerm(user, ["cms.manage_pages", "cms.manage_blog", "cms.manage_media"]))
    website.push({ href: "/admin/cms", label: "Website overview", icon: "website", exact: true });
  if (hasPerm(user, "cms.manage_pages")) website.push({ href: "/admin/cms/pages", label: "Pages", icon: "pages" });
  if (hasPerm(user, "cms.manage_blog")) website.push({ href: "/admin/cms/blog", label: "Blog", icon: "blog" });
  if (hasAnyPerm(user, ["cms.manage_media", "cms.manage_pages", "cms.manage_blog", "cms.manage_site_settings"]))
    website.push({ href: "/admin/cms/media", label: "Media library", icon: "media" });
  if (hasPerm(user, "cms.manage_notices")) website.push({ href: "/admin/cms/notices", label: "Notices", icon: "notices" });
  if (hasPerm(user, "cms.manage_menus")) website.push({ href: "/admin/cms/menus", label: "Menus", icon: "menus" });
  if (hasPerm(user, "cms.manage_site_settings")) website.push({ href: "/admin/cms/settings", label: "Site settings", icon: "settings" });
  if (hasPerm(user, "cms.view_newsletter_subscribers"))
    website.push({ href: "/admin/cms/newsletter", label: "Newsletter", icon: "newsletter" });

  const sections: NavSection[] = [
    { items: [{ href: "/admin", label: "Overview", icon: "dashboard", exact: true }] },
    ...(learning.length ? [{ title: "Learning", items: learning }] : []),
    ...(assessments.length ? [{ title: "Assessments", items: assessments }] : []),
    ...(commerce.length ? [{ title: "Commerce", items: commerce }] : []),
    ...(website.length ? [{ title: "Website", items: website }] : []),
    ...(people.length ? [{ title: "People", items: people }] : []),
  ];

  return (
    <AppShell
      sections={sections}
      user={{ full_name: user.full_name, email: user.email }}
      area="Staff"
      switchLink={{ href: "/dashboard", label: "Open student dashboard" }}
    >
      {children}
    </AppShell>
  );
}
