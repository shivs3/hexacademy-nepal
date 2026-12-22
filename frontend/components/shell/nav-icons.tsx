import {
  Award,
  Bell,
  BookOpen,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  FileText,
  FileQuestionMark,
  GraduationCap,
  Gauge,
  Package as PackageIcon,
  Image as ImageIcon,
  Inbox,
  LayoutDashboard,
  Mail,
  Megaphone,
  Menu as MenuIcon,
  Newspaper,
  PanelsTopLeft,
  ScrollText,
  Settings,
  ShieldCheck,
  Tags,
  TicketPercent,
  User,
  Users,
} from "lucide-react";

/**
 * Nav items are built in server components and passed to the client shell,
 * so icons are referenced by name (component functions are not serialisable).
 */
const icons = {
  dashboard: LayoutDashboard,
  courses: BookOpen,
  categories: Tags,
  enrollments: GraduationCap,
  live: CalendarClock,
  notifications: Bell,
  exams: ClipboardCheck,
  assignments: ClipboardList,
  bank: FileQuestionMark,
  certificates: Award,
  orders: CreditCard,
  coupons: TicketPercent,
  packages: PackageIcon,
  profile: User,
  users: Users,
  pages: FileText,
  website: PanelsTopLeft,
  blog: Newspaper,
  menus: MenuIcon,
  newsletter: Mail,
  notices: Megaphone,
  media: ImageIcon,
  settings: Settings,
  audit: ScrollText,
  requests: Inbox,
  analytics: Gauge,
  security: ShieldCheck,
} as const;

export type NavIconName = keyof typeof icons;

export function NavIcon({ name, className }: { name: NavIconName; className?: string }) {
  const Icon = icons[name];
  return <Icon className={className} aria-hidden="true" />;
}
