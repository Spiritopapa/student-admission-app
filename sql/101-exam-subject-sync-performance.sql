-- 101 - Keep automatic class-to-exam subject synchronization fast.
--
-- These match the two filtered reads made whenever an administrator selects a
-- class in the examination score sheet. The indexes are safe to re-run.

CREATE INDEX IF NOT EXISTS idx_exam_subjects_exam_class_subject
  ON public.exam_subjects (exam_id, class_name, subject);

CREATE INDEX IF NOT EXISTS idx_class_subjects_school_class_subject
  ON public.class_subjects (school_id, class_name, subject_name);
