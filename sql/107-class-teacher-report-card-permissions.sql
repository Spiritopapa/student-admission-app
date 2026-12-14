CREATE TABLE IF NOT EXISTS public.class_teacher_assignments (
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  class_name TEXT NOT NULL CHECK (BTRIM(class_name) <> ''),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, class_name),
  UNIQUE (teacher_id, school_id, class_name)
);

ALTER TABLE public.class_teacher_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage class teacher assignments"
  ON public.class_teacher_assignments;
CREATE POLICY "Admins manage class teacher assignments"
  ON public.class_teacher_assignments FOR ALL
  USING (
    public.user_has_role('super_admin')
    OR (
      (public.user_has_role('admin') OR public.user_has_role('sub_admin'))
      AND public.user_belongs_to_school(class_teacher_assignments.school_id)
    )
  )
  WITH CHECK (
    public.user_has_role('super_admin')
    OR (
      (public.user_has_role('admin') OR public.user_has_role('sub_admin'))
      AND public.user_belongs_to_school(class_teacher_assignments.school_id)
    )
  );

DROP POLICY IF EXISTS "Teachers view own class teacher assignments"
  ON public.class_teacher_assignments;
CREATE POLICY "Teachers view own class teacher assignments"
  ON public.class_teacher_assignments FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.teachers t
      WHERE t.id = class_teacher_assignments.teacher_id
        AND t.user_id = auth.uid()
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.class_teacher_assignments TO authenticated;

CREATE OR REPLACE FUNCTION public.is_class_teacher_for_class(
  p_class TEXT,
  p_school_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.class_teacher_assignments assignment
    JOIN public.teachers teacher
      ON teacher.id = assignment.teacher_id
    WHERE assignment.school_id = p_school_id
      AND assignment.class_name = BTRIM(p_class)
      AND teacher.school_id = assignment.school_id
      AND teacher.user_id = auth.uid()
      AND teacher.is_approved = true
      AND COALESCE(teacher.is_active, true)
      AND COALESCE(teacher.staff_type, 'teaching') <> 'non_teaching'
  );
$$;

REVOKE ALL ON FUNCTION public.is_class_teacher_for_class(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_class_teacher_for_class(TEXT, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_teacher_class_teacher_assignments(
  p_teacher_id UUID,
  p_class_names TEXT[]
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_school_id UUID;
  v_user_id UUID;
  v_staff_type TEXT;
  v_is_active BOOLEAN;
  v_class_names TEXT[];
BEGIN
  IF NOT public.user_has_role('super_admin')
     AND NOT (public.user_has_role('admin') OR public.user_has_role('sub_admin')) THEN
    RAISE EXCEPTION 'Not authorized to assign class teachers.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT t.school_id, t.user_id, t.staff_type, t.is_active
  INTO v_school_id, v_user_id, v_staff_type, v_is_active
  FROM public.teachers t
  WHERE t.id = p_teacher_id;

  IF v_school_id IS NULL THEN
    RAISE EXCEPTION 'Teacher not found.';
  END IF;

  IF NOT public.user_has_role('super_admin')
     AND NOT public.user_belongs_to_school(v_school_id) THEN
    RAISE EXCEPTION 'Not authorized to assign class teachers.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF CARDINALITY(COALESCE(p_class_names, ARRAY[]::TEXT[])) > 0
     AND (
       v_user_id IS NULL
       OR v_staff_type = 'non_teaching'
       OR NOT COALESCE(v_is_active, true)
     ) THEN
    RAISE EXCEPTION 'Only active, registered teaching staff can be assigned as class teachers.';
  END IF;

  SELECT COALESCE(
    ARRAY_AGG(names.class_name ORDER BY names.class_name),
    ARRAY[]::TEXT[]
  )
  INTO v_class_names
  FROM (
    SELECT DISTINCT BTRIM(requested.class_name) AS class_name
    FROM UNNEST(COALESCE(p_class_names, ARRAY[]::TEXT[])) AS requested(class_name)
    WHERE NULLIF(BTRIM(requested.class_name), '') IS NOT NULL
  ) names;

  IF EXISTS (
    SELECT 1
    FROM UNNEST(v_class_names) AS requested(class_name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.classes c
      WHERE c.school_id = v_school_id
        AND BTRIM(c.name) = requested.class_name
    )
  ) THEN
    RAISE EXCEPTION 'One or more selected classes do not belong to this school.';
  END IF;

  DELETE FROM public.class_teacher_assignments
  WHERE teacher_id = p_teacher_id
    AND school_id = v_school_id;

  INSERT INTO public.class_teacher_assignments (
    school_id,
    class_name,
    teacher_id,
    assigned_by
  )
  SELECT v_school_id, requested.class_name, p_teacher_id, auth.uid()
  FROM UNNEST(v_class_names) AS requested(class_name);
END;
$$;

REVOKE ALL
  ON FUNCTION public.set_teacher_class_teacher_assignments(UUID, TEXT[])
  FROM PUBLIC;
GRANT EXECUTE
  ON FUNCTION public.set_teacher_class_teacher_assignments(UUID, TEXT[])
  TO authenticated;

DROP POLICY IF EXISTS "Class teachers view assigned class students"
  ON public.applications;
CREATE POLICY "Class teachers view assigned class students"
  ON public.applications FOR SELECT
  USING (
    public.is_class_teacher_for_class(
      applications.class_applying,
      applications.school_id
    )
  );

DROP POLICY IF EXISTS "Class teachers view assigned class exam results"
  ON public.exam_results;
CREATE POLICY "Class teachers view assigned class exam results"
  ON public.exam_results FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.applications a
      WHERE a.student_id = exam_results.student_id
        AND a.school_id = exam_results.school_id
        AND public.is_class_teacher_for_class(
          a.class_applying,
          exam_results.school_id
        )
    )
  );

DROP POLICY IF EXISTS "Admins manage exam student details"
  ON public.exam_student_details;
CREATE POLICY "Admins manage exam student details"
  ON public.exam_student_details FOR ALL
  USING (
    public.user_has_role('super_admin')
    OR (
      (public.user_has_role('admin') OR public.user_has_role('sub_admin'))
      AND public.user_belongs_to_school(
        (SELECT e.school_id FROM public.exams e WHERE e.id = exam_student_details.exam_id)
      )
    )
  )
  WITH CHECK (
    public.user_has_role('super_admin')
    OR (
      (public.user_has_role('admin') OR public.user_has_role('sub_admin'))
      AND public.user_belongs_to_school(
        (SELECT e.school_id FROM public.exams e WHERE e.id = exam_student_details.exam_id)
      )
    )
  );

DROP POLICY IF EXISTS "Teachers view assigned class exam details"
  ON public.exam_student_details;
CREATE POLICY "Teachers view assigned class exam details"
  ON public.exam_student_details FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      JOIN public.teachers t
        ON t.user_id = auth.uid()
       AND t.school_id = e.school_id
       AND t.is_approved = true
      WHERE e.id = exam_student_details.exam_id
        AND (
          public.is_teacher_for_class(a.class_applying)
          OR public.is_class_teacher_for_class(a.class_applying, e.school_id)
        )
    )
  );

DROP POLICY IF EXISTS "Class teachers insert assigned class exam details"
  ON public.exam_student_details;
CREATE POLICY "Class teachers insert assigned class exam details"
  ON public.exam_student_details FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND public.is_class_teacher_for_class(a.class_applying, e.school_id)
    )
  );

DROP POLICY IF EXISTS "Class teachers update assigned class exam details"
  ON public.exam_student_details;
CREATE POLICY "Class teachers update assigned class exam details"
  ON public.exam_student_details FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND public.is_class_teacher_for_class(a.class_applying, e.school_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.applications a
        ON a.student_id = exam_student_details.student_id
       AND a.school_id = e.school_id
      WHERE e.id = exam_student_details.exam_id
        AND public.is_class_teacher_for_class(a.class_applying, e.school_id)
    )
  );
