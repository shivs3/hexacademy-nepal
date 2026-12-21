/** Exam payloads (mirrors apps/assessments/serializers.py and admin_serializers.py). Decimals arrive as strings. */

import type { MediaRef } from "./cms";

export type QuestionKind = "single" | "multiple" | "true_false" | "written";
/** mcq: marked automatically. written: learners upload a PDF of their answers and staff mark it. */
export type ExamFormat = "mcq" | "written";
export type QuestionStatus = "draft" | "active" | "retired";
export type Difficulty = "easy" | "medium" | "hard";
export type ExamKind = "practice" | "formal";
export type ExamStatus = "draft" | "published" | "closed";
export type ResultRelease = "immediate" | "after_close" | "manual";
export type AttemptStatus = "in_progress" | "submitted" | "expired";
export type Availability = "available" | "in_progress" | "not_open" | "closed" | "not_enrolled" | "not_purchased" | "email_unverified" | "no_attempts_left";

// --- Public catalog ----------------------------------------------------------

/** free / paid: taken on its own; course: only with its course. */
export type ExamOffer = "free" | "paid" | "course";

export type PublicExam = {
  slug: string;
  title: string;
  summary: string;
  kind: ExamKind;
  kind_label: string;
  category: { name: string; slug: string; parent: { name: string; slug: string } | null } | null;
  course: { title: string; slug: string } | null;
  offer: ExamOffer;
  price: string;
  /** The offer price while it lasts, else `price`. */
  current_price: string;
  sale_ends_at: string | null;
  is_free: boolean;
  duration_minutes: number;
  question_total: number;
  total_marks: string;
  opens_at: string | null;
  closes_at: string | null;
  max_attempts: number | null;
  negative_marking: boolean;
};

export type PublicExamDetail = PublicExam & {
  instructions: string;
  pass_marks: string | null;
  allow_revisit: boolean;
  result_release_label: string;
  updated_at: string;
};

export type PublicExamSection = { name: string; slug: string; description: string; exam_count: number };
/** A top-level category with its sections (for example NRB › Paper I). Counts include the sections' exams. */
export type PublicExamCategory = PublicExamSection & { children: PublicExamSection[] };

export type AdminExamCategory = {
  id: number;
  name: string;
  slug: string;
  description: string;
  position: number;
  is_active: boolean;
  exam_count: number;
  /** Set when this is a section inside another category. */
  parent: number | null;
  parent_name: string;
  section_count: number;
};

// --- Learner -----------------------------------------------------------------

export type CourseRef = { id: number; title: string; slug: string };

export type AttemptSummary = {
  id: number;
  number: number;
  status: AttemptStatus;
  started_at: string;
  deadline: string;
  ended_at: string | null;
  max_score: string;
  /** Null until results are released. */
  score: string | null;
  passed: boolean | null;
  results_released: boolean;
  /** A written attempt that has ended and is waiting for a reviewer. */
  awaiting_review: boolean;
};

export type LearnerExam = {
  id: number;
  slug: string;
  title: string;
  kind: ExamKind;
  format: ExamFormat;
  /** Written exams: minutes after the writing time to scan and upload. */
  upload_minutes: number;
  course: CourseRef | null;
  duration_minutes: number;
  opens_at: string | null;
  closes_at: string | null;
  max_attempts: number | null;
  total_marks: string;
  question_total: number;
  availability: Availability;
  attempts_used: number;
  open_attempt_id: number | null;
  /** Decimal string; above 0 only for standalone exams. */
  price: string;
  /** The offer price while it lasts, else `price`. */
  current_price: string;
  sale_ends_at: string | null;
  is_free: boolean;
  /** False for a paid exam the learner hasn't been given access to. */
  has_access: boolean;
};

export type LearnerExamDetail = LearnerExam & {
  instructions: string;
  negative_marking: boolean;
  pass_marks: string | null;
  allow_revisit: boolean;
  result_release: ResultRelease;
  release_note: string;
  ranking_enabled: boolean;
  my_attempts: AttemptSummary[];
};

export type SnapshotOption = { id: number; text: string; image: MediaRef | null };

/** A question as frozen into the attempt. Never carries the answer key. */
export type SnapshotContent = { kind: QuestionKind; prompt: string; image: MediaRef | null; options: SnapshotOption[] };

export type AttemptQuestion = { id: number; position: number; content: SnapshotContent; marks: string; negative_marks: string };

export type SavedAnswer = { question: number; selected: number[]; flagged: boolean; saved_at: string };

export type AnswerSheetPage = { number: number; width: number; height: number };

export type AnswerSheet = {
  original_name: string;
  size_bytes: number;
  optimized_bytes: number;
  page_count: number;
  render_status: "pending" | "ready" | "failed";
  render_error: string;
  uploaded_at: string;
  /** Filled once the pages are ready. */
  pages: AnswerSheetPage[];
};

export type Attempt = {
  id: number;
  exam: { id: number; slug: string; title: string; allow_revisit: boolean; negative_marking: boolean; format: ExamFormat; upload_minutes: number };
  number: number;
  status: AttemptStatus;
  started_at: string;
  /** Last moment to submit; for written exams this includes the upload window. */
  deadline: string;
  /** Written exams: when the writing time ends and the upload window starts. */
  writing_ends_at: string | null;
  ended_at: string | null;
  /** Server clock when the payload was built; the countdown is corrected by it. */
  server_time: string;
  furthest_position: number;
  max_score: string;
  results_released: boolean;
  awaiting_review: boolean;
  /** Empty once the attempt has ended. */
  questions: AttemptQuestion[];
  answers: SavedAnswer[];
  /** Written exams only. */
  answer_sheet: AnswerSheet | null;
};

export type ResultSummary = {
  score: string;
  max_score: string;
  percent: string;
  passed: boolean | null;
  pass_marks: string | null;
  correct: number;
  incorrect: number;
  unanswered: number;
  accuracy: string;
  time_spent_seconds: number | null;
};

export type TopicRow = {
  topic: string;
  questions: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  marks: string;
  max_marks: string;
  percent: string;
};

export type ReviewItem = {
  id: number;
  position: number;
  topic: string;
  content: SnapshotContent;
  selected: number[];
  is_correct: boolean | null;
  awarded_marks: string;
  marks: string;
  /** Null when the exam does not show answers. */
  correct_options: number[] | null;
  explanation: string;
  /** The reviewer's comment on a written answer. */
  feedback: string;
};

export type RankRow = { rank: number; name: string; is_you: boolean; score: string; max_score: string; time_spent_seconds: number | null };

export type Ranking = { participants: number; top: RankRow[]; you: RankRow | null };

export type AttemptResult = {
  attempt: AttemptSummary;
  exam: { id: number; slug: string; title: string; kind: ExamKind; format: ExamFormat; show_answers: boolean; show_explanations: boolean };
  released: boolean;
  release_note: string;
  /** The reviewer's overall comment (written exams, after release). */
  review_feedback: string;
  answer_sheet: AnswerSheet | null;
  summary: ResultSummary | null;
  topics: TopicRow[];
  review: ReviewItem[];
  ranking: Ranking | null;
};

export type HistoryItem = AttemptSummary & { exam: { id: number; slug: string; title: string }; percent: string | null };

// --- Staff -------------------------------------------------------------------

export type AdminTopic = {
  id: number;
  subject: number;
  parent: number | null;
  name: string;
  slug: string;
  position: number;
  question_count: number;
};

export type AdminSubject = {
  id: number;
  name: string;
  slug: string;
  description: string;
  position: number;
  topics: AdminTopic[];
  question_count: number;
};

export type AdminOption = { id?: number; text: string; image: number | null; image_detail?: MediaRef | null; is_correct: boolean };

export type AdminQuestionSummary = {
  id: number;
  subject: number;
  subject_name: string;
  topic: number | null;
  topic_name: string;
  course: number | null;
  course_title: string;
  kind: QuestionKind;
  status: QuestionStatus;
  difficulty: Difficulty;
  prompt: string;
  tags: string[];
  default_marks: string;
  default_negative_marks: string;
  version: number;
  option_count: number;
  used_in_exams: number;
  can_edit: boolean;
  updated_at: string;
};

export type AdminQuestion = AdminQuestionSummary & {
  image: number | null;
  image_detail: MediaRef | null;
  explanation: string;
  options: AdminOption[];
  created_at: string;
};

export type QuestionVersion = {
  id: number;
  version: number;
  snapshot: { prompt?: string; kind?: QuestionKind; options?: { text: string; is_correct: boolean }[]; [key: string]: unknown };
  created_by_name: string;
  created_at: string;
};

export type ImportReport = {
  rows: number;
  valid: number;
  created: number;
  dry_run: boolean;
  errors: { row: number; field: string; message: string }[];
};

export type CourseOption = { id: number; title: string; status: string };

export type AdminExamSummary = {
  id: number;
  title: string;
  slug: string;
  course: number | null;
  course_title: string;
  kind: ExamKind;
  format: ExamFormat;
  status: ExamStatus;
  duration_minutes: number;
  opens_at: string | null;
  closes_at: string | null;
  question_total: number;
  attempt_total: number;
  result_release: ResultRelease;
  results_published_at: string | null;
  updated_at: string;
  /** Decimal string; 0 means free. */
  price: string;
  sale_price: string | null;
  sale_ends_at: string | null;
  /** A course exam that can also be taken without the course. */
  sold_separately: boolean;
  category: number | null;
  category_name: string;
};

export type AdminExam = AdminExamSummary & {
  instructions: string;
  summary: string;
  upload_minutes: number;
  question_count: number | null;
  shuffle_questions: boolean;
  shuffle_options: boolean;
  negative_marking: boolean;
  pass_marks: string | null;
  max_attempts: number | null;
  allow_revisit: boolean;
  show_answers: boolean;
  show_explanations: boolean;
  ranking_enabled: boolean;
  published_at: string | null;
  total_marks: string;
  drawn_questions: number;
  abilities: { edit: boolean; structure: boolean; delete: boolean };
  publish_problems: string[];
  results_released: boolean;
  created_at: string;
};

export type ExamQuestionLink = {
  id: number;
  question: AdminQuestionSummary;
  position: number;
  marks: string;
  negative_marks: string;
};

export type AdminAttempt = {
  id: number;
  learner: { id: number; full_name: string; email: string };
  number: number;
  status: AttemptStatus;
  started_at: string;
  deadline: string;
  ended_at: string | null;
  score: string | null;
  max_score: string;
  correct_count: number;
  incorrect_count: number;
  unanswered_count: number;
  passed: boolean | null;
  time_spent_seconds: number | null;
};

export type ExamAnalytics = {
  attempts: number;
  learners: number;
  in_progress: number;
  expired: number;
  awaiting_review: number;
  average_score: string | null;
  highest_score: string | null;
  lowest_score: string | null;
  pass_rate: string | null;
  distribution: { range: string; count: number }[];
  questions: { question_id: number; seen: number; correct: number; incorrect: number; unanswered: number; correct_rate: string }[];
};

// --- Marking written answers ------------------------------------------------

export type ReviewState = "unassigned" | "assigned" | "completed";

export type ReviewPerson = { id: number; full_name: string; email: string };

export type ReviewSummary = {
  id: number;
  state: ReviewState;
  attempt: { id: number; number: number; status: AttemptStatus; ended_at: string | null; score: string | null; max_score: string; passed: boolean | null };
  exam: { id: number; title: string; slug: string };
  /** Email is empty for reviewers who only mark. */
  learner: ReviewPerson;
  reviewer: ReviewPerson | null;
  assigned_at: string | null;
  completed_at: string | null;
  sheet: { page_count: number; render_status: AnswerSheet["render_status"]; size_bytes: number; optimized_bytes: number } | null;
  abilities: { assign: boolean; mark: boolean; reopen: boolean };
  created_at: string;
};

export type ReviewQuestion = {
  id: number;
  position: number;
  topic: string;
  content: SnapshotContent;
  marks: string;
  /** The question's explanation, shown to reviewers as the marking guide. */
  marking_guide: string;
  awarded_marks: string | null;
  feedback: string;
};

export type ReviewDetail = ReviewSummary & { feedback: string; questions: ReviewQuestion[]; answer_sheet: AnswerSheet | null };

export type ReviewerOption = { id: number; full_name: string; email: string; pending: number };
