-- Keep teacher report-card edits scoped to their own school and assigned classes.
CREATE OR REPLACE FUNCTION public.is_teacher_for_class(p_class TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_class IS NULL OR BTRIM(p_class) = '' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.teachers t
    WHERE t.user_id = auth.uid()
      AND t.is_approved = true
      AND (
        EXISTS (
          SELECT 1
          FROM unnest(string_to_array(COALESCE(t.class_taught, ''), ',')) AS assigned(class_name)
          WHERE BTRIM(assigned.class_name) = p_class
        )
        OR EXISTS (
          SELECT 1
          FROM public.teacher_classes_subjects tcs
          WHERE tcs.teacher_id = t.id
            AND tcs.class_name = p_class
        )
      )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.is_teacher_for_class(TEXT) TO authenticated;

DROP POLICY IF EXISTS "Admins and teachers manage own school exam details"
  ON public.exam_student_details;
DROP POLICY IF EXISTS "Admins manage exam student details"
  ON public.exam_student_details;

CREATE POLICY "Admins manage exam student details"
  ON public.exam_student_details FOR ALL
  USING (
    public.user_has_role('super_admin')
    OR public.can_access_school_data(
      (SELECT e.school_id FROM public.exams e WHERE e.id = exam_student_details.exam_id)
    )
    OR EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      JOIN public.teachers t
        ON t.user_id = auth.uid()
       AND t.is_approved = true
       AND t.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND public.is_teacher_for_class(a.class_applying)
    )
  )
  WITH CHECK (
    public.user_has_role('super_admin')
    OR public.can_access_school_data(
      (SELECT e.school_id FROM public.exams e WHERE e.id = exam_student_details.exam_id)
    )
    OR EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      JOIN public.teachers t
        ON t.user_id = auth.uid()
       AND t.is_approved = true
       AND t.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND public.is_teacher_for_class(a.class_applying)
    )
  );
