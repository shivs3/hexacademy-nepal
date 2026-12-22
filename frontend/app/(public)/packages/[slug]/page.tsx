import { ClipboardCheck, Clock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MediaImage } from "@/components/cms/media-image";
import { RichText } from "@/components/cms/rich-text";
import { PackagePrice, packageContents } from "@/components/commerce/package-card";
import { CourseCard } from "@/components/courses/course-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/feedback";
import { buildMetadata, getSiteSettings } from "@/lib/cms";
import { packageCheckoutHref } from "@/lib/commerce";
import { getPackage } from "@/lib/packages";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const [settings, pkg] = await Promise.all([getSiteSettings(), getPackage(slug)]);
  if (!pkg) return { title: "Package not found", robots: { index: false } };
  return buildMetadata(settings, {
    title: pkg.title,
    seo: { meta_description: pkg.summary || `${packageContents(pkg)} in one package.` },
    path: `/packages/${pkg.slug}`,
  });
}

export default async function PackagePage({ params }: Props) {
  const { slug } = await params;
  const pkg = await getPackage(slug);
  if (!pkg) notFound();

  return (
    <article className="pb-20">
      <header className="bg-navy text-white">
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1fr_340px]">
          <div>
            <nav aria-label="Breadcrumb" className="text-sm text-white/70">
              <Link href="/packages" className="hover:text-white hover:underline">
                Offer packages
              </Link>
            </nav>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {pkg.badge && <span className="rounded-full bg-mint px-3 py-1 text-xs font-semibold text-navy">{pkg.badge}</span>}
              <span className="text-xs font-semibold uppercase tracking-wide text-white/75">{packageContents(pkg)}</span>
            </div>
            <h1 className="mt-3 text-3xl font-bold leading-tight text-white sm:text-4xl">{pkg.title}</h1>
            {pkg.summary && <p className="mt-4 max-w-2xl text-lg text-white/80">{pkg.summary}</p>}
          </div>
          <div className="self-start rounded-[var(--radius-card)] bg-white p-6 text-body shadow-lg">
            {pkg.image && (
              <div className="-mx-6 -mt-6 mb-5 aspect-[16/9] overflow-hidden rounded-t-[var(--radius-card)] bg-page">
                <MediaImage image={pkg.image} alt="" className="h-full object-cover" sizes="340px" />
              </div>
            )}
            <PackagePrice pkg={pkg} size="lg" />
            <Button asChild size="lg" className="mt-5 w-full">
              <Link href={packageCheckoutHref(pkg.slug)}>Get this package</Link>
            </Button>
            <p className="mt-3 text-xs text-muted">After we confirm your payment, every course and exam below is added to your account.</p>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-6xl space-y-14 px-4 pt-12 sm:px-6">
        {pkg.description && (
          <section aria-labelledby="about-heading">
            <h2 id="about-heading" className="text-2xl font-bold">
              About this package
            </h2>
            <RichText html={pkg.description} className="mt-4 max-w-3xl" />
          </section>
        )}

        {pkg.course_cards.length > 0 && (
          <section aria-labelledby="courses-heading">
            <h2 id="courses-heading" className="text-2xl font-bold">
              Courses included
            </h2>
            <ul className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {pkg.course_cards.map((course) => (
                <li key={course.id}>
                  <CourseCard course={course} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {pkg.exam_details.length > 0 && (
          <section aria-labelledby="exams-heading">
            <h2 id="exams-heading" className="text-2xl font-bold">
              Exams included
            </h2>
            <ul className="mt-6 grid gap-3 sm:grid-cols-2">
              {pkg.exam_details.map((exam) => (
                <li key={exam.slug}>
                  <Link
                    href={`/exams/${exam.slug}`}
                    className="flex items-start gap-3 rounded-[var(--radius-card)] border border-line bg-white p-4 transition-colors hover:border-teal/40"
                  >
                    <ClipboardCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="font-semibold text-navy">{exam.title}</span>
                      <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
                        <Badge>{exam.kind_label}</Badge>
                        {exam.answer_format === "written" && <Badge>Written answers</Badge>}
                        <span className="flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          {exam.duration_minutes} minutes
                        </span>
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </article>
  );
}
