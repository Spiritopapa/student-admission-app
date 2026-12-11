import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, BookOpen, ClipboardList, Users } from 'lucide-react';
import { useSchoolId } from '../../hooks/useSchool';
import { PageHeader, Card, Spinner, StatCard } from '../../components/ui';
import { supabase } from '../../lib/supabase';

const QUICK_LINKS = [
  { to: '/examiner/exams', title: 'Manage examinations', description: 'Set up exams, enter results, and review school-wide progress.', icon: Award },
  { to: '/examiner/grading', title: 'Grading system', description: 'Review and update the school grading scale.', icon: ClipboardList },
  { to: '/examiner/classes', title: 'Manage classes', description: 'Create and update the classes used for exam organization.', icon: BookOpen },
  { to: '/examiner/students', title: 'Manage students', description: 'Review student records and update class information.', icon: Users },
];

export default function ExaminerHome() {
  const schoolId = useSchoolId();
  const [counts, setCounts] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!schoolId) return;
    let active = true;
    Promise.all([
      supabase.from('exams').select('id', { count: 'exact', head: true }).eq('school_id', schoolId),
      supabase.from('classes').select('id', { count: 'exact', head: true }).eq('school_id', schoolId),
      supabase.from('applications').select('id', { count: 'exact', head: true }).eq('school_id', schoolId),
    ]).then(([exams, classes, students]) => {
      if (!active) return;
      const failed = [exams, classes, students].find((result) => result.error);
      if (failed) {
        setError(failed.error.message);
        return;
      }
      setCounts({ exams: exams.count || 0, classes: classes.count || 0, students: students.count || 0 });
    });
    return () => { active = false; };
  }, [schoolId]);

  return (
    <div>
      <PageHeader
        title="Examiner Dashboard"
        subtitle="Monitor and manage examinations across the school, classes, and students."
        icon={Award}
      />
      {error ? <p role="alert" className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">Could not load dashboard totals: {error}</p> : null}
      {counts ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <StatCard label="Examinations" value={counts.exams} icon={Award} />
          <StatCard label="Classes" value={counts.classes} icon={BookOpen} />
          <StatCard label="Students" value={counts.students} icon={Users} />
        </div>
      ) : !error ? <Spinner label="Loading examination overview..." /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {QUICK_LINKS.map(({ to, title, description, icon: Icon }) => (
          <Card key={to} className="flex flex-col items-start p-5">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 font-bold text-slate-900">{title}</h2>
            <p className="mt-1 flex-1 text-sm text-slate-500">{description}</p>
            <Link to={to} className="btn-secondary mt-4 inline-flex px-4 py-2.5 text-sm">Open</Link>
          </Card>
        ))}
      </div>
    </div>
  );
}
