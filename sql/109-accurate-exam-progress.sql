-- Count expected and recorded exam entries by each admitted student's
-- applicable class subjects so progress remains accurate for class-specific exams.
DROP FUNCTION IF EXISTS public.get_exam_overview(UUID);

CREATE FUNCTION public.get_exam_overview(p_school_id UUID)
RETURNS TABLE (
  exam_id UUID,
  subject_count INTEGER,
  class_coverage INTEGER,
  class_names TEXT[],
  student_count INTEGER,
  result_count BIGINT,
  expected_slot_count BIGINT,
  recorded_slot_count BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH allowed AS (
    SELECT (
      public.can_access_school_data(p_school_id)
      OR public.is_school_examiner(p_school_id)
    ) AS ok
  ),
  admitted AS (
    SELECT DISTINCT a.student_id, a.class_applying
    FROM public.applications AS a
    WHERE (SELECT ok FROM allowed)
      AND a.school_id = p_school_id
      AND a.status = 'admitted'
      AND a.class_applying IS NOT NULL
  ),
  admitted_counts AS (
    SELECT a.class_applying, COUNT(*)::integer AS student_count
    FROM admitted AS a
    GROUP BY a.class_applying
  ),
  subject_stats AS (
    SELECT
      es.exam_id,
      COUNT(DISTINCT es.subject)::integer AS subject_count,
      BOOL_OR(es.class_name IS NULL) AS covers_all,
      COALESCE(
        ARRAY_AGG(DISTINCT es.class_name) FILTER (WHERE es.class_name IS NOT NULL),
        '{}'::text[]
      ) AS class_names
    FROM public.exam_subjects AS es
    JOIN public.exams AS e ON e.id = es.exam_id
    WHERE (SELECT ok FROM allowed)
      AND e.school_id = p_school_id
    GROUP BY es.exam_id
  ),
  result_stats AS (
    SELECT er.exam_id, COUNT(*)::bigint AS result_count
    FROM public.exam_results AS er
    WHERE (SELECT ok FROM allowed)
      AND er.school_id = p_school_id
    GROUP BY er.exam_id
  ),
  expected_slots AS (
    SELECT es.exam_id, a.student_id, LOWER(BTRIM(es.subject)) AS subject_key
    FROM public.exam_subjects AS es
    JOIN public.exams AS e ON e.id = es.exam_id
    JOIN admitted AS a
      ON es.class_name IS NULL
      OR es.class_name = a.class_applying
    WHERE (SELECT ok FROM allowed)
      AND e.school_id = p_school_id
    GROUP BY es.exam_id, a.student_id, LOWER(BTRIM(es.subject))
  ),
  recorded_slots AS (
    SELECT er.exam_id, er.student_id, LOWER(BTRIM(er.subject)) AS subject_key
    FROM public.exam_results AS er
    WHERE er.school_id = p_school_id
      AND er.marks_obtained IS NOT NULL
    GROUP BY er.exam_id, er.student_id, LOWER(BTRIM(er.subject))
  ),
  progress_stats AS (
    SELECT
      expected.exam_id,
      COUNT(*)::bigint AS expected_slot_count,
      COUNT(recorded.student_id)::bigint AS recorded_slot_count
    FROM expected_slots AS expected
    LEFT JOIN recorded_slots AS recorded
      ON recorded.exam_id = expected.exam_id
      AND recorded.student_id = expected.student_id
      AND recorded.subject_key = expected.subject_key
    GROUP BY expected.exam_id
  )
  SELECT
    e.id,
    COALESCE(s.subject_count, 0),
    CASE
      WHEN s.exam_id IS NULL THEN 0
      WHEN s.covers_all THEN (SELECT COUNT(*)::integer FROM admitted_counts)
      ELSE COALESCE(cardinality(s.class_names), 0)
    END,
    CASE
      WHEN s.covers_all THEN COALESCE(
        (SELECT ARRAY_AGG(ac.class_applying) FROM admitted_counts AS ac),
        '{}'::text[]
      )
      ELSE COALESCE(s.class_names, '{}'::text[])
    END,
    CASE
      WHEN s.exam_id IS NULL THEN 0
      WHEN s.covers_all THEN COALESCE(
        (SELECT SUM(ac.student_count)::integer FROM admitted_counts AS ac),
        0
      )
      ELSE COALESCE((
        SELECT SUM(ac.student_count)::integer
        FROM admitted_counts AS ac
        WHERE ac.class_applying = ANY(s.class_names)
      ), 0)
    END,
    COALESCE(r.result_count, 0),
    COALESCE(p.expected_slot_count, 0),
    COALESCE(p.recorded_slot_count, 0)
  FROM public.exams AS e
  LEFT JOIN subject_stats AS s ON s.exam_id = e.id
  LEFT JOIN result_stats AS r ON r.exam_id = e.id
  LEFT JOIN progress_stats AS p ON p.exam_id = e.id
  WHERE (SELECT ok FROM allowed)
    AND e.school_id = p_school_id;
$$;

REVOKE ALL ON FUNCTION public.get_exam_overview(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_exam_overview(UUID) TO authenticated;
