-- Store manually entered attendance with each exam and apply a shared total
-- school-day count across all students on that exam.
ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS total_attendance_days INTEGER
  CHECK (total_attendance_days IS NULL OR total_attendance_days > 0);

ALTER TABLE public.exam_student_details
  ADD COLUMN IF NOT EXISTS attendance_days_present INTEGER
  CHECK (attendance_days_present IS NULL OR attendance_days_present >= 0);
