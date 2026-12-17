import { Fragment, useEffect, useRef, useState } from 'react';
import {
  Award, Plus, Pencil, Trash2, ClipboardEdit, ArrowLeft, Save, Download, Upload,
  Trophy, FileText, GraduationCap, Printer, CheckCircle2, Users, RefreshCw, Eye, EyeOff,
} from 'lucide-react';
import { useSchoolId, useSchoolSettings } from '../../hooks/useSchool';
import { useToast } from '../../context/ToastContext';
import { PageHeader, Card, Button, Input, Select, Spinner, EmptyState, Badge, StatCard, SearchInput } from '../../components/ui';
import { Modal, ConfirmDialog, Alert, Tabs } from '../../components/ui-extras';
import { supabase } from '../../lib/supabase';
import { buildStudentName, formatDate, termLabel } from '../../lib/format';
import { TERMS, TERM_LABELS, currentAcademicYear, academicYearList } from '../../lib/constants';
import { buildCSV, parseCSV } from '../../lib/csv';
import { buildReportCardHTML, buildReportCardsHTML, buildTranscriptHTML, computeExamRankings, competitionRankMap, esc, ordinal } from '../../lib/examReports';
import { REPORT_ATTITUDE_OPTIONS, REPORT_CONDUCT_OPTIONS, REPORT_INTEREST_OPTIONS } from '../../lib/examReportDetails';
import { GRADE_CLASSES, resolveScale, gradeForScale } from '../../lib/gradingScale';
import { openPrintFullDocument } from '../../lib/print';
import { isMobileShell } from '../../lib/mobileHost';
import { photoUrl } from '../../lib/storage';
import { useDashboardRealtimeRefresh } from '../../hooks/useDashboardRealtimeRefresh';
import { parseExamScore } from '../../lib/examScores';

const EMPTY_META = { subjectCount: 0, classCoverage: 0, classNames: [], results: 0, recordedSlots: 0, expectedSlots: 0, students: 0 };
const DEFAULT_REPORT_FIELD_OPTIONS = { dateOfBirth: true, position: true, overallGrade: true };
// Score entry owns the values currently on screen. Background reads are kept
// out of this workflow so a delayed database response can never overwrite an
// in-progress mark or create a competing request.
const ENABLE_BACKGROUND_SCORE_REFRESH = false;
const SCORE_REFRESH_INTERVAL_MS = 5_000;
const QUERY_PAGE_SIZE = 1000;
const STUDENT_ID_CHUNK_SIZE = 200;
const QUERY_CONCURRENCY = 4;
const isStatementTimeout = (error) => error?.message?.toLowerCase().includes('statement timeout');

// A temporary Postgres timeout should not close the score-entry workspace.
// Retry once because this is commonly caused by a concurrent realtime refresh.
async function retryTimedOutRequest(request) {
  let result = await request();
  if (isStatementTimeout(result.error)) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    result = await request();
  }
  return result;
}

async function fetchAllPages(queryPage) {
  const rows = [];
  for (let offset = 0; ; offset += QUERY_PAGE_SIZE) {
    const { data, error } = await queryPage(offset, offset + QUERY_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = data || [];
    rows.push(...page);
    if (page.length < QUERY_PAGE_SIZE) return rows;
  }
}

async function fetchRowsForStudentIds(studentIds, queryPage) {
  const chunks = [];
  for (let index = 0; index < studentIds.length; index += STUDENT_ID_CHUNK_SIZE) {
    chunks.push(studentIds.slice(index, index + STUDENT_ID_CHUNK_SIZE));
  }

  const rows = [];
  for (let index = 0; index < chunks.length; index += QUERY_CONCURRENCY) {
    const batch = await Promise.all(
      chunks
        .slice(index, index + QUERY_CONCURRENCY)
        .map((studentIdChunk) => fetchAllPages((from, to) => queryPage(studentIdChunk, from, to)))
    );
    batch.forEach((batchRows) => batchRows.forEach((row) => rows.push(row)));
  }
  return rows;
}

function examStatus(exam, meta) {
  const today = new Date().toISOString().slice(0, 10);
  if (exam.is_active === false) return { label: 'Archived', tone: 'slate' };
  if (!meta.subjectCount) return { label: 'Draft', tone: 'slate' };
  if (exam.start_date && exam.start_date > today) return { label: 'Scheduled', tone: 'blue' };
  if (exam.end_date && exam.end_date < today) return { label: 'Results closed', tone: 'amber' };
  return { label: 'In progress', tone: 'teal' };
}

function completionPct(meta) {
  const expectedSlots = Number(meta.expectedSlots) || 0;
  if (expectedSlots <= 0) return 0;
  const recordedSlots = Math.max(0, Number(meta.recordedSlots) || 0);
  return Math.round(Math.min(recordedSlots / expectedSlots, 1) * 100);
}

export default function AdminExams() {
  const schoolId = useSchoolId();
  const { settings } = useSchoolSettings();
  const toast = useToast();
  const [exams, setExams] = useState([]);
  const [examMeta, setExamMeta] = useState({});
  const [loading, setLoading] = useState(true);
  const [examOpen, setExamOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [examForm, setExamForm] = useState({ name: '', academic_year: currentAcademicYear(), term: 'First', start_date: '', end_date: '', closing_date: '', reopening_date: '' });
  const [examBusy, setExamBusy] = useState(false);
  const [visibilityBusy, setVisibilityBusy] = useState(null);
  const [examError, setExamError] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [workspace, setWorkspace] = useState(null);
  const [examSubjects, setExamSubjects] = useState([]);
  const [classes, setClasses] = useState([]);
  const [workspaceClass, setWorkspaceClass] = useState('');
  const [marksData, setMarksData] = useState([]);
  const [reportDetailsStudent, setReportDetailsStudent] = useState(null);
  const [reportDetailsForm, setReportDetailsForm] = useState({ conduct: '', attitude: '', interest: '', attendance_days_present: '' });
  const [savingReportDetails, setSavingReportDetails] = useState(false);
  const [reportDetailsBatchOpen, setReportDetailsBatchOpen] = useState(false);
  const [reportDetailsBatch, setReportDetailsBatch] = useState({});
  const [reportDetailsBatchQuery, setReportDetailsBatchQuery] = useState('');
  const [attendanceDaysInput, setAttendanceDaysInput] = useState('');
  const [savingAttendanceDays, setSavingAttendanceDays] = useState(false);
  const [grades, setGrades] = useState([]);
  const [savingMarks, setSavingMarks] = useState(false);
  const [resultsLoaded, setResultsLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const [marksQuery, setMarksQuery] = useState('');
  const [displaySubject, setDisplaySubject] = useState('');
  const [syncing, setSyncing] = useState(false);
  const sheetRef = useRef(null);
  const bodyRef = useRef(null);
  const headerRef = useRef(null);
  const marksLoadIdRef = useRef(0);
  const autosaveTimerRef = useRef(null);
  const savingMarksRef = useRef(false);
  const queuedSaveRef = useRef(null);
  const refreshingScoresRef = useRef(false);
  const automaticSaveRetryRef = useRef(0);
  const scoreEditVersionRef = useRef(0);
  const scoreChangesRef = useRef(new Map());
  const marksDataRef = useRef(marksData);
  const dirtyRef = useRef(dirty);
  marksDataRef.current = marksData;
  dirtyRef.current = dirty;
  // Width of the sheet's vertical scrollbar (0 when no scrollbar is rendered).
  // The frozen header mirrors this gutter so headings align with the body columns.
  const [sheetGutter, setSheetGutter] = useState(0);

  // Re-measure the scrollbar gutter whenever the sheet's content or size changes.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => setSheetGutter(el.offsetWidth - el.clientWidth);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [marksData.length, marksQuery, workspace?.id, displaySubject]);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef(null);
  const [rankExam, setRankExam] = useState(null);
  const [rankData, setRankData] = useState(null);
  const [rankBusy, setRankBusy] = useState(false);
  const [rankClass, setRankClass] = useState('');
  const [reportExam, setReportExam] = useState(null);
  const [reportStudents, setReportStudents] = useState([]);
  const [reportStudentsLoading, setReportStudentsLoading] = useState(false);
  const [reportStudentId, setReportStudentId] = useState('');
  const [reportHtml, setReportHtml] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportBatchBusy, setReportBatchBusy] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcriptStudents, setTranscriptStudents] = useState([]);
  const [transcriptStudentId, setTranscriptStudentId] = useState('');
  const [transcriptHtml, setTranscriptHtml] = useState('');
  const [transcriptBusy, setTranscriptBusy] = useState(false);
  const [transcriptBatchBusy, setTranscriptBatchBusy] = useState(false);
  const [reportClassFilter, setReportClassFilter] = useState('');
  const [reportFieldOptionsByClass, setReportFieldOptionsByClass] = useState({ all: DEFAULT_REPORT_FIELD_OPTIONS });
  const [transcriptClassFilter, setTranscriptClassFilter] = useState('');

  // Subjects that apply to the selected class: class-specific rows plus
  // legacy rows with no class ("applies to all classes"). De-duplicated by
  // subject name so duplicate rows (legacy "all classes" subjects, repeated
  // class subjects) can never create duplicate score columns or duplicate
  // upsert keys when results are saved.
  const visibleSubjectsForWorkspace = (subjects = examSubjects) => {
    const source =
      !workspace || !workspaceClass
        ? subjects
        : subjects.filter((s) => !s.class_name || s.class_name === workspaceClass);
    const seen = new Set();
    const unique = [];
    source.forEach((s) => {
      const key = s.subject.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(s);
      }
    });
    return unique;
  };

  const applyOverview = (rows) => {
    const meta = {};
    (rows || []).forEach((row) => {
      const subjectCount = Number(row.subject_count) || 0;
      const students = Number(row.student_count) || 0;
      const results = Number(row.result_count) || 0;
      meta[row.exam_id] = {
        subjectCount,
        classCoverage: Number(row.class_coverage) || 0,
        classNames: Array.isArray(row.class_names) ? row.class_names.filter(Boolean) : [],
        results,
        recordedSlots: Number(row.recorded_slot_count) || 0,
        expectedSlots: Number(row.expected_slot_count) || 0,
        students,
      };
    });
    setExamMeta(meta);
  };

  // Used only when get_exam_overview is not installed yet. Subject rows are
  // read per exam so one slow statement cannot discard the whole list, and a
  // slow student-count read cannot hide subjects that already loaded.
  const loadLegacySummary = async (examRows) => {
    const { data: classRows, error: classesError } = await supabase
      .from('classes')
      .select('id, name')
      .eq('school_id', schoolId)
      .order('name');
    if (classesError) throw new Error(classesError.message);
    setClasses(classRows || []);

    const examSubjectRows = [];
    let subjectTimeouts = 0;
    for (let index = 0; index < examRows.length; index += 4) {
      const slice = examRows.slice(index, index + 4);
      const results = await Promise.all(slice.map((exam) => (
        fetchAllPages((from, to) => retryTimedOutRequest(() => supabase
          .from('exam_subjects')
          .select('exam_id, class_name, subject')
          .eq('exam_id', exam.id)
          .order('subject')
          .order('class_name')
          .order('id')
          .range(from, to)))
          .then((rows) => ({ data: rows, error: null }))
          .catch((error) => ({ data: null, error }))
      )));
      results.forEach((result) => {
        if (!result.error) {
          examSubjectRows.push(...(result.data || []));
        } else if (isStatementTimeout(result.error)) {
          subjectTimeouts += 1;
        } else {
          throw new Error(result.error.message);
        }
      });
    }
    if (subjectTimeouts && examRows.length) {
      throw new Error('canceling statement due to statement timeout');
    }

    const publish = (studentsByClass, resultCounts) => {
      const byExam = {};
      examRows.forEach((exam) => {
        byExam[exam.id] = { subjects: new Set(), classes: new Set(), coversAll: false, results: resultCounts[exam.id] || 0 };
      });
      examSubjectRows.forEach((row) => {
        const entry = byExam[row.exam_id];
        if (!entry) return;
        entry.subjects.add(row.subject);
        if (row.class_name) entry.classes.add(row.class_name);
        else entry.coversAll = true;
      });
      const meta = {};
      examRows.forEach((exam) => {
        const entry = byExam[exam.id];
        const subjectCount = entry.subjects.size;
        const covered = entry.coversAll && studentsByClass
          ? new Set(Object.keys(studentsByClass))
          : entry.classes;
        let students = 0;
        if (studentsByClass) covered.forEach((className) => { students += studentsByClass[className] || 0; });
        const expectedSlots = studentsByClass
          ? Object.entries(studentsByClass).reduce((sum, [className, studentCount]) => {
              const classSubjectCount = new Set(
                examSubjectRows
                  .filter((row) => row.exam_id === exam.id && (!row.class_name || row.class_name === className))
                  .map((row) => String(row.subject).trim().toLowerCase())
              ).size;
              return sum + classSubjectCount * studentCount;
            }, 0)
          : 0;
        meta[exam.id] = {
          subjectCount,
          classCoverage: covered.size,
          classNames: [...covered],
          results: entry.results,
          recordedSlots: Math.min(entry.results, expectedSlots),
          expectedSlots,
          students,
        };
      });
      setExamMeta(meta);
    };

    publish(null, {});

    const [resultCountResult, applicationsResult] = await Promise.all([
      examRows.length
        ? supabase.rpc('get_exam_result_counts', {
            p_school_id: schoolId,
            p_exam_ids: examRows.map((exam) => exam.id),
          })
        : Promise.resolve({ data: [], error: null }),
      examRows.length
        ? fetchAllPages((from, to) => supabase
            .from('applications')
            .select('student_id, class_applying')
            .eq('school_id', schoolId)
            .eq('status', 'admitted')
            .order('student_id')
            .range(from, to))
            .then((data) => ({ data, error: null }))
            .catch((error) => ({ data: null, error }))
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (resultCountResult.error && !isStatementTimeout(resultCountResult.error)) {
      console.warn('Could not refresh examination result counts.', resultCountResult.error.message);
    }
    if (applicationsResult.error) {
      console.warn('Could not count admitted students for the exam summary.', applicationsResult.error.message);
    }
    const resultCounts = {};
    if (!resultCountResult.error) {
      (resultCountResult.data || []).forEach((row) => {
        resultCounts[row.exam_id] = Number(row.result_count) || 0;
      });
    }
    let studentsByClass = null;
    if (!applicationsResult.error) {
      const studentIdsByClass = {};
      (applicationsResult.data || []).forEach((row) => {
        if (!row.class_applying || !row.student_id) return;
        if (!studentIdsByClass[row.class_applying]) studentIdsByClass[row.class_applying] = new Set();
        studentIdsByClass[row.class_applying].add(row.student_id);
      });
      studentsByClass = Object.fromEntries(
        Object.entries(studentIdsByClass).map(([className, studentIds]) => [className, studentIds.size])
      );
    }
    publish(studentsByClass, resultCounts);
  };

  const load = async () => {
    if (!schoolId) return;
    setLoading(true);
    let examRows;
    try {
      const { data, error } = await supabase
        .from('exams')
        .select('*')
        .eq('school_id', schoolId)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      examRows = data || [];
      setExams(examRows);
    } catch (err) {
      toast.error('Could not load exams', err.message);
      setLoading(false);
      return;
    }
    setLoading(false);

    try {
      const [{ data: classRows, error: classesError }, overview] = await Promise.all([
        supabase.from('classes').select('id, name').eq('school_id', schoolId).order('name'),
        supabase.rpc('get_exam_overview', { p_school_id: schoolId }),
      ]);
      if (classesError) throw new Error(classesError.message);
      setClasses(classRows || []);
      const overviewMissing = overview.error?.code === 'PGRST202'
        || overview.error?.message?.toLowerCase().includes('get_exam_overview');
      if (overview.error && !overviewMissing) throw new Error(overview.error.message);
      const hasProgressCounts = (overview.data || []).every(
        (row) => row.expected_slot_count != null && row.recorded_slot_count != null
      );
      if (!overview.error && hasProgressCounts) {
        applyOverview(overview.data);
        return;
      }
      await loadLegacySummary(examRows);
    } catch (err) {
      toast.error('Could not load exam summary', err.message);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolId]);
  const refreshWorkspaceReportDetails = async () => {
    const activeExamId = workspace?.id;
    const activeClass = workspaceClass;
    const studentIds = marksDataRef.current
      .filter((row) => row.student.class_applying === activeClass)
      .map((row) => row.student.student_id)
      .filter(Boolean);
    if (!activeExamId || !activeClass || !studentIds.length) return;

    try {
      const details = await fetchRowsForStudentIds(studentIds, (studentIdChunk, from, to) => retryTimedOutRequest(() => supabase
        .from('exam_student_details')
        .select('student_id, conduct, attitude, interest, attendance_days_present')
        .eq('exam_id', activeExamId)
        .in('student_id', studentIdChunk)
        .order('student_id')
        .range(from, to)));
      if (workspace?.id !== activeExamId || workspaceClass !== activeClass) return;

      const detailMap = new Map(details.map((row) => [row.student_id, row]));
      const nextMarksData = marksDataRef.current.map((row) => {
        const detail = detailMap.get(row.student.student_id);
        return {
          ...row,
          reportDetails: {
            conduct: detail?.conduct || '',
            attitude: detail?.attitude || '',
            interest: detail?.interest || '',
            attendance_days_present: detail?.attendance_days_present == null
              ? ''
              : String(detail.attendance_days_present),
          },
        };
      });
      marksDataRef.current = nextMarksData;
      setMarksData(nextMarksData);
    } catch (err) {
      toast.error('Could not refresh class report details', err.message);
    }
  };
  // A saved score emits a realtime event. Do not reload the exam list while
  // its score sheet is open; that refresh was the source of repeated timeout
  // notifications during normal data entry.
  useDashboardRealtimeRefresh('adminExams', () => load(), Boolean(schoolId && !workspace));
  useDashboardRealtimeRefresh(
    'adminExamDetails',
    () => refreshWorkspaceReportDetails(),
    Boolean(schoolId && workspace && workspaceClass)
  );

  const set = (key) => (e) => setExamForm((f) => ({ ...f, [key]: e.target.value }));

  const openAdd = () => {
    setEditing(null);
    setExamForm({ name: '', academic_year: settings?.academic_year || currentAcademicYear(), term: 'First', start_date: '', end_date: '', closing_date: '', reopening_date: '' });
    setExamError('');
    setExamOpen(true);
  };

  const openEdit = (row) => {
    setEditing(row);
    setExamForm({
      name: row.name,
      academic_year: row.academic_year,
      term: row.term || 'First',
      start_date: row.start_date || '',
      end_date: row.end_date || '',
      closing_date: row.closing_date || '',
      reopening_date: row.reopening_date || '',
    });
    setExamError('');
    setExamOpen(true);
  };

  const saveExam = async () => {
    setExamError('');
    if (!examForm.name.trim()) {
      setExamError('Exam name is required.');
      return;
    }
    setExamBusy(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const payload = { ...examForm, name: examForm.name.trim(), school_id: schoolId, created_by: user?.id || null };
      if (editing) {
        const { error } = await supabase.from('exams').update(payload).eq('id', editing.id);
        if (error) throw new Error(error.message);
        toast.success('Exam updated', payload.name);
      } else {
        const { error } = await supabase.from('exams').insert([payload]);
        if (error) throw new Error(error.message);
        toast.success('Exam created', payload.name);
      }
      setExamOpen(false);
      load();
    } catch (err) {
      setExamError(err.message);
    } finally {
      setExamBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const { error } = await supabase.from('exams').delete().eq('id', deleting.id);
    if (error) toast.error('Could not delete exam', error.message);
    else toast.success('Exam deleted', deleting.name);
    setDeleting(null);
    load();
  };

  const toggleVisibility = async (exam) => {
    const publish = exam.is_active === false;
    setVisibilityBusy(exam.id);
    try {
      const { error } = await supabase.from('exams').update({ is_active: publish }).eq('id', exam.id);
      if (error) throw new Error(error.message);
      setExams((current) => current.map((item) => (item.id === exam.id ? { ...item, is_active: publish } : item)));
      toast.success(publish ? 'Exam published' : 'Exam hidden', publish ? `${exam.name} is now visible to students and parents.` : `${exam.name} is now hidden from students and parents.`);
    } catch (err) {
      toast.error('Could not update exam visibility', err.message);
    } finally {
      setVisibilityBusy(null);
    }
  };

  const openWorkspace = async (exam) => {
    setWorkspace(exam);
    setAttendanceDaysInput(exam.total_attendance_days == null ? '' : String(exam.total_attendance_days));
    setWorkspaceClass('');
    setExamSubjects([]);
    setMarksData([]);
    setResultsLoaded(false);
    setDirty(false);
    setLastSavedAt(null);
    setMarksQuery('');
    try {
      const { data: gradeRows, error: gradesError } = await retryTimedOutRequest(() => supabase
        .from('grading_systems')
        .select('*')
        .eq('school_id', schoolId));
      if (gradesError) {
        if (isStatementTimeout(gradesError)) console.warn('Initial grading scale load timed out.', gradesError);
        else throw new Error(gradesError.message);
      }
      setGrades(gradeRows || []);
    } catch (err) {
      toast.error('Could not open exam workspace', err.message);
    }
  };

  const syncClassSubjects = async (cls) => {
    if (!workspace || !cls) return examSubjects;
    // Load the assignments and current score-sheet columns together. Retry a
    // transient database timeout once; class selection should not fail merely
    // because a concurrent score save briefly holds database resources.
    let classSubs;
    let current;
    let syncError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const [classSubjectRows, classExamRows, sharedExamRows, blankClassExamRows] = await Promise.all([
          fetchAllPages((from, to) => supabase
            .from('class_subjects')
            .select('subject_name')
            .eq('school_id', schoolId)
            .eq('class_name', cls)
            .order('subject_name')
            .range(from, to)),
          fetchAllPages((from, to) => supabase
            .from('exam_subjects')
            .select('*')
            .eq('exam_id', workspace.id)
            .eq('class_name', cls)
            .order('subject')
            .order('id')
            .range(from, to)),
          fetchAllPages((from, to) => supabase
            .from('exam_subjects')
            .select('*')
            .eq('exam_id', workspace.id)
            .is('class_name', null)
            .order('subject')
            .order('id')
            .range(from, to)),
          fetchAllPages((from, to) => supabase
            .from('exam_subjects')
            .select('*')
            .eq('exam_id', workspace.id)
            .eq('class_name', '')
            .order('subject')
            .order('id')
            .range(from, to)),
        ]);
        classSubs = classSubjectRows;
        current = [...classExamRows, ...sharedExamRows, ...blankClassExamRows];
        break;
      } catch (error) {
        syncError = error;
        if (!isStatementTimeout(syncError) || attempt === 1) throw syncError;
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    }

    const assignedSubjects = new Set(
      classSubs
        .map((row) => String(row.subject_name || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const existing = new Set((current || []).map((r) => `${r.class_name ?? '*'}|${r.subject}`.toLowerCase()));
    const missing = classSubs
      .map((r) => r.subject_name)
      .filter((s) => s && !existing.has(`${cls}|${s}`.toLowerCase()))
      // If an "all classes" (class_name IS NULL) subject with the same name
      // already exists, it already applies to this class — don't create a
      // class-specific copy that would collide in the score sheet / upserts.
      .filter((s) => s && !existing.has(`*|${s}`.toLowerCase()));
    // Class-specific examination subjects mirror the assignments in the
    // Subjects module. Reconcile removals too: previously this only added
    // subjects, so an unassigned subject stayed on the score sheet forever.
    // Results are intentionally retained for historical reports; only the
    // active score-sheet column is removed.
    const staleRows = current.filter(
      (row) => row.class_name === cls && !assignedSubjects.has(String(row.subject || '').trim().toLowerCase())
    );
    let rows = current.filter((row) => !staleRows.some((stale) => stale.id === row.id));
    if (staleRows.length) {
      const { error } = await supabase
        .from('exam_subjects')
        .delete()
        .in('id', staleRows.map((row) => row.id));
      if (error) throw new Error(error.message);
    }
    if (missing.length) {
      const { data: inserted, error } = await supabase
        .from('exam_subjects')
        .insert(missing.map((subject) => ({ exam_id: workspace.id, class_name: cls, subject })))
        .select('*');
      if (error) throw new Error(error.message);
      rows = [...rows, ...(inserted || [])];
    }
    rows.sort((a, b) => a.subject.localeCompare(b.subject));
    setExamSubjects(rows);
    return rows;
  };

  const syncForClass = async () => {
    if (!workspaceClass) return;
    setSyncing(true);
    setResultsLoaded(false);
    try {
      const subjects = await syncClassSubjects(workspaceClass);
      await loadMarks(subjects);
    } catch (err) {
      toast.error(
        'Could not sync subjects',
        isStatementTimeout(err) ? 'The complete subject list could not be loaded. Please retry.' : err.message
      );
    } finally {
      setSyncing(false);
    }
  };

  const loadMarks = async (subjectRows = examSubjects) => {
    if (!workspace || !workspaceClass) return;
    const requestId = ++marksLoadIdRef.current;
    setResultsLoaded(false);
    try {
      const students = await fetchAllPages((from, to) => retryTimedOutRequest(() => supabase
        .from('applications')
        .select('id, student_id, first_name, middle_name, last_name, student_photo_url, class_applying')
        .eq('school_id', schoolId)
        .eq('class_applying', workspaceClass)
        .eq('status', 'admitted')
        .order('last_name')
        .order('student_id')
        .range(from, to)));

      // A student can appear more than once if the applications table holds
      // duplicate rows; keep one score-sheet row per student_id so the same
      // (exam, student, subject) key is never upserted twice.
      const seenStudents = new Set();
      const uniqueStudents = (students || []).filter((st) => {
        if (seenStudents.has(st.student_id)) return false;
        seenStudents.add(st.student_id);
        return true;
      });
      const classSubjects = visibleSubjectsForWorkspace(subjectRows);
      const studentIds = uniqueStudents.map((student) => student.student_id).filter(Boolean);
      const [resultsResult, detailsResult] = await Promise.all([
        studentIds.length && classSubjects.length
          ? fetchRowsForStudentIds(studentIds, (studentIdChunk, from, to) => retryTimedOutRequest(() => supabase
            .from('exam_results')
            .select('student_id, subject, class_score, exam_score_input, exam_score')
            .eq('exam_id', workspace.id)
            .in('student_id', studentIdChunk)
            .in('subject', classSubjects.map((sbj) => sbj.subject))
            .order('student_id')
            .order('subject')
            .range(from, to)))
          : Promise.resolve([]),
        studentIds.length
          ? fetchRowsForStudentIds(studentIds, (studentIdChunk, from, to) => retryTimedOutRequest(() => supabase
            .from('exam_student_details')
            .select('student_id, conduct, attitude, interest, attendance_days_present')
            .eq('exam_id', workspace.id)
            .in('student_id', studentIdChunk)
            .order('student_id')
            .range(from, to)))
          : Promise.resolve([]),
      ]);
      const results = resultsResult;
      const studentDetails = detailsResult;

      if (requestId !== marksLoadIdRef.current) return;
      const resultMap = new Map(results.map((r) => [`${r.student_id}|${r.subject}`, r]));
      const detailsMap = new Map(studentDetails.map((detail) => [detail.student_id, detail]));
      const data = uniqueStudents.map((student) => ({
        student,
        reportDetails: {
          conduct: detailsMap.get(student.student_id)?.conduct || '',
          attitude: detailsMap.get(student.student_id)?.attitude || '',
          interest: detailsMap.get(student.student_id)?.interest || '',
          attendance_days_present: detailsMap.get(student.student_id)?.attendance_days_present == null
            ? ''
            : String(detailsMap.get(student.student_id).attendance_days_present),
        },
        scores: Object.fromEntries(
          classSubjects.map((sbj) => {
            const existing = resultMap.get(`${student.student_id}|${sbj.subject}`);
            return [
              sbj.subject,
              {
                classScore: existing?.class_score != null ? String(existing.class_score) : '',
                examScoreInput: existing?.exam_score_input != null ? String(existing.exam_score_input) : existing?.exam_score != null ? String(existing.exam_score * 2) : '',
              },
            ];
          })
        ),
      }));
      marksDataRef.current = data;
      setMarksData(data);
    } catch (err) {
      if (requestId === marksLoadIdRef.current) {
        if (isStatementTimeout(err)) {
          console.warn('Score sheet load timed out; keeping the current sheet intact.', err);
          toast.error('Could not load scoresheet', 'The complete set of class scores did not finish loading. Please retry.');
        } else {
          toast.error('Could not load scoresheet', err.message);
        }
      }
    } finally {
      if (requestId === marksLoadIdRef.current) setResultsLoaded(true);
    }
  };

  useEffect(() => {
    if (workspace && workspaceClass) {
      setSyncing(true);
      setResultsLoaded(false);
      setMarksData([]);
      let cancelled = false;
      syncClassSubjects(workspaceClass)
        .then((subjects) => {
          if (cancelled) return;
          setSyncing(false);
          loadMarks(subjects);
        })
        .catch((err) => {
          if (cancelled) return;
          setSyncing(false);
          toast.error(
            'Could not sync subjects',
            isStatementTimeout(err) ? 'The complete subject list could not be loaded. Please select the class again to retry.' : err.message
          );
        });
      return () => {
        cancelled = true;
        marksLoadIdRef.current += 1;
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceClass, workspace]);

  const reportStudentList = reportClassFilter
    ? reportStudents.filter((s) => s.class_applying === reportClassFilter)
    : reportStudents;
  const transcriptStudentList = transcriptClassFilter
    ? transcriptStudents.filter((s) => s.class_applying === transcriptClassFilter)
    : transcriptStudents;
  const reportFieldKey = reportClassFilter || 'all';
  const reportFieldOptions = {
    ...DEFAULT_REPORT_FIELD_OPTIONS,
    ...(reportFieldOptionsByClass.all || {}),
    ...(reportClassFilter ? reportFieldOptionsByClass[reportFieldKey] || {} : {}),
  };
  const setReportFieldOption = (field, checked) => {
    setReportFieldOptionsByClass((current) => ({
      ...current,
      [reportFieldKey]: {
        ...DEFAULT_REPORT_FIELD_OPTIONS,
        ...(current.all || {}),
        ...(current[reportFieldKey] || {}),
        [field]: checked,
      },
    }));
    setReportHtml('');
  };

  // Effective grading scale for the class currently open in the marks sheet:
  // class override -> school-wide -> system defaults.
  const scale = resolveScale(grades, workspaceClass).rows;

  const gradeFor = (subject, marks) => gradeForScale(scale, marks, subject).grade;

  const scoreTotals = (sc, forSubject = '') => {
    const classScore = parseExamScore(sc.classScore, 50);
    const examScoreInput = parseExamScore(sc.examScoreInput, 100);
    // Do not turn a temporarily invalid value into a zero while it is being
    // edited. Besides showing a misleading total, that used to make the
    // autosave try (and fail) on every keystroke.
    if (!classScore.valid || !examScoreInput.valid) {
      return { cls: null, esi: null, tot: null, perf: null, invalid: true };
    }
    const cls = classScore.value;
    const esi = examScoreInput.value;
    const tot = cls !== null || esi !== null
      ? Math.round(Math.min((cls || 0) + (esi || 0) / 2, 100))
      : null;
    return { cls, esi, tot, perf: tot != null ? gradeForScale(scale, tot, forSubject) : null, invalid: false };
  };

  const getPendingScoreChanges = (rows, examId) => {
    const studentIds = new Set(rows.map((row) => row.student.student_id));
    return [...scoreChangesRef.current.values()].filter(
      (change) => change.examId === examId && studentIds.has(change.studentId)
    );
  };

  const scheduleScoreSave = (rows, changedCells) => {
    const version = ++scoreEditVersionRef.current;
    changedCells.forEach(({ studentId, subject }) => {
      const change = {
        examId: workspace.id,
        studentId,
        subject,
        version,
      };
      scoreChangesRef.current.set(
        `${change.examId}|${studentId}|${subject.toLowerCase()}`,
        change
      );
    });
    marksDataRef.current = rows;
    dirtyRef.current = true;
    setMarksData(rows);
    setDirty(true);
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    const snapshot = {
      rows,
      workspace,
      classSubjects: visibleSubjectsForWorkspace(),
      schoolId,
      gradeFor,
      version,
      changedCells: getPendingScoreChanges(rows, workspace.id),
    };
    if (savingMarksRef.current) {
      const previousQueuedSave = queuedSaveRef.current;
      queuedSaveRef.current = {
        snapshot,
        automatic: previousQueuedSave?.automatic ?? true,
      };
    }
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      saveAllResults(snapshot, { automatic: true });
    }, 900);
  };

  const setScore = (studentIndex, subject, field, value) => {
    const row = marksDataRef.current[studentIndex];
    if (!row) return;
    const score = { ...row.scores[subject], [field]: value };
    const next = [...marksDataRef.current];
    next[studentIndex] = { ...row, scores: { ...row.scores, [subject]: score } };
    scheduleScoreSave(next, [{ studentId: row.student.student_id, subject }]);
  };

  const handleScoreKeyDown = (e) => {
    if (e.key !== 'Enter' && e.keyCode !== 13) return;
    const el = e.target;
    if (el?.dataset?.score === undefined) return;
    e.preventDefault();
    const inputs = Array.from(sheetRef.current?.querySelectorAll('input[data-score]') || []);
    const idx = inputs.indexOf(el);
    if (idx >= 0 && idx + 1 < inputs.length) inputs[idx + 1].focus();
  };

  const saveAllResults = async (snapshot = null, { automatic = false } = {}) => {
    const exam = snapshot?.workspace || workspace;
    if (!exam) return;
    const rowsToSave = snapshot?.rows || marksDataRef.current;
    const classSubjects = snapshot?.classSubjects || visibleSubjectsForWorkspace();
    const scoreSchoolId = snapshot?.schoolId || schoolId;
    const getGrade = snapshot?.gradeFor || gradeFor;
    const saveSnapshot = {
      rows: rowsToSave,
      workspace: exam,
      classSubjects,
      schoolId: scoreSchoolId,
      gradeFor: getGrade,
      version: snapshot?.version ?? scoreEditVersionRef.current,
      changedCells: snapshot?.changedCells || getPendingScoreChanges(rowsToSave, exam.id),
    };
    if (savingMarksRef.current) {
      if (saveSnapshot.changedCells.length) {
        const previousQueuedSave = queuedSaveRef.current;
        queuedSaveRef.current = {
          snapshot: saveSnapshot,
          automatic: automatic && (previousQueuedSave?.automatic ?? true),
        };
      }
      return;
    }
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const changedCells = saveSnapshot.changedCells.filter((change) => {
      const key = `${change.examId}|${change.studentId}|${change.subject.toLowerCase()}`;
      return scoreChangesRef.current.get(key)?.version === change.version;
    });
    if (!changedCells.length) {
      if (!automatic) toast.success('Results saved', 'There are no pending score changes.');
      return;
    }
    savingMarksRef.current = true;
    setSavingMarks(true);
    try {
      const rowsByStudent = new Map(rowsToSave.map((row) => [row.student.student_id, row]));
      const subjectsByName = new Map(
        classSubjects.map((subject) => [subject.subject.toLowerCase(), subject])
      );
      const upserts = [];
      const blankStudentIdsBySubject = new Map();
      const invalidChanges = [];
      for (const change of changedCells) {
        const row = rowsByStudent.get(change.studentId);
        const subject = subjectsByName.get(change.subject.toLowerCase());
        if (!row || !subject) continue;
        const sc = row.scores[subject.subject];
        if (!sc || (sc.classScore === '' && sc.examScoreInput === '')) {
          const studentIds = blankStudentIdsBySubject.get(subject.subject) || [];
          studentIds.push(change.studentId);
          blankStudentIdsBySubject.set(subject.subject, studentIds);
          continue;
        }
        const classScore = parseExamScore(sc.classScore, 50);
        const examScoreInput = parseExamScore(sc.examScoreInput, 100);
        if (!classScore.valid || !examScoreInput.valid) {
          invalidChanges.push(change);
          continue;
        }
        const cls = classScore.value;
        const esi = examScoreInput.value;
        const es = esi !== null ? Math.round(esi / 2) : null;
        const total = Math.round(Math.min((cls || 0) + (es || 0), 100));
        upserts.push({
          exam_id: exam.id,
          student_id: change.studentId,
          subject: subject.subject,
          class_score: cls,
          exam_score_input: esi,
          exam_score: es,
          marks_obtained: total,
          grade: getGrade(subject.subject, total),
          school_id: scoreSchoolId,
        });
      }

      const batchSize = 100;
      for (let index = 0; index < upserts.length; index += batchSize) {
        const { error } = await retryTimedOutRequest(() => supabase
          .from('exam_results')
          .upsert(upserts.slice(index, index + batchSize), { onConflict: 'exam_id,student_id,subject' }));
        if (error) throw new Error(error.message);
      }
      for (const [subject, studentIds] of blankStudentIdsBySubject) {
        for (let index = 0; index < studentIds.length; index += batchSize) {
          const { error } = await retryTimedOutRequest(() => supabase
            .from('exam_results')
            .delete()
            .eq('exam_id', exam.id)
            .eq('school_id', scoreSchoolId)
            .eq('subject', subject)
            .in('student_id', studentIds.slice(index, index + batchSize)));
          if (error) throw new Error(error.message);
        }
      }
      changedCells.forEach((change) => {
        const key = `${change.examId}|${change.studentId}|${change.subject.toLowerCase()}`;
        if (scoreChangesRef.current.get(key)?.version === change.version) {
          scoreChangesRef.current.delete(key);
        }
      });
      // Keep invalid cells pending.  They are deliberately not sent to the
      // database while a person is still typing, and will save once corrected.
      invalidChanges.forEach((change) => {
        const key = `${change.examId}|${change.studentId}|${change.subject.toLowerCase()}`;
        if (!scoreChangesRef.current.has(key)) scoreChangesRef.current.set(key, change);
      });
      const hasNewerEdits = getPendingScoreChanges(
        marksDataRef.current,
        workspace?.id || exam.id
      ).length > 0;
      dirtyRef.current = hasNewerEdits;
      setDirty(hasNewerEdits);
      setLastSavedAt(new Date());
      automaticSaveRetryRef.current = 0;
      if (!automatic && invalidChanges.length) {
        toast.error('Some scores need attention', 'Class scores must be 0–50 and exam scores must be 0–100. Correct the highlighted cells, then save again.');
      } else if (!automatic) {
        toast.success('Results saved', `${changedCells.length} score change(s) saved.`);
      }
    } catch (err) {
      dirtyRef.current = true;
      setDirty(true);
      console.error('Could not save examination scores.', err);
      const message = err.message?.toLowerCase().includes('statement timeout')
        ? 'The database took too long to save these scores. Your changes remain pending; try saving again shortly.'
        : err.message;
      if (automatic) {
        // Keep edits queued and retry once silently. A transient database
        // timeout must not interrupt a teacher/admin while entering marks.
        if (automaticSaveRetryRef.current < 1) {
          automaticSaveRetryRef.current += 1;
          setTimeout(() => saveAllResults(null, { automatic: true }), 1_500);
        }
      } else {
        toast.error('Could not save results', message);
      }
    } finally {
      savingMarksRef.current = false;
      setSavingMarks(false);
      const queuedSave = queuedSaveRef.current;
      queuedSaveRef.current = null;
      if (queuedSave) {
        saveAllResults(queuedSave.snapshot, { automatic: queuedSave.automatic });
      }
    }
  };

  useEffect(() => {
    if (!ENABLE_BACKGROUND_SCORE_REFRESH || !workspace || !workspaceClass || !resultsLoaded) return undefined;
    let active = true;
    const refreshScores = async () => {
      if (
        dirtyRef.current ||
        savingMarksRef.current ||
        refreshingScoresRef.current
      ) {
        return;
      }

      const currentRows = marksDataRef.current;
      const classSubjects = visibleSubjectsForWorkspace();
      const studentIds = currentRows.map((row) => row.student.student_id).filter(Boolean);
      if (!studentIds.length || !classSubjects.length) return;

      const requestVersion = scoreEditVersionRef.current;
      refreshingScoresRef.current = true;
      try {
        const { data, error } = await supabase
          .from('exam_results')
          .select('student_id, subject, class_score, exam_score_input, exam_score')
          .eq('exam_id', workspace.id)
          .eq('school_id', schoolId)
          .in('student_id', studentIds)
          .in('subject', classSubjects.map((subject) => subject.subject));
        if (error) throw new Error(error.message);
        if (
          !active ||
          requestVersion !== scoreEditVersionRef.current ||
          dirtyRef.current ||
          savingMarksRef.current
        ) {
          return;
        }

        const resultMap = new Map((data || []).map((row) => [`${row.student_id}|${row.subject}`, row]));
        const refreshed = marksDataRef.current.map((row) => ({
          ...row,
          scores: {
            ...row.scores,
            ...Object.fromEntries(
              classSubjects.map((subject) => {
                const result = resultMap.get(`${row.student.student_id}|${subject.subject}`);
                return [
                  subject.subject,
                  {
                    classScore: result?.class_score != null ? String(result.class_score) : '',
                    examScoreInput:
                      result?.exam_score_input != null
                        ? String(result.exam_score_input)
                        : result?.exam_score != null
                          ? String(result.exam_score * 2)
                          : '',
                  },
                ];
              })
            ),
          },
        }));
        marksDataRef.current = refreshed;
        setMarksData(refreshed);
      } catch (err) {
        if (active) console.error('Could not refresh examination scores in the background.', err);
      } finally {
        refreshingScoresRef.current = false;
      }
    };

    const intervalId = setInterval(refreshScores, SCORE_REFRESH_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [workspace, workspaceClass, resultsLoaded, examSubjects]);

  const exportCsv = () => {
    if (!marksData.length) return;
    const exportSubjects = visibleSubjectsForWorkspace();
    const header = ['Student ID', 'Name'];
    exportSubjects.forEach((s) => {
      header.push(`${s.subject} - Class`, `${s.subject} - Exam`, `${s.subject} - Total`);
    });
    const rows = [[...header]];
    marksData.forEach((row) => {
      const cells = [row.student.student_id, buildStudentName(row.student.first_name, row.student.middle_name, row.student.last_name)];
      exportSubjects.forEach((s) => {
        const sc = row.scores[s.subject] || {};
        const cls = sc.classScore !== '' ? String(sc.classScore) : '';
        const esi = sc.examScoreInput !== '' ? String(sc.examScoreInput) : '';
        const tot = cls !== '' || esi !== '' ? Math.round(Math.min((parseFloat(cls) || 0) + (parseFloat(esi) || 0) / 2, 100)).toString() : '';
        cells.push(cls, esi, tot);
      });
      rows.push(cells);
    });
    downloadBlob(`exam_scores_${(workspace?.name || 'exam').replace(/\s+/g, '_')}_${workspaceClass || 'all'}.csv`, buildCSV(rows));
    toast.success('Scores exported', `${marksData.length} student(s) exported.`);
  };

  const importCsvFile = async (file) => {
    if (!workspace) return;
    try {
      const text = await file.text();
      const parsed = parseCSV(text).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
      if (parsed.length < 2) throw new Error('The file must have a header row and at least one data row.');
      const header = parsed[0].map((h) => String(h ?? '').trim());
      const idIdx = header.findIndex((h) => /student\s*id/i.test(h));
      if (idIdx === -1) throw new Error('The CSV must have a "Student ID" column.');
      const subjectCols = new Map();
      header.forEach((h, idx) => {
        const dash = h.indexOf(' - ');
        if (dash > 0) {
          const base = h.slice(0, dash).trim();
          const suffix = h.slice(dash + 3).toLowerCase();
          const entry = subjectCols.get(base.toLowerCase()) || { subject: base, classIdx: -1, examIdx: -1 };
          if (suffix.includes('class')) entry.classIdx = idx;
          else if (suffix.includes('exam')) entry.examIdx = idx;
          subjectCols.set(base.toLowerCase(), entry);
        }
      });
      let updated = 0;
      const changedCells = [];
      const next = marksDataRef.current.map((row) => {
        const match = parsed.find((cells) => String(cells[idIdx] ?? '').trim() === row.student.student_id);
        if (!match) return row;
        const scores = { ...row.scores };
        subjectCols.forEach((entry) => {
          const dbSub = visibleSubjectsForWorkspace().map((s) => s.subject).find((s) => s.toLowerCase() === entry.subject.toLowerCase());
          if (!dbSub) return;
          const clsVal = entry.classIdx >= 0 ? String(match[entry.classIdx] ?? '').trim() : '';
          const esiVal = entry.examIdx >= 0 ? String(match[entry.examIdx] ?? '').trim() : '';
          const cur = { ...(scores[dbSub] || { classScore: '', examScoreInput: '' }) };
          const cleanClassScore = clsVal.replace(/['"]/g, '');
          const cleanExamScore = esiVal.replace(/['"]/g, '');
          if (cleanClassScore !== '') {
            if (!parseExamScore(cleanClassScore, 50).valid) {
              throw new Error(`Invalid class score for ${row.student.student_id} in ${dbSub}; enter a value from 0 to 50.`);
            }
            cur.classScore = cleanClassScore;
          }
          if (cleanExamScore !== '') {
            if (!parseExamScore(cleanExamScore, 100).valid) {
              throw new Error(`Invalid exam score for ${row.student.student_id} in ${dbSub}; enter a value from 0 to 100.`);
            }
            cur.examScoreInput = cleanExamScore;
          }
          scores[dbSub] = cur;
          if (clsVal !== '' || esiVal !== '') {
            changedCells.push({ studentId: row.student.student_id, subject: dbSub });
          }
        });
        updated += 1;
        return { ...row, scores };
      });
      if (updated && changedCells.length) scheduleScoreSave(next, changedCells);
      toast.success('CSV imported', `Updated scores for ${updated} student(s). Changes will save automatically.`);
    } catch (err) {
      toast.error('Could not import CSV', err.message);
    }
  };

  const downloadBlob = (filename, text) => {
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const printHtmlDoc = (title, fullHtml) => {
    // Inside the Android app popups do not exist: hand the FULL document to
    // the shared print sheet so it is rendered to a real A4 PDF.
    if (isMobileShell()) {
      openPrintFullDocument(title, fullHtml);
      return;
    }
    const win = window.open('', '_blank', 'width=1100,height=800');
    if (!win) {
      toast.error('Pop-up blocked', 'Allow pop-ups to print report cards.');
      return;
    }
    win.document.write(fullHtml);
    win.document.close();
    const imageLoads = Array.from(win.document.images).map((image) => {
      if (image.complete) return Promise.resolve();
      return new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      });
    });
    let imageTimeout;
    Promise.race([
      Promise.all(imageLoads),
      new Promise((resolve) => {
        imageTimeout = setTimeout(resolve, 5000);
      }),
    ]).then(() => {
      clearTimeout(imageTimeout);
      setTimeout(() => {
        win.focus();
        try {
          win.print();
        } catch (err) {
          // ignore
        }
      }, 100);
    });
  };

  const printGeneralScoreSheet = () => {
    if (!workspace || !workspaceClass) return;
    const availableSubjects = visibleSubjectsForWorkspace();
    const subjectFilterIsValid =
      !displaySubject || availableSubjects.some((subject) => subject.subject === displaySubject);
    const selectedSubject = subjectFilterIsValid ? displaySubject : '';
    const classSubjects = selectedSubject
      ? availableSubjects.filter((subject) => subject.subject === selectedSubject)
      : availableSubjects;
    if (!classSubjects.length || !marksData.length) {
      toast.error('Score sheet unavailable', 'This class has no students or assigned subjects.');
      return;
    }
    const isSingleSubjectSheet = Boolean(selectedSubject);

    const reportRows = marksData.map((row) => {
      let total = 0;
      let count = 0;
      const subjectScores = classSubjects.map((subject) => {
        const score = scoreTotals(
          row.scores[subject.subject] || { classScore: '', examScoreInput: '' },
          subject.subject
        );
        if (score.tot != null) {
          total += score.tot;
          count += 1;
        }
        return { subject: subject.subject, ...score };
      });
      return {
        row,
        subjectScores,
        average: count ? total / count : null,
      };
    });

    const rankedRows = reportRows
      .filter((entry) => entry.average != null)
      .sort(
        (a, b) =>
          b.average - a.average ||
          a.row.student.student_id.localeCompare(b.row.student.student_id)
      );
    const rankByStudentId = competitionRankMap(
      rankedRows,
      (entry) => entry.row.student.student_id,
      (entry) => entry.average
    );
    const orderedReportRows = isSingleSubjectSheet
      ? reportRows
      : [...reportRows].sort((a, b) => {
          const rankA = rankByStudentId.get(a.row.student.student_id);
          const rankB = rankByStudentId.get(b.row.student.student_id);
          if (rankA == null) return rankB == null ? 0 : 1;
          if (rankB == null) return -1;
          return rankA - rankB;
        });
    const sheetTitle = isSingleSubjectSheet
      ? `${selectedSubject} Score Sheet - ${workspaceClass}`
      : `General Score Sheet - ${workspaceClass}`;
    const subjectHeaders = classSubjects
      .map((subject) => `<th colspan="3">${esc(subject.subject)}</th>`)
      .join('');
    const scoreHeaders = classSubjects
      .map(() => '<th>Class (50)</th><th>Exam (100)</th><th>Total</th>')
      .join('');
    const bodyRows = orderedReportRows
      .map((entry) => {
        const student = entry.row.student;
        const name = buildStudentName(student.first_name, student.middle_name, student.last_name);
        const scores = entry.subjectScores
          .map(
            (score) =>
              `<td>${score.cls == null ? '' : score.cls.toFixed(0)}</td>` +
              `<td>${score.esi == null ? '' : score.esi.toFixed(0)}</td>` +
              `<td>${score.tot == null ? '' : score.tot.toFixed(0)}</td>`
          )
          .join('');
        const average = entry.average;
        const grade = average == null
          ? '-'
          : gradeForScale(scale, average, isSingleSubjectSheet ? selectedSubject : '').grade;
        const overallMarks = average == null
          ? '-'
          : entry.subjectScores.reduce((total, score) => total + (score.tot ?? 0), 0).toFixed(0);
        const rank = rankByStudentId.get(student.student_id);
        return `<tr>
          <td class="left">${esc(student.student_id)}</td>
          <td class="left">${esc(name)}</td>
          ${scores}
          <td>${average == null ? '-' : `${average.toFixed(0)}%`}</td>
          <td>${isSingleSubjectSheet ? esc(grade) : overallMarks}</td>
          <td>${rank ? ordinal(rank) : '-'}</td>
        </tr>`;
      })
      .join('');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>${esc(sheetTitle)}</title>
      <style>
        @page{size:landscape A4;margin:12mm}
        body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:24px}
        h1{font-size:20px;margin:0 0 4px;color:#1e1b4b}
        .meta{font-size:11px;color:#475569;margin:3px 0}
        table{width:100%;border-collapse:collapse;margin-top:12px}
        th,td{border:1px solid #cbd5e1;padding:4px 5px;text-align:center;font-size:9px}
        th{background:#eef2ff;color:#312e81;font-weight:700}
        .left{text-align:left}
        thead{display:table-header-group}
        tr{page-break-inside:avoid}
        @media print{body{margin:0}}
      </style></head><body>
      <h1>${esc(isSingleSubjectSheet ? `${selectedSubject} SCORE SHEET` : 'GENERAL SCORE SHEET')}</h1>
      <p class="meta">${esc(workspace.name)} · ${esc(workspace.academic_year || '')} · ${esc(termLabel(workspace.term))}</p>
      <p class="meta">Class: ${esc(workspaceClass)} · ${isSingleSubjectSheet ? `Subject: ${esc(selectedSubject)} · ` : ''}Students: ${reportRows.length}${dirty ? ' · Includes unsaved score changes' : ''}</p>
      <table><thead>
        <tr><th rowspan="2">Student ID</th><th rowspan="2">Student Name</th>
          ${subjectHeaders}
          <th rowspan="2">${isSingleSubjectSheet ? 'Total' : 'Average'}</th><th rowspan="2">${isSingleSubjectSheet ? 'Grade' : 'Overall Marks'}</th><th rowspan="2">Rank</th>
        </tr>
        <tr>${scoreHeaders}</tr>
      </thead><tbody>${bodyRows}</tbody></table>
      </body></html>`;

    printHtmlDoc(sheetTitle, html);
  };

  const fetchAdmittedStudents = async () => {
    const { data, error } = await supabase
      .from('applications')
      .select('student_id, first_name, middle_name, last_name, class_applying, gender, date_of_birth, student_photo_url')
      .eq('school_id', schoolId)
      .eq('status', 'admitted')
      .order('first_name');
    if (error) throw new Error(error.message);
    return data || [];
  };

  const openRankings = async (exam) => {
    setRankExam(exam);
    setRankData(null);
    setRankClass('');
    setRankBusy(true);
    try {
      const data = await computeExamRankings({ examId: exam.id, schoolId });
      setRankData(data);
    } catch (err) {
      const timedOut = isStatementTimeout(err);
      toast.error(
        timedOut ? 'Ranking request timed out' : 'Could not load rankings',
        timedOut ? 'Please try again in a moment.' : err.message
      );
    } finally {
      setRankBusy(false);
    }
  };

  const openReports = async (exam) => {
    setReportExam(exam);
    setReportStudentId('');
    setReportHtml('');
    setReportStudents([]);
    setReportStudentsLoading(true);
    try {
      setReportStudents(await fetchAdmittedStudents());
    } catch (err) {
      toast.error('Could not load students', err.message);
    } finally {
      setReportStudentsLoading(false);
    }
  };

  const previewReport = async () => {
    if (!reportExam || !reportStudentId) {
      toast.error('Select a student', 'Choose a student from the list to preview.');
      return;
    }
    setReportBusy(true);
    try {
      const selectedStudent = reportStudents.find((student) => student.student_id === reportStudentId);
      const displayOptions = reportFieldOptionsByClass[selectedStudent?.class_applying || ''] || reportFieldOptionsByClass.all;
      const html = await buildReportCardHTML({ examId: reportExam.id, studentId: reportStudentId, schoolId, displayOptions });
      setReportHtml(html);
    } catch (err) {
      const timedOut = isStatementTimeout(err);
      toast.error(
        timedOut ? 'Report card preview timed out' : 'Could not build report card',
        timedOut ? 'The class results took too long to load. Please try again.' : err.message
      );
    } finally {
      setReportBusy(false);
    }
  };

  const openStudentReportDetails = (row) => {
    setReportDetailsStudent(row);
    setReportDetailsForm(row.reportDetails || { conduct: '', attitude: '', interest: '' });
  };

  const saveStudentReportDetails = async () => {
    const student = reportDetailsStudent?.student;
    if (!workspace?.id || !student?.student_id) return;
    const rawAttendanceDays = String(reportDetailsForm.attendance_days_present ?? '').trim();
    const attendanceDays = rawAttendanceDays === '' ? null : Number(rawAttendanceDays);
    if (
      attendanceDays !== null &&
      (!Number.isInteger(attendanceDays) || attendanceDays < 0 ||
        (workspace.total_attendance_days != null && attendanceDays > workspace.total_attendance_days))
    ) {
      toast.error(
        'Invalid attendance days',
        workspace.total_attendance_days == null
          ? 'Enter a whole number of days present.'
          : `Days present must be a whole number from 0 to ${workspace.total_attendance_days}.`
      );
      return;
    }
    setSavingReportDetails(true);
    const reportDetails = {
      conduct: reportDetailsForm.conduct || null,
      attitude: reportDetailsForm.attitude || null,
      interest: reportDetailsForm.interest || null,
      attendance_days_present: attendanceDays,
    };

    try {
      const { error } = await supabase.from('exam_student_details').upsert(
        { exam_id: workspace.id, student_id: student.student_id, ...reportDetails },
        { onConflict: 'exam_id,student_id' }
      );
      if (error) throw new Error(error.message);
      const nextMarksData = marksDataRef.current.map((row) =>
        row.student.student_id === student.student_id ? { ...row, reportDetails } : row
      );
      marksDataRef.current = nextMarksData;
      setMarksData(nextMarksData);
      toast.success('Report card details saved', `Saved details for ${buildStudentName(student.first_name, student.middle_name, student.last_name)}.`);
      setReportDetailsStudent(null);
    } catch (err) {
      toast.error('Could not save report card details', err.message);
    } finally {
      setSavingReportDetails(false);
    }
  };

  const openReportDetailsBatch = () => {
    setReportDetailsBatch(
      Object.fromEntries(
        marksData.map((row) => [
          row.student.student_id,
          {
            conduct: row.reportDetails?.conduct || '',
            attitude: row.reportDetails?.attitude || '',
            interest: row.reportDetails?.interest || '',
            attendance_days_present: row.reportDetails?.attendance_days_present ?? '',
          },
        ])
      )
    );
    setReportDetailsBatchQuery('');
    setReportDetailsBatchOpen(true);
  };

  const saveReportDetailsBatch = async () => {
    if (
      !workspace?.id ||
      !workspaceClass ||
      !marksData.length ||
      marksData.some((row) => row.student.class_applying !== workspaceClass)
    ) return;
    const records = [];
    const detailsByStudentId = {};

    for (const row of marksData) {
      const studentId = row.student.student_id;
      const form = reportDetailsBatch[studentId] || {};
      const rawDays = String(form.attendance_days_present ?? '').trim();
      const daysPresent = rawDays === '' ? null : Number(rawDays);
      if (
        daysPresent !== null &&
        (!Number.isInteger(daysPresent) || daysPresent < 0 ||
          (workspace.total_attendance_days != null && daysPresent > workspace.total_attendance_days))
      ) {
        const studentName = buildStudentName(row.student.first_name, row.student.middle_name, row.student.last_name);
        toast.error(
          'Invalid attendance days',
          workspace.total_attendance_days == null
            ? `${studentName}: enter a whole number of days present.`
            : `${studentName}: days present must be from 0 to ${workspace.total_attendance_days}.`
        );
        return;
      }

      const reportDetails = {
        conduct: form.conduct || null,
        attitude: form.attitude || null,
        interest: form.interest || null,
        attendance_days_present: daysPresent,
      };
      detailsByStudentId[studentId] = reportDetails;
      records.push({ exam_id: workspace.id, student_id: studentId, ...reportDetails });
    }

    setSavingReportDetails(true);
    try {
      const batchSize = 100;
      for (let index = 0; index < records.length; index += batchSize) {
        const { error } = await retryTimedOutRequest(() => supabase
          .from('exam_student_details')
          .upsert(records.slice(index, index + batchSize), { onConflict: 'exam_id,student_id' }));
        if (error) throw new Error(error.message);
      }

      const nextMarksData = marksDataRef.current.map((row) => ({
        ...row,
        reportDetails: detailsByStudentId[row.student.student_id] || row.reportDetails,
      }));
      marksDataRef.current = nextMarksData;
      setMarksData(nextMarksData);
      toast.success('Class report details saved', `Saved details for ${records.length} students in ${workspaceClass}.`);
      setReportDetailsBatchOpen(false);
    } catch (err) {
      toast.error('Could not save class report details', err.message);
    } finally {
      setSavingReportDetails(false);
    }
  };

  const saveTotalAttendanceDays = async () => {
    if (!workspace?.id) return;
    const rawDays = attendanceDaysInput.trim();
    const totalDays = rawDays === '' ? null : Number(rawDays);
    if (totalDays !== null && (!Number.isInteger(totalDays) || totalDays < 1)) {
      toast.error('Invalid total days', 'Enter a positive whole number of school days, or leave it blank to use recorded attendance.');
      return;
    }
    setSavingAttendanceDays(true);
    try {
      if (totalDays !== null) {
        const { data, error } = await supabase
          .from('exam_student_details')
          .select('student_id')
          .eq('exam_id', workspace.id)
          .gt('attendance_days_present', totalDays)
          .limit(1);
        if (error) throw new Error(error.message);
        if (data?.length) {
          throw new Error('Total school days cannot be less than a student’s days present. Update the student attendance first.');
        }
      }
      const { error } = await supabase
        .from('exams')
        .update({ total_attendance_days: totalDays })
        .eq('id', workspace.id)
        .eq('school_id', schoolId);
      if (error) throw new Error(error.message);
      const updatedExam = { ...workspace, total_attendance_days: totalDays };
      setWorkspace(updatedExam);
      setExams((current) => current.map((exam) => exam.id === workspace.id ? updatedExam : exam));
      toast.success('Attendance days saved', totalDays == null
        ? 'Report cards will use recorded attendance.'
        : `${totalDays} total school days will apply to all students.`);
    } catch (err) {
      toast.error('Could not save total attendance days', err.message);
    } finally {
      setSavingAttendanceDays(false);
    }
  };

  const printReport = () => {
    if (!reportHtml) return;
    printHtmlDoc('Report Card', reportHtml);
  };

  const batchPrintReports = async () => {
    if (!reportExam) return;
    const list = reportClassFilter ? reportStudents.filter((s) => s.class_applying === reportClassFilter) : reportStudents;
    if (!list.length) return;
    setReportBatchBusy(true);
    try {
      const docs = await buildReportCardsHTML({
        exam: reportExam,
        schoolId,
        students: list,
        className: reportClassFilter,
        displayOptionsByClass: reportFieldOptionsByClass,
      });
      if (!docs.length) throw new Error('No report cards could be generated.');
      printHtmlDoc('Report Cards - All Students', docs.join('<div style="page-break-after:always;"></div>'));
    } catch (err) {
      toast.error('Batch print failed', err.message);
    } finally {
      setReportBatchBusy(false);
    }
  };

  const openTranscripts = async () => {
    setTranscriptOpen(true);
    setTranscriptStudentId('');
    setTranscriptHtml('');
    try {
      setTranscriptStudents(await fetchAdmittedStudents());
    } catch (err) {
      toast.error('Could not load students', err.message);
    }
  };

  const previewTranscript = async () => {
    if (!transcriptStudentId) {
      toast.error('Select a student', 'Choose a student from the list to preview.');
      return;
    }
    setTranscriptBusy(true);
    try {
      const html = await buildTranscriptHTML({ studentId: transcriptStudentId, schoolId });
      setTranscriptHtml(html);
    } catch (err) {
      toast.error('Could not build transcript', err.message);
    } finally {
      setTranscriptBusy(false);
    }
  };

  const printTranscript = () => {
    if (!transcriptHtml) return;
    printHtmlDoc('Academic Transcript', transcriptHtml);
  };

  const batchPrintTranscripts = async () => {
    const list = transcriptClassFilter ? transcriptStudents.filter((s) => s.class_applying === transcriptClassFilter) : transcriptStudents;
    if (!list.length) return;
    setTranscriptBatchBusy(true);
    try {
      const docs = [];
      for (const s of list) {
        try {
          const html = await buildTranscriptHTML({ studentId: s.student_id, schoolId });
          if (html.includes('class="rc"')) docs.push(html);
        } catch (err) {
          // skip
        }
      }
      if (!docs.length) throw new Error('No transcripts could be generated.');
      printHtmlDoc('Academic Transcripts - All Students', docs.join('<div style="page-break-after:always;"></div>'));
    } catch (err) {
      toast.error('Batch print failed', err.message);
    } finally {
      setTranscriptBatchBusy(false);
    }
  };

  if (workspace) {
    const wmeta = examMeta[workspace.id] || EMPTY_META;
    const wstatus = examStatus(workspace, wmeta);
    const q = marksQuery.trim().toLowerCase();
    const visibleRows = q
      ? marksData.filter((row) => {
          const name = buildStudentName(row.student.first_name, row.student.middle_name, row.student.last_name).toLowerCase();
          return name.includes(q) || row.student.student_id.toLowerCase().includes(q);
        })
      : marksData;
    const batchQuery = reportDetailsBatchQuery.trim().toLowerCase();
    const reportDetailsBatchRows = batchQuery
      ? marksData.filter((row) => {
          const name = buildStudentName(row.student.first_name, row.student.middle_name, row.student.last_name).toLowerCase();
          return name.includes(batchQuery) || row.student.student_id.toLowerCase().includes(batchQuery);
        })
      : marksData;
    const rowIndexByStudentId = new Map(marksData.map((row, index) => [row.student.student_id, index]));
    const colSubjects = visibleSubjectsForWorkspace();
    const displayValid = !displaySubject || colSubjects.some((s) => s.subject === displaySubject);
    const columnSubjects = displayValid && displaySubject ? colSubjects.filter((s) => s.subject === displaySubject) : colSubjects;
    const singleSubject = displayValid && !!displaySubject && columnSubjects.length === 1;
    const scoreGridTemplate = [
      ...columnSubjects.flatMap(() => ['minmax(4rem, 1fr)', 'minmax(4rem, 1fr)', 'minmax(5rem, 1fr)']),
      ...(singleSubject ? [] : ['minmax(6rem, 1fr)', 'minmax(5rem, 1fr)', 'minmax(4rem, 1fr)']),
    ].join(' ');
    const overallScores = marksData
      .map((row) => {
        let total = 0;
        let count = 0;
        colSubjects.forEach((sbj) => {
          const result = scoreTotals(row.scores[sbj.subject] || { classScore: '', examScoreInput: '' }, sbj.subject);
          if (result.tot != null) {
            total += result.tot;
            count += 1;
          }
        });
        return { studentId: row.student.student_id, average: count ? total / count : null };
      })
      .filter((row) => row.average != null)
      .sort((a, b) => b.average - a.average || a.studentId.localeCompare(b.studentId));
    const overallRankByStudentId = competitionRankMap(
      overallScores,
      (row) => row.studentId,
      (row) => row.average
    );
    const filledCells = marksData.reduce((sum, row) => {
      let n = 0;
      colSubjects.forEach((sbj) => {
        const sc = row.scores[sbj.subject];
        if (sc && (sc.classScore !== '' || sc.examScoreInput !== '')) n += 1;
      });
      return sum + n;
    }, 0);
    const expectedCells = marksData.length * colSubjects.length;

    return (
      <div>
        <PageHeader
          title={`Enter Marks — ${workspace.name}`}
          subtitle={`${workspace.academic_year} · ${termLabel(workspace.term)} · ${wstatus.label}`}
          icon={ClipboardEdit}
          actions={
            <>
              <Button variant="secondary" onClick={() => importInputRef.current?.click()} loading={importing}>
                <Upload className="h-4 w-4" aria-hidden="true" />
                Import CSV
              </Button>
              <input hidden ref={importInputRef} type="file" accept=".csv,text/csv" onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) importCsvFile(file);
              }} />
              <Button variant="secondary" onClick={exportCsv} disabled={!marksData.length}>
                <Download className="h-4 w-4" aria-hidden="true" />
                Export CSV
              </Button>
              <Button variant="secondary" onClick={() => openRankings(workspace)}>
                <Trophy className="h-4 w-4" aria-hidden="true" />
                Rankings
              </Button>
              <Button onClick={() => saveAllResults()} loading={savingMarks}>
                <Save className="h-4 w-4" aria-hidden="true" />
                Save results
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (dirty) saveAllResults(null, { automatic: true });
                  setWorkspace(null);
                }}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back to exams
              </Button>
            </>
          }
        />

        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Students</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{marksData.length || '—'}</p>
            <p className="mt-0.5 text-xs text-slate-400">Admitted · {workspaceClass || 'no class selected'}</p>
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Subjects</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{examSubjects.length || '—'}</p>
            <p className="mt-0.5 text-xs text-slate-400">Configured for this exam</p>
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Scores entered</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {filledCells}<span className="text-slate-400"> / {expectedCells || '—'}</span>
            </p>
            <p className="mt-0.5 text-xs text-slate-400">{expectedCells ? `${Math.round((filledCells / expectedCells) * 100)}% complete` : 'Add subjects to begin'}</p>
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Save status</p>
              {savingMarks ? <Badge tone="blue">Saving</Badge> : dirty ? <Badge tone="amber">Unsaved</Badge> : lastSavedAt ? <Badge tone="green">Saved</Badge> : <Badge tone="slate">Idle</Badge>}
            </div>
            <p className="mt-1 text-2xl font-bold text-slate-900">{savingMarks ? '…' : dirty ? '•' : lastSavedAt ? 'OK' : '—'}</p>
            <p className="mt-0.5 text-xs text-slate-400">
              {savingMarks ? 'Saving score changes...' : dirty ? 'Changes will save automatically' : lastSavedAt ? `Saved ${formatDate(lastSavedAt.toISOString())}` : 'No changes made yet'}
            </p>
          </div>
        </div>

        <div className="mb-5 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
          <div className="w-full sm:max-w-xs">
            <Input
              label="Total school days"
              type="number"
              min="1"
              step="1"
              value={attendanceDaysInput}
              onChange={(event) => setAttendanceDaysInput(event.target.value)}
              placeholder="e.g. 70"
              hint="This denominator applies to every student on this exam."
            />
          </div>
          <Button
            variant="secondary"
            onClick={saveTotalAttendanceDays}
            loading={savingAttendanceDays}
            disabled={attendanceDaysInput === (workspace.total_attendance_days == null ? '' : String(workspace.total_attendance_days))}
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            Save total days
          </Button>
          <p className="text-xs text-slate-500">
            Enter days present in Class report details or use the pencil for an individual student. Leave blank to use recorded attendance.
          </p>
        </div>

        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="w-full sm:max-w-xs">
            <label className="label">Class *</label>
            <div className="flex flex-wrap gap-2">
              {classes.map((c) => {
                const active = workspaceClass === c.name;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      if (dirty) saveAllResults(null, { automatic: true });
                      setWorkspaceClass(active ? '' : c.name);
                      if (active) setExamSubjects([]);
                      setDisplaySubject('');
                      setMarksQuery('');
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${active ? 'bg-brand-600 text-white shadow-sm' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-brand-50 hover:text-brand-700'}`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-slate-400">Select a class to open its scoresheet.</p>
          </div>
          <Button
            variant="secondary"
            onClick={openReportDetailsBatch}
            disabled={
              !workspaceClass ||
              !marksData.length ||
              !resultsLoaded ||
              marksData.some((row) => row.student.class_applying !== workspaceClass)
            }
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Class report details
          </Button>
          <div className="w-full sm:flex-1">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Subject assignments</p>
            <p className="mt-1 text-xs text-slate-400">
              The examination module reads the subjects assigned to each class in the Subjects module — nothing needs to be added here.
            </p>
          </div>
          <div className="flex items-end">
            <Button variant="secondary" loading={syncing} onClick={syncForClass}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Sync subjects
            </Button>
          </div>
        </div>

        {colSubjects.length ? (
          <div className="mb-5 flex flex-wrap gap-2">
            {colSubjects.map((sbj) => (
              <span key={sbj.id} className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 py-1 pl-3 pr-1.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-200">
                {sbj.subject}
              </span>
            ))}
          </div>
        ) : (
          <p className="mb-4 text-sm text-slate-400">
            {workspaceClass
              ? `No subjects assigned to ${workspaceClass} yet. Add them in the Subjects module, then press "Sync subjects".`
              : 'Select a class to see its assigned subjects.'}
          </p>
        )}
        {workspaceClass ? (
          <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="w-full sm:w-72">
              <SearchInput value={marksQuery} onChange={setMarksQuery} placeholder="Search students..." />
            </div>
            <Button
              variant="secondary"
              onClick={printGeneralScoreSheet}
              disabled={!marksData.length || !colSubjects.length}
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              {displayValid && displaySubject ? `${displaySubject} score sheet` : 'All-subject score sheet'}
            </Button>
            {marksQuery ? <Badge tone="blue">Showing {visibleRows.length} of {marksData.length}</Badge> : null}
            <p className="text-xs text-slate-400">
              <span className="font-mono">Enter</span> moves to the next score field · totals and grades update live · scores auto-save after a pause · saved scores refresh every 5 seconds
              <span className="block">Use Class report details to edit the whole class, or the pencil beside a student for individual report-card details.</span>
            </p>
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Subject view</span>
            <button
              type="button"
              onClick={() => setDisplaySubject('')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${!displaySubject || !displayValid ? 'bg-brand-600 text-white shadow-sm' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-brand-50 hover:text-brand-700'}`}
            >
              All ({colSubjects.length})
            </button>
            {colSubjects.map((s) => {
              const active = displayValid && displaySubject === s.subject;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setDisplaySubject(active ? '' : s.subject)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${active ? 'bg-brand-600 text-white shadow-sm' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-brand-50 hover:text-brand-700'}`}
                >
                  {s.subject}
                </button>
              );
            })}
          </div>
          </>
        ) : null}
        {workspaceClass ? (
          !resultsLoaded ? (
            <Spinner label="Loading scoresheet..." />
          ) : visibleRows.length && columnSubjects.length ? (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {/* Frozen header row */}
              <div className="flex border-b border-slate-100">
                <div className="w-52 shrink-0 border-r border-slate-100 bg-slate-50 px-3 py-2.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                  Student
                </div>
                <div ref={headerRef} style={{ paddingRight: sheetGutter > 0 ? sheetGutter : undefined }} className="flex-1 overflow-hidden bg-slate-50">
                  <table className="w-full text-sm table-fixed">
                    <colgroup>
                      {columnSubjects.flatMap((s) => [
                        <col key={`h-${s.id}-c`} className="w-16" />,
                        <col key={`h-${s.id}-e`} className="w-16" />,
                        <col key={`h-${s.id}-t`} className="w-20" />,
                      ])}
                      {singleSubject ? null : <col className="w-24" />}
                      {singleSubject ? null : <col className="w-20" />}
                      {singleSubject ? null : <col className="w-16" />}
                    </colgroup>
                    <thead>
                      <tr>
                        {columnSubjects.map((s) => (
                          <th key={s.subject} colSpan={3} className="border-l border-slate-100 px-1 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-slate-600">
                            {s.subject}
                          </th>
                        ))}
                        {singleSubject ? null : <th className="border-l border-slate-100 px-1 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-slate-600">Average</th>}
                        {singleSubject ? null : <th className="px-1 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-slate-600">Grade</th>}
                        {singleSubject ? null : <th title="Rank within the selected class across all applicable subjects" className="px-1 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-slate-600">Rank</th>}
                      </tr>
                      <tr>
                        {columnSubjects.map((s) => (
                          <Fragment key={s.subject}>
                            <th className="border-l border-slate-100 px-1 py-1 text-center font-normal text-slate-400">Class (50)</th>
                            <th className="px-1 py-1 text-center font-normal text-slate-400">Exam (100)</th>
                            <th className="px-1 py-1 text-center font-normal text-slate-400">Total</th>
                          </Fragment>
                        ))}
                        {singleSubject ? null : <th colSpan={3} />}
                      </tr>
                    </thead>
                  </table>
                </div>
              </div>
              {/* Scrollable body: names stay frozen on the left, only marks scroll */}
              <div ref={bodyRef} className="flex max-h-[560px] overflow-x-hidden overflow-y-auto">
                <div className="flex w-52 shrink-0 flex-col border-r border-slate-100 bg-white">
                  {visibleRows.map((row) => {
                    const complete =
                      examSubjects.length > 0 &&
                      columnSubjects.every((sbj) => {
                        const sc = row.scores[sbj.subject];
                        return sc && (sc.classScore !== '' || sc.examScoreInput !== '');
                      });
                    const studentName = buildStudentName(
                      row.student.first_name,
                      row.student.middle_name,
                      row.student.last_name
                    );
                    const studentPhoto = photoUrl(row.student.student_photo_url);
                    const initials = `${row.student.first_name?.[0] || ''}${row.student.last_name?.[0] || ''}`.toUpperCase();
                    return (
                      <div key={row.student.id} className="flex h-11 shrink-0 items-center overflow-visible border-b border-slate-100 bg-white px-2">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          {studentPhoto ? (
                            <div className="group relative z-10 h-8 w-8 shrink-0 transition-[z-index] group-hover:z-30">
                              <img
                                src={studentPhoto}
                                alt={`${studentName} photo`}
                                title="Hover to enlarge photo"
                                className="h-8 w-8 cursor-zoom-in rounded-full object-cover ring-1 ring-slate-200 transition duration-300 ease-out group-hover:scale-[2.5] group-hover:shadow-xl group-hover:ring-2 group-hover:ring-brand-300"
                              />
                            </div>
                          ) : (
                            <span
                              aria-hidden="true"
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-500"
                            >
                              {initials}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-slate-800">
                              <span className="truncate">{studentName}</span>
                              {complete ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" aria-label="Complete" /> : null}
                            </p>
                            <p className="truncate font-mono text-xs text-slate-400">{row.student.student_id}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => openStudentReportDetails(row)}
                          aria-label={`Edit report card details for ${studentName}`}
                          title="Edit report card details"
                          className="ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-brand-50 hover:text-brand-700"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div
                  ref={sheetRef}
                  onKeyDown={handleScoreKeyDown}
                  onScroll={(e) => {
                    if (headerRef.current) headerRef.current.scrollLeft = e.target.scrollLeft;
                  }}
                  className="min-w-0 flex-1 self-start overflow-x-auto bg-white h-max"
                >
                  <div className="w-max min-w-full">
                    {visibleRows.map((row) => {
                    const rowIndex = rowIndexByStudentId.get(row.student.student_id);
                    let sum = 0;
                    let count = 0;
                    columnSubjects.forEach((sbj) => {
                      const t = scoreTotals(row.scores[sbj.subject] || { classScore: '', examScoreInput: '' });
                      if (t.tot != null) {
                        sum += t.tot;
                        count += 1;
                      }
                    });
                    const avg = count ? sum / count : null;
                    const avgPerf = avg != null ? gradeForScale(scale, avg, '') : null;
                    return (
                      <div
                        key={row.student.id}
                        className="grid h-11 min-h-11 max-h-11 min-w-full shrink-0 hover:bg-slate-50/60"
                        style={{ gridTemplateColumns: scoreGridTemplate }}
                      >
                        {columnSubjects.map((sbj) => {
                          const sc = row.scores[sbj.subject] || { classScore: '', examScoreInput: '' };
                          const t = scoreTotals(sc, sbj.subject);
                          return (
                            <Fragment key={sbj.subject}>
                              <div className="flex h-11 min-h-11 max-h-11 items-center overflow-hidden border-b border-l border-slate-100 px-1">
                                <input
                                  type="number" min="0" max="50" step="1" data-score="1"
                                  value={sc.classScore}
                                  onChange={(e) => setScore(rowIndex, sbj.subject, 'classScore', e.target.value)}
                                  aria-invalid={t.invalid || undefined}
                                  className={`input h-8 w-full rounded-lg px-1.5 text-center text-xs ${t.invalid ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-100' : ''}`}
                                  placeholder="0-50"
                                />
                              </div>
                              <div className="flex h-11 min-h-11 max-h-11 items-center overflow-hidden border-b border-slate-100 px-1">
                                <input
                                  type="number" min="0" max="100" step="1" data-score="1"
                                  value={sc.examScoreInput}
                                  onChange={(e) => setScore(rowIndex, sbj.subject, 'examScoreInput', e.target.value)}
                                  aria-invalid={t.invalid || undefined}
                                  className={`input h-8 w-full rounded-lg px-1.5 text-center text-xs ${t.invalid ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-100' : ''}`}
                                  placeholder="0-100"
                                />
                              </div>
                              <div className="flex h-11 min-h-11 max-h-11 items-center justify-center overflow-hidden border-b border-slate-100 px-1">
                                {t.tot != null && t.perf ? (
                                  <span className={`badge ${GRADE_CLASSES[t.perf.cls]}`}>
                                    {t.tot.toFixed(0)}% · {t.perf.grade}
                                  </span>
                                ) : (
                                  <span className="text-slate-300">—</span>
                                )}
                              </div>
                            </Fragment>
                          );
                        })}
                        {singleSubject ? null : (
                          <div className="flex h-11 min-h-11 max-h-11 items-center justify-center overflow-hidden border-b border-l border-slate-100 px-2">
                            {avg != null ? (
                              <div className="flex flex-col items-center gap-1 leading-none">
                                <span className="text-sm font-bold text-slate-700">{avg.toFixed(0)}%</span>
                                <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100">
                                  <div
                                    className={`h-1.5 rounded-full ${avg >= 50 ? 'bg-teal-500' : 'bg-rose-400'}`}
                                    style={{ width: `${Math.min(avg, 100)}%` }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </div>
                        )}
                        {singleSubject ? null : (
                          <div className="flex h-11 min-h-11 max-h-11 items-center justify-center overflow-hidden border-b border-slate-100 px-2">
                            {avgPerf ? (
                              <span className={`badge ${GRADE_CLASSES[avgPerf.cls]}`}>{avgPerf.grade}</span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </div>
                        )}
                        {singleSubject ? null : (
                          <div className="flex h-11 min-h-11 max-h-11 items-center justify-center overflow-hidden border-b border-slate-100 px-1 text-sm font-semibold text-slate-600">
                            {ordinal(overallRankByStudentId.get(row.student.student_id))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  </div>
            </div>
            </div>
            </div>
          ) : visibleRows.length === 0 && marksData.length ? (
            <EmptyState icon={Users} title="No students match your search" message="Try a different name or Student ID." />
          ) : marksData.length === 0 ? (
            <EmptyState icon={Users} title="No students in this class" message="This class has no students to enter marks for." />
          ) : (
            <EmptyState icon={ClipboardEdit} title="No subjects yet" message="Assign subjects to this class in the Subjects module, then press Sync subjects." />
          )
        ) : (
          <EmptyState icon={ClipboardEdit} title="Pick a class" message="Select a class to open its scoresheet." />
        )}
      <Modal
        open={reportDetailsBatchOpen}
        onClose={() => {
          if (!savingReportDetails) setReportDetailsBatchOpen(false);
        }}
        title={`Class report details — ${workspaceClass}`}
        size="xl"
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Saving applies to all {marksData.length} students in {workspaceClass}.
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setReportDetailsBatchOpen(false)} disabled={savingReportDetails}>
                Cancel
              </Button>
              <Button onClick={saveReportDetailsBatch} loading={savingReportDetails}>
                <Save className="h-4 w-4" aria-hidden="true" />
                Save class details
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="max-w-2xl text-sm text-slate-500">
              Enter conduct, attitude, interest, and days present for every student in the selected class. Changes are saved for this exam.
            </p>
            <div className="w-full sm:max-w-xs">
              <SearchInput
                value={reportDetailsBatchQuery}
                onChange={setReportDetailsBatchQuery}
                placeholder="Find a student by name or ID..."
              />
            </div>
          </div>
          <div className="max-h-[58vh] overflow-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[1050px] border-collapse text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="sticky left-0 z-20 min-w-56 bg-slate-50 px-3 py-3">Student</th>
                  <th className="min-w-44 px-3 py-3">Conduct</th>
                  <th className="min-w-44 px-3 py-3">Attitude</th>
                  <th className="min-w-44 px-3 py-3">Interest</th>
                  <th className="min-w-36 px-3 py-3">
                    Days present{workspace.total_attendance_days == null ? '' : ` / ${workspace.total_attendance_days}`}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reportDetailsBatchRows.map((row) => {
                  const studentId = row.student.student_id;
                  const form = reportDetailsBatch[studentId] || {};
                  const studentName = buildStudentName(row.student.first_name, row.student.middle_name, row.student.last_name);
                  const updateField = (field, value) => {
                    setReportDetailsBatch((current) => ({
                      ...current,
                      [studentId]: { ...(current[studentId] || {}), [field]: value },
                    }));
                  };
                  return (
                    <tr key={studentId} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 z-[1] bg-white px-3 py-2.5">
                        <p className="font-semibold text-slate-800">{studentName}</p>
                        <p className="font-mono text-xs text-slate-400">{studentId}</p>
                      </td>
                      {[
                        ['conduct', REPORT_CONDUCT_OPTIONS],
                        ['attitude', REPORT_ATTITUDE_OPTIONS],
                        ['interest', REPORT_INTEREST_OPTIONS],
                      ].map(([field, options]) => (
                        <td key={field} className="px-3 py-2">
                          <select
                            className="input h-9 w-full px-2 py-1 text-xs"
                            value={form[field] || ''}
                            onChange={(event) => updateField(field, event.target.value)}
                            disabled={savingReportDetails}
                            aria-label={`${field} for ${studentName}`}
                          >
                            <option value="">Not selected</option>
                            {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                          </select>
                        </td>
                      ))}
                      <td className="px-3 py-2">
                        <input
                          className="input h-9 w-full px-2 py-1 text-xs"
                          type="number"
                          min="0"
                          max={workspace.total_attendance_days ?? undefined}
                          step="1"
                          value={form.attendance_days_present ?? ''}
                          onChange={(event) => updateField('attendance_days_present', event.target.value)}
                          disabled={savingReportDetails}
                          aria-label={`Days present for ${studentName}`}
                        />
                      </td>
                    </tr>
                  );
                })}
                {!reportDetailsBatchRows.length ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                      No students match this search.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>
      <Modal
        open={!!reportDetailsStudent}
        onClose={() => setReportDetailsStudent(null)}
        title={
          reportDetailsStudent
            ? `Report card details — ${buildStudentName(
                reportDetailsStudent.student.first_name,
                reportDetailsStudent.student.middle_name,
                reportDetailsStudent.student.last_name
              )}`
            : 'Report card details'
        }
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setReportDetailsStudent(null)} disabled={savingReportDetails}>
              Cancel
            </Button>
            <Button onClick={saveStudentReportDetails} loading={savingReportDetails}>
              <Save className="h-4 w-4" aria-hidden="true" />
              Save details
            </Button>
          </div>
        }
      >
        <p className="mb-4 text-sm text-slate-500">
          Enter this student’s attendance and select the descriptions to show on their report card for {workspace.name}.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Conduct"
            value={reportDetailsForm.conduct}
            onChange={(e) => setReportDetailsForm((form) => ({ ...form, conduct: e.target.value }))}
          >
            <option value="">Not selected</option>
            {REPORT_CONDUCT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          <Select
            label="Attitude"
            value={reportDetailsForm.attitude}
            onChange={(e) => setReportDetailsForm((form) => ({ ...form, attitude: e.target.value }))}
          >
            <option value="">Not selected</option>
            {REPORT_ATTITUDE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          <Select
            label="Interest"
            value={reportDetailsForm.interest}
            onChange={(e) => setReportDetailsForm((form) => ({ ...form, interest: e.target.value }))}
          >
            <option value="">Not selected</option>
            {REPORT_INTEREST_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          <Input
            label={`Days present${workspace.total_attendance_days == null ? '' : ` (out of ${workspace.total_attendance_days})`}`}
            type="number"
            min="0"
            max={workspace.total_attendance_days ?? undefined}
            step="1"
            value={reportDetailsForm.attendance_days_present ?? ''}
            onChange={(event) => setReportDetailsForm((form) => ({ ...form, attendance_days_present: event.target.value }))}
            placeholder="e.g. 20"
            hint="This value is entered separately for each student."
          />
        </div>
      </Modal>
      </div>
    );
  }

  const totalResults = exams.reduce((s, ex) => s + (examMeta[ex.id]?.results || 0), 0);
  const activeCount = exams.filter((ex) => ex.is_active !== false).length;
  const inProgressCount = exams.filter((ex) => examStatus(ex, examMeta[ex.id] || EMPTY_META).label === 'In progress').length;
  const classesAssessed = new Set(exams.flatMap((ex) => examMeta[ex.id]?.classNames || [])).size;

  return (
    <div>
      <PageHeader
        title="Examinations"
        subtitle="Plan assessment sessions, record scores and publish report-card ready results."
        icon={Award}
        actions={
          <Button onClick={openAdd}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New exam
          </Button>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={Award} tone="blue" label="Total exams" value={exams.length} sub={`${activeCount} active`} index={0} />
        <StatCard icon={Trophy} tone="teal" label="In progress" value={inProgressCount} sub="Results being recorded" index={1} />
        <StatCard icon={GraduationCap} tone="amber" label="Classes assessed" value={classesAssessed} sub={`Across ${exams.length} exam session(s)`} index={2} />
        <StatCard icon={FileText} tone="green" label="Scores recorded" value={totalResults} sub="Subject results in the system" index={3} />
      </div>

      {loading ? (
        <Spinner label="Loading exams..." />
      ) : exams.length ? (
        <div className="grid gap-5">
          {exams.map((exam) => {
            const meta = examMeta[exam.id] || EMPTY_META;
            const status = examStatus(exam, meta);
            const pct = completionPct(meta);
            return (
              <Card key={exam.id} className="overflow-hidden">
                <div className="absolute inset-x-0 top-0 h-1 bg-blend" />
                <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex min-w-0 flex-1 items-start gap-3.5">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500/10 text-accent-600">
                      <Award className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-base font-bold text-slate-900">{exam.name}</h3>
                        <Badge tone={status.tone}>{status.label}</Badge>
                        <Badge tone={exam.is_active === false ? 'slate' : 'green'}>{exam.is_active === false ? 'Hidden from portals' : 'Published'}</Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {exam.academic_year} · {termLabel(exam.term)}
                        {exam.start_date ? ` · ${formatDate(exam.start_date)}` : ''}
                        {exam.end_date ? ` → ${formatDate(exam.end_date)}` : ''}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Badge tone="blue">{meta.subjectCount} subject{meta.subjectCount === 1 ? '' : 's'}</Badge>
                        <Badge tone="teal">{meta.classCoverage} class{meta.classCoverage === 1 ? '' : 'es'}</Badge>
                        <Badge tone="amber">{meta.results} result{meta.results === 1 ? '' : 's'}</Badge>
                        {meta.students ? <Badge tone="slate">{meta.students} student{meta.students === 1 ? '' : 's'}</Badge> : null}
                      </div>
                      <div className="mt-2.5 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-1.5 rounded-full ${pct >= 100 ? 'bg-emerald-500' : pct >= 50 ? 'bg-teal-500' : 'bg-brand-500'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="w-11 text-right font-mono text-xs font-semibold text-slate-500">{pct}%</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={() => openWorkspace(exam)}>
                      <ClipboardEdit className="h-3.5 w-3.5" aria-hidden="true" />
                      Enter marks
                    </Button>
                    <Button size="sm" variant={exam.is_active === false ? 'primary' : 'secondary'} loading={visibilityBusy === exam.id} onClick={() => toggleVisibility(exam)}>
                      {exam.is_active === false ? <Eye className="h-3.5 w-3.5" aria-hidden="true" /> : <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}
                      {exam.is_active === false ? 'Publish' : 'Hide'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => openRankings(exam)}>
                      <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                      Rankings
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => openReports(exam)}>
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      Report cards
                    </Button>
                    <Button size="sm" variant="secondary" onClick={openTranscripts}>
                      <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                      Transcripts
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => openEdit(exam)}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </Button>
                    <button type="button" onClick={() => setDeleting(exam)} className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label="Delete exam">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <EmptyState icon={Award} title="No exams yet" message="Create an exam to start recording report card scores." action={<Button onClick={openAdd}>New exam</Button>} />
      )}<Modal
        open={examOpen}
        onClose={() => setExamOpen(false)}
        title={editing ? 'Edit exam' : 'Create an exam'}
        size="md"
        footer={
          <div className="flex w-full gap-2">
            <Button variant="secondary" onClick={() => setExamOpen(false)} className="flex-1">
              Cancel
            </Button>
            <Button onClick={saveExam} loading={examBusy} className="flex-1">
              {editing ? 'Save changes' : 'Create exam'}
            </Button>
          </div>
        }
      >
        {examError ? (
          <Alert tone="error" className="mb-4">
            {examError}
          </Alert>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Exam name *" value={examForm.name} onChange={set('name')} placeholder="e.g. End of Term Exams" className="sm:col-span-2" />
          <Select label="Academic year" value={examForm.academic_year} onChange={set('academic_year')}>
            {academicYearList(6, [examForm.academic_year]).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
          <Select label="Term" value={examForm.term} onChange={set('term')}>
            {TERMS.map((t) => (
              <option key={t} value={t}>{TERM_LABELS[t]}</option>
            ))}
          </Select>
          <Input label="Start date" type="date" value={examForm.start_date} onChange={set('start_date')} />
          <Input label="End date" type="date" value={examForm.end_date} onChange={set('end_date')} />
          <Input label="Closing date" type="date" value={examForm.closing_date} onChange={set('closing_date')} />
          <Input label="Reopening date" type="date" value={examForm.reopening_date} onChange={set('reopening_date')} />
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        title="Delete exam?"
        message="This permanently deletes the exam together with all its subjects, results and student details. This cannot be undone."
        confirmLabel="Delete exam"
      />

      <Modal
        open={!!rankExam}
        onClose={() => setRankExam(null)}
        title={rankExam ? `Rankings — ${rankExam.name}` : 'Rankings'}
        size="xl"
        footer={
          <div className="flex w-full gap-2">
            <Button variant="secondary" onClick={() => setRankExam(null)} className="flex-1">
              Close
            </Button>
          </div>
        }
      >
        {rankBusy ? (
          <Spinner label="Calculating rankings..." />
        ) : rankData && (rankData.overall.length || rankData.subjects.length) ? (
          <>
            {rankData.overall.length > 1 ? (
              <Tabs
                className="mb-4"
                active={rankClass}
                onChange={setRankClass}
                tabs={[{ value: '', label: 'All classes' }, ...rankData.overall.map((g) => ({ value: g.cls, label: g.cls }))]}
              />
            ) : null}
            {(() => {
              const groups = rankClass ? rankData.overall.filter((g) => g.cls === rankClass) : rankData.overall;
              return groups.map((group) => {
                const top3 = group.rows.slice(0, 3);
                // Class-aware grading scale for this ranking group
                const groupScale = resolveScale(grades, group.cls).rows;
                const medalByPosition = { 1: '🥇', 2: '🥈', 3: '🥉' };
                return (
                  <div key={group.cls} className="rounded-2xl border border-slate-200/80 bg-white p-4">
                    <div className="flex items-center gap-2">
                      <GraduationCap className="h-4 w-4 text-accent-600" aria-hidden="true" />
                      <h4 className="text-sm font-bold text-slate-800">Class {group.cls}</h4>
                      <span className="text-xs text-slate-400">· {group.rows.length} student{group.rows.length === 1 ? '' : 's'}</span>
                    </div>
                    {top3.length ? (
                      <div className="mt-3 grid gap-3 sm:grid-cols-3">
                        {top3.map((r) => (
                          <div key={r.student_id} className={`rounded-xl border p-3 ${r.position === 1 ? 'border-amber-300 bg-amber-50' : r.position === 2 ? 'border-slate-300 bg-slate-50' : 'border-orange-300 bg-orange-50'}`}>
                            <p className="text-center text-2xl" aria-hidden="true">{medalByPosition[r.position] || ordinal(r.position)}</p>
                            <p className="mt-1 truncate text-center text-sm font-bold text-slate-800" title={r.name}>{r.name}</p>
                            <p className="mt-1 flex items-center justify-center gap-1.5 text-xs">
                              <span className="font-mono font-semibold text-slate-600">{r.avg.toFixed(0)}%</span>
                              <span className={`badge ${GRADE_CLASSES[gradeForScale(groupScale, r.avg, '').cls]}`}>{gradeForScale(groupScale, r.avg, '').grade}</span>
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    <table className="mt-3 w-full text-left text-sm">
                      <thead className="text-xs uppercase tracking-wide text-slate-400">
                        <tr>
                          <th className="py-1 pr-2">Pos</th>
                          <th className="py-1 pr-2">Student</th>
                          <th className="py-1 pr-2 text-right">Average</th>
                          <th className="py-1 text-center">Grade</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                        {group.rows.map((r) => (
                          <tr key={r.student_id}>
                            <td className="py-1.5 pr-2 font-semibold text-slate-500">
                              {medalByPosition[r.position] || ordinal(r.position)}
                            </td>
                            <td className="py-1.5 pr-2 font-semibold text-slate-700">{r.name}</td>
                            <td className="py-1.5 pr-2 text-right font-bold text-slate-700">{r.avg.toFixed(0)}%</td>
                            <td className="py-1.5 text-center">
                              <span className={`badge ${GRADE_CLASSES[gradeForScale(groupScale, r.avg, '').cls]}`}>{gradeForScale(groupScale, r.avg, '').grade}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              });
            })()}{rankData.subjects.length ? (
              <div className="mt-4">
                <h4 className="text-sm font-bold text-slate-800">Subject leaderboards</h4>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {rankData.subjects.map((sub) => (
                    <div key={sub.subject} className="rounded-xl border border-slate-100 p-3">
                      <p className="text-xs font-bold uppercase tracking-wide text-slate-400">{sub.subject}</p>
                      <table className="mt-2 w-full text-left text-sm">
                        <thead className="text-xs text-slate-400">
                          <tr>
                            <th className="py-1 pr-2">Pos</th>
                            <th className="py-1 pr-2">Student</th>
                            <th className="py-1 text-right">Marks</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                          {sub.rows.slice(0, 8).map((r) => (
                            <tr key={r.student_id}>
                              <td className="py-1 pr-2 font-semibold text-slate-500">
                                {r.position === 1 ? '🥇' : r.position === 2 ? '🥈' : r.position === 3 ? '🥉' : ordinal(r.position)}
                              </td>
                              <td className="truncate py-1 pr-2 font-medium text-slate-700" title={r.name}>{r.name}</td>
                              <td className="py-1 text-right font-bold text-slate-700">{r.marks.toFixed(0)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <Alert tone="info">No results recorded for this exam yet.</Alert>
        )}
      </Modal>

      <Modal
        open={!!reportExam}
        onClose={() => setReportExam(null)}
        title={reportExam ? `Report Cards - ${reportExam.name}` : 'Report Cards'}
        size="xl"
        footer={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={reportBatchBusy} onClick={batchPrintReports} disabled={reportStudentsLoading || !reportStudentList.length}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print {reportClassFilter ? reportClassFilter : 'all'}
            </Button>
            <Button onClick={printReport} disabled={!reportHtml}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print current
            </Button>
            <Button variant="secondary" onClick={() => setReportExam(null)}>
              Close
            </Button>
          </div>
        }
      >
        {reportStudentsLoading ? <Spinner label="Loading admitted students..." /> : null}
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="Class filter (bulk print)"
            value={reportClassFilter}
            onChange={(e) => {
              setReportClassFilter(e.target.value);
              setReportStudentId('');
              setReportHtml('');
            }}
          >
            <option value="">All classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </Select>
          <Select
            label="Student"
            value={reportStudentId}
            disabled={reportStudentsLoading}
            onChange={(e) => {
              setReportStudentId(e.target.value);
              setReportHtml('');
            }}
          >
            <option value="">
              {reportStudentsLoading
                ? 'Loading students...'
                : reportStudentList.length
                  ? 'Select student...'
                  : 'No admitted students found'}
            </option>
            {reportStudentList.map((s) => (
              <option key={s.student_id} value={s.student_id}>
                {buildStudentName(s.first_name, s.middle_name, s.last_name)} · {s.class_applying}
              </option>
            ))}
          </Select>
          <div className="flex items-end">
            <Button onClick={previewReport} loading={reportBusy} disabled={reportStudentsLoading || !reportStudentId} className="w-full">
              Preview report card
            </Button>
          </div>
        </div>
        <fieldset className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <legend className="px-1 text-sm font-semibold text-slate-700">Report card fields {reportClassFilter ? `for ${reportClassFilter}` : 'for all classes'}</legend>
          <p className="mb-3 text-xs text-slate-500">
            Choose which details appear when previewing or printing {reportClassFilter ? `${reportClassFilter} report cards` : 'report cards'}. A class-specific choice overrides the all-classes choice.
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {[
              ['dateOfBirth', 'Date of birth'],
              ['position', 'Position'],
              ['overallGrade', 'Overall grade'],
            ].map(([field, label]) => (
              <label key={field} className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={reportFieldOptions[field]}
                  onChange={(event) => setReportFieldOption(field, event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {reportHtml ? (
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
            <iframe title="Report preview" srcDoc={reportHtml} className="h-[65vh] w-full bg-white" />
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center text-sm text-slate-400">
            Select a student and preview their report card. Bulk-print sends every student in the filter to the printer.
          </div>
        )}
      </Modal>

      <Modal
        open={transcriptOpen}
        onClose={() => setTranscriptOpen(false)}
        title="Academic Transcripts"
        size="xl"
        footer={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={transcriptBatchBusy} onClick={batchPrintTranscripts} disabled={!transcriptStudentList.length}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print {transcriptClassFilter ? transcriptClassFilter : 'all'}
            </Button>
            <Button onClick={printTranscript} disabled={!transcriptHtml}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print current
            </Button>
            <Button variant="secondary" onClick={() => setTranscriptOpen(false)}>
              Close
            </Button>
          </div>
        }
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="Class filter (bulk print)"
            value={transcriptClassFilter}
            onChange={(e) => {
              setTranscriptClassFilter(e.target.value);
              setTranscriptStudentId('');
              setTranscriptHtml('');
            }}
          >
            <option value="">All classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </Select>
          <Select
            label="Student"
            value={transcriptStudentId}
            onChange={(e) => {
              setTranscriptStudentId(e.target.value);
              setTranscriptHtml('');
            }}
          >
            <option value="">Select student...</option>
            {transcriptStudentList.map((s) => (
              <option key={s.student_id} value={s.student_id}>
                {buildStudentName(s.first_name, s.middle_name, s.last_name)} · {s.class_applying}
              </option>
            ))}
          </Select>
          <div className="flex items-end">
            <Button onClick={previewTranscript} loading={transcriptBusy} className="w-full">
              Preview transcript
            </Button>
          </div>
        </div>
        {transcriptHtml ? (
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
            <iframe title="Transcript preview" srcDoc={transcriptHtml} className="h-[65vh] w-full bg-white" />
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center text-sm text-slate-400">
            Transcripts compile all exam sessions on record for the selected student.
          </div>
        )}
      </Modal>

    </div>
  );
}
