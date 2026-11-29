-- 100 - Fast, access-checked result counts for the examination overview
--
-- The old summary function joined exams and evaluated row-level policies for
-- every result before grouping. On schools with many results it could time out
-- whenever realtime refreshed the examination page after a score was entered.

CREATE INDEX IF NOT EXISTS idx_exam_results_school_exam
  ON public.exam_results (school_id, exam_id);

CREATE OR REPLACE FUNCTION public.get_exam_result_counts(
  p_school_id uuid,
  p_exam_ids uuid[]
)
RETURNS TABLE (exam_id uuid, result_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT er.exam_id, COUNT(*)::bigint AS result_count
  FROM public.exam_results AS er
  WHERE public.can_access_school_data(p_school_id)
    AND er.school_id = p_school_id
    AND er.exam_id = ANY(p_exam_ids)
  GROUP BY er.exam_id;
$$;

GRANT EXECUTE ON FUNCTION public.get_exam_result_counts(uuid, uuid[]) TO authenticated;
