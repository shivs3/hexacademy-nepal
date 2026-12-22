/** Offer packages: one price for several courses and exams (apps/commerce/packages.py). */

import type { CourseCard } from "./catalog";
import type { MediaRef } from "./cms";

export type PackageStatus = "draft" | "published" | "archived";

/** A published package as the public site sees it. Prices are decimal strings in NPR. */
export type PackageCard = {
  id: number;
  slug: string;
  title: string;
  summary: string;
  badge: string;
  image: MediaRef | null;
  currency: string;
  price: string;
  /** What a learner pays now: the offer price while it lasts. */
  current_price: string;
  /** Set only while a time-limited offer is running. */
  offer_ends_at: string | null;
  /** Sum of the items' own current prices, only when it is above the package price. */
  separate_value: string | null;
  course_count: number;
  exam_count: number;
  courses: { slug: string; title: string }[];
  exams: { slug: string; title: string }[];
};

export type PackageExamDetail = {
  slug: string;
  title: string;
  kind: string;
  kind_label: string;
  duration_minutes: number;
  answer_format: "mcq" | "written";
};

export type PackageDetail = PackageCard & {
  /** Sanitised rich text. */
  description: string;
  course_cards: CourseCard[];
  exam_details: PackageExamDetail[];
};

export type PackageItemRef = { id: number; title: string; status: string; price: string };

export type AdminPackage = {
  id: number;
  title: string;
  slug: string;
  summary: string;
  description: string;
  image: number | null;
  image_detail: MediaRef | null;
  badge: string;
  price: string;
  offer_price: string | null;
  offer_ends_at: string | null;
  status: PackageStatus;
  show_in_slider: boolean;
  show_in_notices: boolean;
  position: number;
  published_at: string | null;
  course_items: PackageItemRef[];
  exam_items: PackageItemRef[];
  current_price: string;
  offer_is_live: boolean;
  separate_value: string;
  pending_requests: number;
  created_at: string;
  updated_at: string;
};

export type PackageOption = { id: number; title: string; price: string; status: string; detail: string; category: string };
export type PackageOptions = { courses: PackageOption[]; exams: PackageOption[] };
