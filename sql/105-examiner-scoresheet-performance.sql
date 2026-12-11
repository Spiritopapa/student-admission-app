-- Keep examiner score-sheet reads scoped and avoid rechecking the examiner
-- account for every row returned by the roster and result queries.

CREATE INDEX IF NOT EXISTS idx_applications_exam_sheet
  ON public.applications (school_id, class_applying, last_name, student_id)
  WHERE status = 'admitted';

CREATE INDEX IF NOT EXISTS idx_exam_subjects_exam_class_subject
  ON public.exam_subjects (exam_id, class_name, subject, id);

DROP POLICY IF EXISTS "Examiners manage school students" ON public.applications;
CREATE POLICY "Examiners manage school students"
  ON public.applications FOR ALL
  USING (
    applications.school_id = (SELECT public.get_user_school_id())
    AND (SELECT public.is_school_examiner((SELECT public.get_user_school_id())))
  )
  WITH CHECK (
    applications.school_id = (SELECT public.get_user_school_id())
    AND (SELECT public.is_school_examiner((SELECT public.get_user_school_id())))
  );

DROP POLICY IF EXISTS "Examiners manage school exam results" ON public.exam_results;
CREATE POLICY "Examiners manage school exam results"
  ON public.exam_results FOR ALL
  USING (
    exam_results.school_id = (SELECT public.get_user_school_id())
    AND (SELECT public.is_school_examiner((SELECT public.get_user_school_id())))
    AND EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_results.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_results.exam_id
        AND e.school_id = exam_results.school_id
    )
  )
  WITH CHECK (
    exam_results.school_id = (SELECT public.get_user_school_id())
    AND (SELECT public.is_school_examiner((SELECT public.get_user_school_id())))
    AND EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_results.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_results.exam_id
        AND e.school_id = exam_results.school_id
    )
  );

DROP POLICY IF EXISTS "Examiners manage school exam student details" ON public.exam_student_details;
CREATE POLICY "Examiners manage school exam student details"
  ON public.exam_student_details FOR ALL
  USING (
    (SELECT public.is_school_examiner((SELECT public.get_user_school_id())))
    AND EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND e.school_id = (SELECT public.get_user_school_id())
    )
  )
  WITH CHECK (
    (SELECT public.is_school_examiner((SELECT public.get_user_school_id())))
    AND EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND e.school_id = (SELECT public.get_user_school_id())
    )
  );
