CREATE OR REPLACE FUNCTION public.get_exam_report_subjects(p_exam_id uuid)
RETURNS TABLE (subject text, class_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_school_id uuid;
BEGIN
  SELECT e.school_id
  INTO v_school_id
  FROM public.exams AS e
  WHERE e.id = p_exam_id;

  IF v_school_id IS NULL THEN
    RAISE EXCEPTION 'Exam not found.';
  END IF;

  IF NOT (
    public.user_has_role('super_admin')
    OR (
      (public.user_has_role('admin') OR public.user_has_role('sub_admin'))
      AND public.user_belongs_to_school(v_school_id)
    )
    OR public.is_school_examiner(v_school_id)
    OR EXISTS (
      SELECT 1
      FROM public.teachers AS t
      WHERE t.user_id = auth.uid()
        AND t.school_id = v_school_id
        AND t.is_approved = true
    )
  ) THEN
    RAISE EXCEPTION 'Not authorized to view report-card subjects.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
  SELECT es.subject, es.class_name
  FROM public.exam_subjects AS es
  WHERE es.exam_id = p_exam_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_exam_report_subjects(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_exam_report_subjects(uuid) TO authenticated;
