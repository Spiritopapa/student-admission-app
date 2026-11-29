-- 102 - Examination tab summary without a statement timeout
--
-- Opening Examinations loaded every exam subject and every admitted student
-- through row-level policies. Student and parent policies on exam_subjects
-- scanned exam_results for each subject, and the student list scanned
-- parent/teacher policies for each application. Either statement can exceed
-- the database timeout. The page then discarded the subject rows and showed
-- "Could not load exam summary".
--
-- get_exam_overview checks school access once, then aggregates subjects,
-- classes, admitted students, and scores without those policies.
-- The exam_subjects policies below keep the same visibility, but an admin
-- read no longer has to probe exam_results.

CREATE INDEX IF NOT EXISTS idx_applications_school_status_class
  ON public.applications (school_id, status, class_applying);

CREATE INDEX IF NOT EXISTS idx_exam_results_school_exam
  ON public.exam_results (school_id, exam_id);

-- Cache the signed-in user's role and school for the whole statement.
-- Policies call these once per row today; STABLE lets Postgres reuse the result.
CREATE OR REPLACE FUNCTION public.user_has_role(p_role TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
    AND role = p_role
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_school_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  school_id UUID;
BEGIN
  SELECT p.school_id INTO school_id
  FROM public.profiles p
  WHERE p.id = auth.uid();
  RETURN school_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.user_belongs_to_school(p_school_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
    AND school_id = p_school_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.can_access_school_data(p_school_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.user_has_role('super_admin') THEN
    RETURN true;
  END IF;
  RETURN public.user_belongs_to_school(p_school_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.is_approved_teacher()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.teachers
    WHERE user_id = auth.uid()
    AND is_approved = true
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_school_staff(p_school_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_school_id IS NULL THEN
    RETURN false;
  END IF;
  IF public.user_has_role('super_admin') THEN
    RETURN true;
  END IF;
  RETURN public.user_belongs_to_school(p_school_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_exam_overview(p_school_id uuid)
RETURNS TABLE (
  exam_id uuid,
  subject_count integer,
  class_coverage integer,
  class_names text[],
  student_count integer,
  result_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH allowed AS (
    SELECT public.can_access_school_data(p_school_id) AS ok
  ),
  admitted AS (
    SELECT a.class_applying, COUNT(*)::integer AS student_count
    FROM public.applications AS a
    WHERE (SELECT ok FROM allowed)
      AND a.school_id = p_school_id
      AND a.status = 'admitted'
      AND a.class_applying IS NOT NULL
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
  )
  SELECT
    e.id AS exam_id,
    COALESCE(s.subject_count, 0) AS subject_count,
    CASE
      WHEN s.exam_id IS NULL THEN 0
      WHEN s.covers_all THEN (SELECT COUNT(*)::integer FROM admitted)
      ELSE COALESCE(cardinality(s.class_names), 0)
    END AS class_coverage,
    CASE
      WHEN s.covers_all THEN COALESCE((SELECT ARRAY_AGG(admitted.class_applying) FROM admitted), '{}'::text[])
      ELSE COALESCE(s.class_names, '{}'::text[])
    END AS class_names,
    CASE
      WHEN s.exam_id IS NULL THEN 0
      WHEN s.covers_all THEN COALESCE((SELECT SUM(admitted.student_count)::integer FROM admitted), 0)
      ELSE COALESCE((
        SELECT SUM(admitted.student_count)::integer
        FROM admitted
        WHERE admitted.class_applying = ANY (s.class_names)
      ), 0)
    END AS student_count,
    COALESCE(r.result_count, 0) AS result_count
  FROM public.exams AS e
  LEFT JOIN subject_stats AS s ON s.exam_id = e.id
  LEFT JOIN result_stats AS r ON r.exam_id = e.id
  WHERE (SELECT ok FROM allowed)
    AND e.school_id = p_school_id;
$$;

REVOKE ALL ON FUNCTION public.get_exam_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_exam_overview(uuid) TO authenticated;

-- Staff reads were timing out because these permissive policies are OR-combined
-- with the admin policy, so Postgres still walked exam_results.
DROP POLICY IF EXISTS "Students view exam subjects for their exams" ON public.exam_subjects;
DROP POLICY IF EXISTS "Students view own school exam subjects" ON public.exam_subjects;
DROP POLICY IF EXISTS "Students view published exam subjects" ON public.exam_subjects;
DROP POLICY IF EXISTS "Parents view exam subjects for ward exams" ON public.exam_subjects;
DROP POLICY IF EXISTS "Parents view ward school exam subjects" ON public.exam_subjects;

CREATE POLICY "Students view published exam subjects"
  ON public.exam_subjects FOR SELECT
  USING (
    (SELECT public.user_has_role('student'))
    AND EXISTS (
      SELECT 1
      FROM public.applications AS a
      JOIN public.exams AS e ON e.id = exam_subjects.exam_id
      WHERE a.user_id = (SELECT auth.uid())
        AND a.school_id = e.school_id
        AND e.is_active = true
    )
  );

CREATE POLICY "Parents view published ward exam subjects"
  ON public.exam_subjects FOR SELECT
  USING (
    (SELECT public.user_has_role('parent'))
    AND EXISTS (
      SELECT 1
      FROM public.parent_links AS pl
      JOIN public.applications AS a ON a.student_id = pl.student_id
      JOIN public.exams AS e ON e.id = exam_subjects.exam_id AND e.school_id = a.school_id
      WHERE pl.parent_user_id = (SELECT auth.uid())
        AND e.is_active = true
    )
  );

DROP POLICY IF EXISTS "Admins manage exam subjects" ON public.exam_subjects;
CREATE POLICY "Admins manage exam subjects"
  ON public.exam_subjects FOR ALL
  USING (
    (SELECT public.user_has_role('super_admin'))
    OR EXISTS (
      SELECT 1
      FROM public.exams AS e
      WHERE e.id = exam_subjects.exam_id
        AND e.school_id = (SELECT public.get_user_school_id())
    )
  )
  WITH CHECK (
    (SELECT public.user_has_role('super_admin'))
    OR EXISTS (
      SELECT 1
      FROM public.exams AS e
      WHERE e.id = exam_subjects.exam_id
        AND e.school_id = (SELECT public.get_user_school_id())
    )
  );

DROP POLICY IF EXISTS "Teachers view own school exam subjects" ON public.exam_subjects;
CREATE POLICY "Teachers view own school exam subjects"
  ON public.exam_subjects FOR SELECT
  USING (
    (SELECT public.is_approved_teacher())
    AND EXISTS (
      SELECT 1
      FROM public.exams AS e
      JOIN public.teachers AS t ON t.school_id = e.school_id
      WHERE e.id = exam_subjects.exam_id
        AND t.user_id = (SELECT auth.uid())
        AND t.is_approved = true
    )
  );
