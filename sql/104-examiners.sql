-- Examiner accounts can manage school exam workflows and related class/student data.

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_role_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('super_admin','admin','sub_admin','teacher','student','parent','accountant','examiner'));

CREATE TABLE IF NOT EXISTS public.examiners (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id TEXT UNIQUE NOT NULL,
  full_name       TEXT NOT NULL,
  email           TEXT,
  phone           TEXT,
  user_id         UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  is_approved     BOOLEAN NOT NULL DEFAULT true,
  created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  school_id       UUID REFERENCES public.schools(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.examiners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "School staff manage examiners" ON public.examiners;
CREATE POLICY "School staff manage examiners"
  ON public.examiners FOR ALL
  USING (
    (public.user_has_role('admin') OR public.user_has_role('sub_admin'))
    AND public.user_belongs_to_school(examiners.school_id)
  )
  WITH CHECK (
    (public.user_has_role('admin') OR public.user_has_role('sub_admin'))
    AND public.user_belongs_to_school(examiners.school_id)
  );

DROP POLICY IF EXISTS "Examiners view own record" ON public.examiners;
CREATE POLICY "Examiners view own record"
  ON public.examiners FOR SELECT
  USING (user_id = auth.uid());

CREATE INDEX IF NOT EXISTS idx_examiners_registration_id ON public.examiners(registration_id);
CREATE INDEX IF NOT EXISTS idx_examiners_user_id ON public.examiners(user_id);
CREATE INDEX IF NOT EXISTS idx_examiners_school_id ON public.examiners(school_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.examiners TO authenticated;
GRANT ALL ON public.examiners TO service_role;

CREATE OR REPLACE FUNCTION public.is_school_examiner(p_school_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_school_id IS NOT NULL
    AND public.user_has_role('examiner')
    AND public.user_belongs_to_school(p_school_id)
    AND EXISTS (
      SELECT 1 FROM public.examiners e
      WHERE e.user_id = auth.uid()
        AND e.school_id = p_school_id
        AND e.is_approved = true
    );
$$;

GRANT EXECUTE ON FUNCTION public.is_school_examiner(UUID) TO authenticated;

-- Keep examiners out of the general school-staff access helpers. Their
-- capabilities are granted explicitly on exam, class, and student records.
CREATE OR REPLACE FUNCTION public.can_access_school_data(p_school_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.user_has_role('examiner') THEN
    RETURN false;
  END IF;
  IF public.user_has_role('super_admin') THEN
    RETURN true;
  END IF;
  RETURN public.user_belongs_to_school(p_school_id);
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
  IF p_school_id IS NULL OR public.user_has_role('examiner') THEN
    RETURN false;
  END IF;
  IF public.user_has_role('super_admin') THEN
    RETURN true;
  END IF;
  RETURN public.user_belongs_to_school(p_school_id);
END;
$$;

DROP POLICY IF EXISTS "Examiners manage school students" ON public.applications;
CREATE POLICY "Examiners manage school students"
  ON public.applications FOR ALL
  USING (public.is_school_examiner(applications.school_id))
  WITH CHECK (public.is_school_examiner(applications.school_id));

DROP POLICY IF EXISTS "Examiners manage school classes" ON public.classes;
CREATE POLICY "Examiners manage school classes"
  ON public.classes FOR ALL
  USING (public.is_school_examiner(classes.school_id))
  WITH CHECK (public.is_school_examiner(classes.school_id));

DROP POLICY IF EXISTS "Examiners manage school subjects" ON public.subjects;
CREATE POLICY "Examiners manage school subjects"
  ON public.subjects FOR ALL
  USING (public.is_school_examiner(subjects.school_id))
  WITH CHECK (public.is_school_examiner(subjects.school_id));

DROP POLICY IF EXISTS "Examiners manage school exams" ON public.exams;
CREATE POLICY "Examiners manage school exams"
  ON public.exams FOR ALL
  USING (public.is_school_examiner(exams.school_id))
  WITH CHECK (public.is_school_examiner(exams.school_id));

DROP POLICY IF EXISTS "Examiners manage school exam results" ON public.exam_results;
CREATE POLICY "Examiners manage school exam results"
  ON public.exam_results FOR ALL
  USING (
    public.is_school_examiner(exam_results.school_id)
    AND EXISTS (
      SELECT 1 FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_results.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_results.exam_id
        AND e.school_id = exam_results.school_id
    )
  )
  WITH CHECK (
    public.is_school_examiner(exam_results.school_id)
    AND EXISTS (
      SELECT 1 FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_results.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_results.exam_id
        AND e.school_id = exam_results.school_id
    )
  );

DROP POLICY IF EXISTS "Examiners manage school exam subjects" ON public.exam_subjects;
CREATE POLICY "Examiners manage school exam subjects"
  ON public.exam_subjects FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_subjects.exam_id
        AND public.is_school_examiner(e.school_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_subjects.exam_id
        AND public.is_school_examiner(e.school_id)
    )
  );

DROP POLICY IF EXISTS "Examiners manage school exam student details" ON public.exam_student_details;
CREATE POLICY "Examiners manage school exam student details"
  ON public.exam_student_details FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND public.is_school_examiner(e.school_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND public.is_school_examiner(e.school_id)
    )
  );

DROP POLICY IF EXISTS "Examiners manage school class subjects" ON public.class_subjects;
CREATE POLICY "Examiners manage school class subjects"
  ON public.class_subjects FOR ALL
  USING (public.is_school_examiner(class_subjects.school_id))
  WITH CHECK (public.is_school_examiner(class_subjects.school_id));

DROP POLICY IF EXISTS "Examiners read school module locks" ON public.school_modules;
CREATE POLICY "Examiners read school module locks"
  ON public.school_modules FOR SELECT
  USING (public.is_school_examiner(school_modules.school_id));

DROP POLICY IF EXISTS "Examiners read school settings" ON public.school_settings;
CREATE POLICY "Examiners read school settings"
  ON public.school_settings FOR SELECT
  USING (public.is_school_examiner(school_settings.school_id));

DROP POLICY IF EXISTS "Admins can manage their school's grading systems" ON public.grading_systems;
CREATE POLICY "Admins can manage their school's grading systems"
  ON public.grading_systems FOR ALL
  USING (
    NOT public.user_has_role('examiner')
    AND school_id = (SELECT school_id FROM public.profiles WHERE id = auth.uid())
  )
  WITH CHECK (
    NOT public.user_has_role('examiner')
    AND school_id = (SELECT school_id FROM public.profiles WHERE id = auth.uid())
  );

DROP POLICY IF EXISTS "Examiners manage school grading systems" ON public.grading_systems;
CREATE POLICY "Examiners manage school grading systems"
  ON public.grading_systems FOR ALL
  USING (public.is_school_examiner(grading_systems.school_id))
  WITH CHECK (public.is_school_examiner(grading_systems.school_id));

DROP POLICY IF EXISTS "Admins manage exam subjects" ON public.exam_subjects;
CREATE POLICY "Admins manage exam subjects"
  ON public.exam_subjects FOR ALL
  USING (
    (SELECT public.user_has_role('super_admin'))
    OR (
      NOT public.user_has_role('examiner')
      AND EXISTS (
        SELECT 1 FROM public.exams e
        WHERE e.id = exam_subjects.exam_id
          AND e.school_id = (SELECT public.get_user_school_id())
      )
    )
  )
  WITH CHECK (
    (SELECT public.user_has_role('super_admin'))
    OR (
      NOT public.user_has_role('examiner')
      AND EXISTS (
        SELECT 1 FROM public.exams e
        WHERE e.id = exam_subjects.exam_id
          AND e.school_id = (SELECT public.get_user_school_id())
      )
    )
  );

CREATE OR REPLACE FUNCTION public.generate_examiner_id()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (
    public.user_has_role('admin') OR public.user_has_role('sub_admin')
  ) THEN
    RAISE EXCEPTION 'Only school administrators can generate Examiner IDs';
  END IF;
  RETURN 'EXM-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
END;
$$;

GRANT EXECUTE ON FUNCTION public.generate_examiner_id() TO authenticated;

CREATE OR REPLACE FUNCTION public.check_examiner_id_exists(p_registration_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.examiners
    WHERE upper(registration_id) = upper(trim(p_registration_id))
      AND is_approved = true
  );
$$;

CREATE OR REPLACE FUNCTION public.get_examiner_registration_info(p_registration_id TEXT)
RETURNS TABLE(full_name TEXT, school_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT e.full_name, e.school_id
  FROM public.examiners e
  WHERE upper(e.registration_id) = upper(trim(p_registration_id))
    AND e.is_approved = true
    AND e.user_id IS NULL;
$$;

CREATE OR REPLACE FUNCTION public.link_examiner_to_user(p_registration_id TEXT, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_examiner public.examiners%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'You can only link your own Examiner account';
  END IF;
  IF lower(COALESCE(auth.jwt()->'user_metadata'->>'registration_id', '')) <> lower(trim(p_registration_id)) THEN
    RAISE EXCEPTION 'Examiner registration ID does not match this account';
  END IF;

  SELECT * INTO v_examiner
  FROM public.examiners
  WHERE upper(registration_id) = upper(trim(p_registration_id))
  FOR UPDATE;

  IF NOT FOUND OR NOT v_examiner.is_approved THEN
    RAISE EXCEPTION 'Approved Examiner registration ID not found';
  END IF;
  IF v_examiner.user_id IS NOT NULL AND v_examiner.user_id <> p_user_id THEN
    RAISE EXCEPTION 'This Examiner ID is already linked to an account';
  END IF;

  UPDATE public.examiners
  SET user_id = p_user_id
  WHERE id = v_examiner.id;
  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_examiner_id_exists(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_examiner_registration_info(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_examiner_to_user(TEXT, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_exam_result_counts(
  p_school_id UUID,
  p_exam_ids UUID[]
)
RETURNS TABLE (exam_id UUID, result_count BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT er.exam_id, COUNT(*)::bigint
  FROM public.exam_results er
  WHERE (
    public.can_access_school_data(p_school_id)
    OR public.is_school_examiner(p_school_id)
  )
    AND er.school_id = p_school_id
    AND er.exam_id = ANY(p_exam_ids)
  GROUP BY er.exam_id;
$$;

CREATE OR REPLACE FUNCTION public.get_exam_overview(p_school_id UUID)
RETURNS TABLE (
  exam_id UUID,
  subject_count INTEGER,
  class_coverage INTEGER,
  class_names TEXT[],
  student_count INTEGER,
  result_count BIGINT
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
    SELECT a.class_applying, COUNT(*)::integer AS student_count
    FROM public.applications a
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
    FROM public.exam_subjects es
    JOIN public.exams e ON e.id = es.exam_id
    WHERE (SELECT ok FROM allowed)
      AND e.school_id = p_school_id
    GROUP BY es.exam_id
  ),
  result_stats AS (
    SELECT er.exam_id, COUNT(*)::bigint AS result_count
    FROM public.exam_results er
    WHERE (SELECT ok FROM allowed)
      AND er.school_id = p_school_id
    GROUP BY er.exam_id
  )
  SELECT
    e.id,
    COALESCE(s.subject_count, 0),
    CASE
      WHEN s.exam_id IS NULL THEN 0
      WHEN s.covers_all THEN (SELECT COUNT(*)::integer FROM admitted)
      ELSE COALESCE(cardinality(s.class_names), 0)
    END,
    CASE
      WHEN s.covers_all THEN COALESCE((SELECT ARRAY_AGG(admitted.class_applying) FROM admitted), '{}'::text[])
      ELSE COALESCE(s.class_names, '{}'::text[])
    END,
    CASE
      WHEN s.exam_id IS NULL THEN 0
      WHEN s.covers_all THEN COALESCE((SELECT SUM(admitted.student_count)::integer FROM admitted), 0)
      ELSE COALESCE((
        SELECT SUM(admitted.student_count)::integer
        FROM admitted
        WHERE admitted.class_applying = ANY(s.class_names)
      ), 0)
    END,
    COALESCE(r.result_count, 0)
  FROM public.exams e
  LEFT JOIN subject_stats s ON s.exam_id = e.id
  LEFT JOIN result_stats r ON r.exam_id = e.id
  WHERE (SELECT ok FROM allowed)
    AND e.school_id = p_school_id;
$$;

REVOKE ALL ON FUNCTION public.get_exam_overview(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_exam_overview(UUID) TO authenticated;
