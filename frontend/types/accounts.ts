export type RoleSlug =
  | "super_admin"
  | "content_editor"
  | "instructor"
  | "teaching_assistant"
  | "finance_manager"
  | "support_staff"
  | "exam_coordinator"
  | "student";

export type Profile = {
  headline: string;
  bio: string;
  avatar: string | null;
  city: string;
  timezone: string;
  marketing_opt_in: boolean;
};

export type CurrentUser = {
  id: number;
  email: string;
  full_name: string;
  phone: string;
  email_verified: boolean;
  /** Site-wide switch: while false, verification is paused and its prompts are hidden. */
  email_verification_required: boolean;
  date_joined: string;
  roles: RoleSlug[];
  permissions: string[];
  is_superuser: boolean;
  is_staff_member: boolean;
  profile: Profile | null;
};

export type AdminUser = {
  id: number;
  email: string;
  full_name: string;
  phone: string;
  is_active: boolean;
  email_verified: boolean;
  date_joined: string;
  last_login: string | null;
  roles: RoleSlug[];
};

export type RoleInfo = { slug: RoleSlug; name: string; description: string };

export type Paginated<T> = {
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

/** Mail server status for super administrators (the password and login never leave the server). */
export type EmailDeliveryStatus = {
  delivers: boolean;
  backend: string;
  host: string;
  port: number | null;
  security: "ssl" | "starttls" | "none" | "";
  from_email: string;
  verification_required: boolean;
  unverified_users: number;
};
