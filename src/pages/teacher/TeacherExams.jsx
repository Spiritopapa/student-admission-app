import { useEffect, useMemo, useRef, useState } from 'react';
import { Award, Save, RefreshCw, Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { PageHeader, Card, Button, Select, Spinner, EmptyState, Badge } from '../../components/ui';
import { Alert } from '../../components/ui-extras';
import { supabase } from '../../lib/supabase';
import { fetchTeacherClassSet } from '../../lib/queries';
import { buildStudentName } from '../../lib/format';
import { fetchGradingScale, gradeForScale, gradeTone } from '../../lib/gradingScale';
import { openPrintWindow, escapeHtml } from '../../lib/print';
import { parseExamScore } from '../../lib/examScores';
import { photoUrl } from '../../lib/storage';

const esc = escapeHtml;
const SCORE_AUTOSAVE_DELAY_MS = 900;
const SCORE_REFRESH_INTERVAL_MS = 5_000;

function StudentPhoto({ student }) {
  const src = photoUrl(student.student_photo_url);
  const initials = `${student.first_name?.[0] || ''}${student.last_name?.[0] || ''}`.toUpperCase();
  return src ? (
    <img
      src={src}
      alt={`${buildStudentName(student.first_name, student.middle_name, student.last_name)} photo`}
      className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
    />
  ) : (
    <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-500 ring-1 ring-slate-200">
      {initials}
    </span>
  );
}

export default function TeacherExams() {
  const { user } = useAuth();
  const [teacher, setTeacher] = useState(null);
  const [classes, setClasses] = useState([]);
  const [subjectByClass, setSubjectByClass] = useState({});
  const [exams, setExams] = useState([]);
  const [ready, setReady] = useState(false);

  const [examId, setExamId] = useState('');
  const [className, setClassName] = useState('');
  const [subject, setSubject] = useState('');
  const [subjectOptions, setSubjectOptions] = useState([]);

  const [rows, setRows] = useState([]); // { student, classScore, examScoreInput }
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [scale, setScale] = useState(null); // effective grading scale for the chosen class
  const [dirty, setDirty] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const autosaveTimerRef = useRef(null);
  const pendingAutosaveRef = useRef(null);
  const savingRef = useRef(false);
  const scoreVersionRef = useRef(0);
  const rowsRef = useRef(rows);
  const dirtyRef = useRef(dirty);
  rowsRef.current = rows;
  dirtyRef.current = dirty;

  // Class-aware grading scale: class override -> school-wide -> system defaults.
  useEffect(() => {
    if (!teacher?.school_id || !className) {
      setScale(null);
      return;
    }
    let on = true;
    fetchGradingScale(teacher.school_id, className)
      .then((s) => {
        if (on) setScale(s);
      })
      .catch((err) => {
        if (on) setNotice(`Could not load grading scale: ${err.message}`);
      });
    return () => {
      on = false;
    };
  }, [teacher, className]);

  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const { data: t, error: teacherError } = await supabase.from('teachers').select('*').eq('user_id', user.id).maybeSingle();
        if (teacherError) throw new Error(teacherError.message);
        setTeacher(t || null);
        if (!t) return;
        const classNames = await fetchTeacherClassSet(t.id, t.class_taught);
        setClasses(classNames);
        const [
          { data: asigns, error: assignmentsError },
          { data: examsData, error: examsError },
        ] = await Promise.all([
          supabase.from('teacher_classes_subjects').select('class_name, subject_name').eq('teacher_id', t.id),
          supabase.from('exams').select('*').eq('school_id', t.school_id).eq('is_active', true).order('created_at', { ascending: false }),
        ]);
        if (assignmentsError) throw new Error(assignmentsError.message);
        if (examsError) throw new Error(examsError.message);
        const sbc = {};
        (asigns || []).forEach((a) => {
          if (!a.class_name || !a.subject_name) return;
          if (!sbc[a.class_name]) sbc[a.class_name] = [];
          if (!sbc[a.class_name].includes(a.subject_name)) sbc[a.class_name].push(a.subject_name);
        });
        // Legacy fallback: distribute the flat subject list across class_taught.
        if (!Object.keys(sbc).length) {
          const legacyClasses = String(t.class_taught || '').split(',').map((c) => c.trim()).filter(Boolean);
          const legacySubjects = String(t.subject || '').split(',').map((s) => s.trim()).filter(Boolean);
          legacyClasses.forEach((c) => {
            sbc[c] = legacySubjects.slice();
          });
        }
        setSubjectByClass(sbc);
        setExams(examsData || []);
      } catch (err) {
        setNotice('Could not load your exam workspace: ' + err.message);
      } finally {
        setReady(true);
      }
    })();
  }, [user]);

  // Subjects available for the chosen exam + class (only the ones the teacher teaches).
  useEffect(() => {
    if (!examId || !className) {
      setSubjectOptions([]);
      setSubject('');
      return;
    }
    let active = true;
    (async () => {
      try {
        const { data: esRows, error } = await supabase
          .from('exam_subjects')
          .select('subject, class_name')
          .eq('exam_id', examId);
        if (error) throw new Error(error.message);
        if (!active) return;
        const taught = (subjectByClass[className] || []).map((s) => s.toLowerCase());
        const examSubs = (esRows || [])
          .filter((row) => !row.class_name || row.class_name === className)
          .map((row) => row.subject);
        const available = [...new Set(examSubs.filter((s) => taught.includes(s.toLowerCase())))];
        setSubjectOptions(available);
        if (!subject || !available.includes(subject)) setSubject(available[0] || '');
      } catch (err) {
        if (active) {
          setSubjectOptions([]);
          setNotice(`Could not load exam subjects: ${err.message}`);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [examId, className, subject, subjectByClass]);
useEffect(() => {
    if (!examId || !className || !subject || !teacher) {
      rowsRef.current = [];
      setRows([]);
      dirtyRef.current = false;
      setDirty(false);
      setLastSavedAt(null);
      return;
    }
    setLoading(true);
    setNotice('');
    let active = true;
    (async () => {
      try {
        const [
          { data: students, error: studentsError },
          { data: results, error: resultsError },
        ] = await Promise.all([
          supabase
            .from('applications')
            .select('id, student_id, first_name, middle_name, last_name, student_photo_url, class_applying, gender')
            .eq('school_id', teacher.school_id)
            .eq('class_applying', className)
            .eq('status', 'admitted')
            .order('last_name'),
          supabase
            .from('exam_results')
            .select('*')
            .eq('exam_id', examId)
            .eq('subject', subject)
            .eq('school_id', teacher.school_id),
        ]);
        if (studentsError) throw new Error(studentsError.message);
        if (resultsError) throw new Error(resultsError.message);
        if (!active) return;
        const seen = new Set();
        const uniqueStudents = (students || []).filter((s) => {
          if (seen.has(s.student_id)) return false;
          seen.add(s.student_id);
          return true;
        });
        const resMap = new Map((results || []).map((r) => [r.student_id, r]));
        const loadedRows = uniqueStudents.map((st) => {
          const r = resMap.get(st.student_id);
          return {
            student: st,
            classScore: r?.class_score != null ? String(r.class_score) : '',
            examScoreInput: r?.exam_score_input != null ? String(r.exam_score_input) : r?.exam_score != null ? String(r.exam_score * 2) : '',
          };
        });
        rowsRef.current = loadedRows;
        dirtyRef.current = false;
        setRows(loadedRows);
        setDirty(false);
      } catch (err) {
        if (active) setNotice('Could not load students: ' + err.message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [examId, className, subject, teacher]);

  const setRow = (index, field, value) => {
    const nextRows = rowsRef.current.map((row, i) =>
      i === index ? { ...row, [field]: value } : row
    );
    rowsRef.current = nextRows;
    setRows(nextRows);
    const version = ++scoreVersionRef.current;
    dirtyRef.current = true;
    setDirty(true);
    const snapshot = { rows: nextRows, examId, subject, teacher, scale, version };
    pendingAutosaveRef.current = snapshot;
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      if (pendingAutosaveRef.current?.version === version) {
        pendingAutosaveRef.current = null;
      }
      save(snapshot, { automatic: true });
    }, SCORE_AUTOSAVE_DELAY_MS);
  };

  const totalsOf = (r, selectedSubject = subject, selectedScale = scale) => {
    const classScore = parseExamScore(r.classScore, 50);
    const examScoreInput = parseExamScore(r.examScoreInput, 100);
    if (!classScore.valid || !examScoreInput.valid) {
      return { cls: null, esi: null, total: null, perf: null, invalid: true };
    }
    const cls = classScore.value;
    const esi = examScoreInput.value;
    const total = cls !== null || esi !== null
      ? Math.round(Math.min((cls || 0) + (esi || 0) / 2, 100))
      : null;
    const perf = total != null ? gradeForScale(selectedScale?.rows || [], total, selectedSubject) : null;
    return { cls, esi, total, perf, invalid: false };
  };

  const enteredCount = useMemo(() => rows.filter((r) => r.classScore !== '' || r.examScoreInput !== '').length, [rows]);

  const save = async (snapshot = null, { automatic = false } = {}) => {
    const saveSnapshot = snapshot || {
      rows: rowsRef.current,
      examId,
      subject,
      teacher,
      scale,
      version: scoreVersionRef.current,
    };
    if (!saveSnapshot.rows.length || !saveSnapshot.teacher) return;
    if (savingRef.current) {
      if (automatic && saveSnapshot.version === scoreVersionRef.current) {
        pendingAutosaveRef.current = saveSnapshot;
        autosaveTimerRef.current = setTimeout(() => {
          autosaveTimerRef.current = null;
          if (pendingAutosaveRef.current?.version === saveSnapshot.version) {
            pendingAutosaveRef.current = null;
          }
          save(saveSnapshot, { automatic: true });
        }, 250);
      }
      return;
    }
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = null;
    if (pendingAutosaveRef.current?.version === saveSnapshot.version) {
      pendingAutosaveRef.current = null;
    }
    savingRef.current = true;
    setSaving(true);
    setNotice('');
    try {
      const { data: { user: u } } = await supabase.auth.getUser();
      const upserts = [];
      const invalidStudentIds = [];
      for (const row of saveSnapshot.rows) {
        const classScore = parseExamScore(row.classScore, 50);
        const examScoreInput = parseExamScore(row.examScoreInput, 100);
        if (!classScore.valid || !examScoreInput.valid) {
          invalidStudentIds.push(row.student.student_id);
          continue;
        }
        const t = totalsOf(row, saveSnapshot.subject, saveSnapshot.scale);
        if (t.cls === null && t.esi === null) continue;
        upserts.push({
          exam_id: saveSnapshot.examId,
          student_id: row.student.student_id,
          subject: saveSnapshot.subject,
          class_score: t.cls,
          exam_score_input: t.esi,
          exam_score: t.esi !== null ? Math.round(t.esi / 2) : null,
          marks_obtained: t.total,
          grade: t.perf?.grade || null,
          school_id: saveSnapshot.teacher.school_id,
          created_by: u?.id,
        });
      }
      if (!upserts.length) {
        if (!automatic) {
          setNotice(invalidStudentIds.length
            ? 'Correct invalid scores: class work must be 0–50 and exams must be 0–100.'
            : 'Enter at least one score before saving.');
        }
        return;
      }
      const seenKeys = new Set();
      const unique = upserts.filter((u) => {
        const key = `${u.exam_id}|${u.student_id}|${u.subject.toLowerCase()}`;
        if (seenKeys.has(key)) return false;
        seenKeys.add(key);
        return true;
      });
      const { error } = await supabase.from('exam_results').upsert(unique, { onConflict: 'exam_id,student_id,subject' });
      if (error) throw new Error(error.message);
      setLastSavedAt(new Date());
      if (scoreVersionRef.current === saveSnapshot.version) {
        // Invalid cells were intentionally skipped above. Keep the sheet
        // marked as changed so correcting one resumes autosave.
        const hasInvalidScores = invalidStudentIds.length > 0;
        dirtyRef.current = hasInvalidScores;
        setDirty(hasInvalidScores);
        if (!automatic) {
          setNotice(invalidStudentIds.length
            ? `Scores need attention: saved ${unique.length} record(s), but highlighted class work must be 0–50 and exams 0–100.`
            : `Saved ${unique.length} score record(s) for ${saveSnapshot.subject}.`);
        }
      } else {
        dirtyRef.current = true;
        setDirty(true);
      }
    } catch (err) {
      setNotice('Could not save results: ' + err.message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    return () => {
      const snapshot = pendingAutosaveRef.current;
      if (!snapshot) return;
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
      pendingAutosaveRef.current = null;
      save(snapshot, { automatic: true });
    };
  }, [examId, className, subject]);

  useEffect(() => {
    if (!examId || !className || !subject || !teacher || loading) return undefined;
    let active = true;
    let requestInFlight = false;
    const refreshScores = async () => {
      if (dirtyRef.current || savingRef.current || requestInFlight) return;
      const currentRows = rowsRef.current;
      const studentIds = currentRows.map((row) => row.student.student_id).filter(Boolean);
      if (!studentIds.length) return;

      requestInFlight = true;
      const requestVersion = scoreVersionRef.current;
      try {
        const { data, error } = await supabase
          .from('exam_results')
          .select('student_id, class_score, exam_score_input, exam_score')
          .eq('exam_id', examId)
          .eq('subject', subject)
          .eq('school_id', teacher.school_id)
          .in('student_id', studentIds);
        if (error) throw new Error(error.message);
        if (
          !active ||
          requestVersion !== scoreVersionRef.current ||
          dirtyRef.current ||
          savingRef.current
        ) {
          return;
        }

        const resultMap = new Map((data || []).map((row) => [row.student_id, row]));
        const refreshedRows = rowsRef.current.map((row) => {
          const result = resultMap.get(row.student.student_id);
          return {
            ...row,
            classScore: result?.class_score != null ? String(result.class_score) : '',
            examScoreInput:
              result?.exam_score_input != null
                ? String(result.exam_score_input)
                : result?.exam_score != null
                  ? String(result.exam_score * 2)
                  : '',
          };
        });
        rowsRef.current = refreshedRows;
        setRows(refreshedRows);
      } catch (err) {
        if (active) console.error('Could not refresh teacher examination scores in the background.', err);
      } finally {
        requestInFlight = false;
      }
    };

    const intervalId = setInterval(refreshScores, SCORE_REFRESH_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [examId, className, subject, teacher, loading]);

  const printSheet = () => {
    if (!rows.length) return;
    const exam = exams.find((e) => e.id === examId);
    const body = rows
      .map((r) => {
        const t = totalsOf(r);
        return `<tr>
          <td>${esc(r.student.student_id)}</td>
          <td>${esc(buildStudentName(r.student.first_name, r.student.middle_name, r.student.last_name))}</td>
          <td class="right">${t.cls != null ? t.cls.toFixed(0) : '&mdash;'}</td>
          <td class="right">${t.esi != null ? t.esi.toFixed(0) : '&mdash;'}</td>
          <td class="right">${t.total != null ? t.total.toFixed(0) : '&mdash;'}</td>
          <td>${esc(t.perf?.grade || '—')}</td>
        </tr>`;
      })
      .join('');
    openPrintWindow(`Exam Scores — ${subject}`, `
      <h1>${esc(exam?.name || 'Exam')} — ${esc(subject)}</h1>
      <p>Class: ${esc(className)} · ${esc((exam?.academic_year || '') + ' ' + (exam?.term || ''))}</p>
      <table>
        <thead><tr><th>ID</th><th>Student</th><th class="right">Class (50)</th><th class="right">Exam (100)</th><th class="right">Total</th><th>Grade</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    `);
  };
return (
    <div>
      <PageHeader
        title="Examinations"
        subtitle="Enter exam marks for your classes and subjects."
        icon={Award}
        actions={
          <>
            <Button variant="secondary" onClick={printSheet} disabled={!rows.length}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print sheet
            </Button>
            <Button onClick={() => save()} loading={saving} disabled={!rows.length}>
              <Save className="h-4 w-4" aria-hidden="true" />
              Save results
            </Button>
          </>
        }
      />

      {!ready ? (
        <Spinner label="Loading your exam workspace..." />
      ) : !teacher ? (
        <EmptyState
          icon={Award}
          title="Not registered as a teacher"
          message="Your account is not linked to a teacher record. Ask the administrator to resolve it."
        />
      ) : !classes.length ? (
        <EmptyState
          icon={Award}
          title="No classes assigned"
          message="The administrator has not assigned you any class yet, so there is nothing to examine."
        />
      ) : !exams.length ? (
        <EmptyState
          icon={Award}
          title="No active exams"
          message="The administrator has not created an active exam for this school year yet."
        />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <Select label="Exam *" value={examId} onChange={(e) => setExamId(e.target.value)}>
              <option value="">Select exam...</option>
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name} ({ex.academic_year} · {ex.term} Term)
                </option>
              ))}
            </Select>
            <Select label="Class *" value={className} onChange={(e) => setClassName(e.target.value)}>
              <option value="">Select class...</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Select label="Subject *" value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="">Select subject...</option>
              {subjectOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>

          {examId && className && subjectOptions.length === 0 ? (
            <Alert tone="warning" className="mb-4">
              No exam subjects match the subjects you teach in {className} for this exam. Contact the administrator to
              add the subject to the exam, or to assign the subject to you for this class.
            </Alert>
          ) : null}

          {notice ? (
            <Alert tone={notice.startsWith('Could') || notice.startsWith('Scores') || notice.startsWith('Enter') ? 'error' : 'success'} className="mb-4">
              {notice}
            </Alert>
          ) : null}
{loading ? (
            <Spinner label="Loading students..." />
          ) : rows.length ? (
            <Card className="overflow-hidden p-0">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60 px-4 py-2 text-sm">
                <Badge tone="blue">{className}</Badge>
                <Badge tone="teal">{subject}</Badge>
                <span className="text-xs text-slate-500">
                  {enteredCount} of {rows.length} student(s) have scores · total = class score (max 50) + exam score ÷ 2 (max 50)
                </span>
                <span className="text-xs text-slate-500">
                  {saving ? 'Saving scores...' : dirty ? 'Changes will save automatically' : lastSavedAt ? 'Saved · background refresh every 5 seconds' : 'Auto-save enabled · refresh every 5 seconds'}
                </span>
              </div>
              <div className="divide-y divide-slate-100 md:hidden">
                {rows.map((r, i) => {
                  const t = totalsOf(r);
                  return (
                    <section key={r.student.student_id} className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <StudentPhoto student={r.student} />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-800">{buildStudentName(r.student.first_name, r.student.middle_name, r.student.last_name)}</p>
                            <p className="font-mono text-[11px] text-slate-400">#{i + 1} · {r.student.student_id}</p>
                          </div>
                        </div>
                        {t.total != null ? <Badge tone={gradeTone(t.perf?.cls)}>{t.perf?.grade || '—'}</Badge> : <span className="text-sm text-slate-300">—</span>}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="min-w-0 text-xs font-medium text-slate-500">
                          Class score (0–50)
                          <ScoreInput value={r.classScore} onChange={(v) => setRow(i, 'classScore', v)} max="50" invalid={t.invalid} className="mt-1 w-full" />
                        </label>
                        <label className="min-w-0 text-xs font-medium text-slate-500">
                          Exam score (0–100)
                          <ScoreInput value={r.examScoreInput} onChange={(v) => setRow(i, 'examScoreInput', v)} max="100" invalid={t.invalid} className="mt-1 w-full" />
                        </label>
                      </div>
                      <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                        <span className="text-slate-500">Total</span>
                        <span className="font-semibold text-slate-700">{t.total != null ? t.total.toFixed(0) : '—'}</span>
                      </div>
                    </section>
                  );
                })}
              </div>
              <table className="hidden w-full md:table">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
                    <th className="px-3 py-2">No.</th>
                    <th className="px-3 py-2">Student</th>
                    <th className="px-3 py-2 text-right">Class score (0–50)</th>
                    <th className="px-3 py-2 text-right">Exam score (0–100)</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    <th className="px-3 py-2">Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const t = totalsOf(r);
                    return (
                      <tr key={r.student.student_id} className="border-b border-slate-100 text-sm">
                        <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-3">
                            <StudentPhoto student={r.student} />
                            <div className="min-w-0">
                              <p className="font-medium text-slate-800">{buildStudentName(r.student.first_name, r.student.middle_name, r.student.last_name)}</p>
                              <p className="font-mono text-[11px] text-slate-400">{r.student.student_id}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <ScoreInput value={r.classScore} onChange={(v) => setRow(i, 'classScore', v)} max="50" invalid={t.invalid} />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <ScoreInput value={r.examScoreInput} onChange={(v) => setRow(i, 'examScoreInput', v)} max="100" invalid={t.invalid} />
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-700">
                          {t.total != null ? t.total.toFixed(0) : '—'}
                        </td>
                        <td className="px-3 py-2">
                          {t.total != null ? <Badge tone={gradeTone(t.perf?.cls)}>{t.perf?.grade || '—'}</Badge> : <span className="text-slate-300">—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          ) : examId && className && subject ? (
            <EmptyState icon={Award} title="No students" message="There are no students admitted in this class yet." />
          ) : null}
        </>
      )}
    </div>
  );
}

function ScoreInput({ value, onChange, max, invalid = false, className = '' }) {
  return (
    <input
      type="number"
      min="0"
      max={max}
      step="1"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-invalid={invalid || undefined}
      className={`w-24 rounded-lg border bg-white px-2 py-1 text-right text-sm ${invalid ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-100' : 'border-slate-200'} ${className}`}
      placeholder="—"
    />
  );
}
