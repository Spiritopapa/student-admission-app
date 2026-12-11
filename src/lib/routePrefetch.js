// One loader per route. React.lazy and sidebar prefetch share these so a
// hovered or idle-loaded page is already in the module cache on click.
const loaders = {
  '/register': () => import('../pages/public/Register'),
  '/forgot-password': () => import('../pages/public/ForgotPassword'),
  '/apply': () => import('../pages/public/Apply'),
  '/verify-receipt': () => import('../pages/public/VerifyReceipt'),
  '/school-onboarding': () => import('../pages/public/SchoolOnboarding'),

  '/dashboard': () => import('../pages/student/StudentHome'),
  '/dashboard/fees': () => import('../pages/student/StudentFees'),
  '/dashboard/results': () => import('../pages/student/StudentResults'),
  '/dashboard/attendance': () => import('../pages/student/StudentAttendance'),
  '/dashboard/timetable': () => import('../pages/student/StudentTimetable'),
  '/dashboard/assessments': () => import('../pages/student/StudentAssessments'),
  '/dashboard/announcements': () => import('../pages/student/StudentAnnouncements'),
  '/dashboard/profile': () => import('../pages/student/StudentProfile'),

  '/parent': () => import('../pages/parent/ParentHome'),
  '/parent/wards': () => import('../pages/parent/ParentWards'),
  '/parent/fees': () => import('../pages/parent/ParentFees'),
  '/parent/announcements': () => import('../pages/parent/ParentAnnouncements'),
  '/parent/profile': () => import('../pages/parent/ParentProfile'),

  '/admin': () => import('../pages/admin/AdminHome'),
  '/admin/students': () => import('../pages/admin/AdminStudents'),
  '/admin/parents': () => import('../pages/admin/AdminParents'),
  '/admin/classes': () => import('../pages/admin/AdminClasses'),
  '/admin/subjects': () => import('../pages/admin/AdminSubjects'),
  '/admin/teachers': () => import('../pages/admin/AdminTeachers'),
  '/admin/accountants': () => import('../pages/admin/AdminAccountants'),
  '/admin/examiners': () => import('../pages/admin/AdminExaminers'),
  '/admin/payslips': () => import('../pages/admin/AdminPayslips'),
  '/admin/announcements': () => import('../pages/admin/AdminAnnouncements'),
  '/admin/attendance': () => import('../pages/admin/AdminAttendance'),
  '/admin/timetable': () => import('../pages/admin/AdminTimetable'),
  '/admin/exams': () => import('../pages/admin/AdminExams'),
  '/admin/assessments': () => import('../pages/admin/AdminAssessments'),
  '/admin/grading': () => import('../pages/admin/AdminGrading'),
  '/admin/fees': () => import('../pages/admin/AdminFees'),
  '/admin/transport': () => import('../pages/admin/AdminTransport'),
  '/admin/income-expenses': () => import('../pages/admin/AdminIncomeExpenses'),
  '/admin/activity-log': () => import('../pages/admin/AdminActivityLog'),
  '/admin/sms-monitoring': () => import('../pages/admin/AdminSmsMonitor'),
  '/admin/backup': () => import('../pages/admin/AdminBackupRestore'),
  '/admin/settings': () => import('../pages/admin/AdminSettings'),

  '/teacher': () => import('../pages/teacher/TeacherHome'),
  '/teacher/students': () => import('../pages/teacher/TeacherStudents'),
  '/teacher/attendance': () => import('../pages/teacher/TeacherAttendance'),
  '/teacher/timetable': () => import('../pages/teacher/TeacherTimetable'),
  '/teacher/exams': () => import('../pages/teacher/TeacherExams'),
  '/teacher/assessments': () => import('../pages/teacher/TeacherAssessments'),

  '/accountant': () => import('../pages/accountant/AccountantHome'),
  '/accountant/collect': () => import('../pages/accountant/AccountantCollect'),
  '/accountant/receipts': () => import('../pages/accountant/AccountantReceipts'),
  '/accountant/debtors': () => import('../pages/accountant/AccountantDebtors'),

  '/examiner': () => import('../pages/examiner/ExaminerHome'),
  '/examiner/exams': () => import('../pages/admin/AdminExams'),
  '/examiner/grading': () => import('../pages/admin/AdminGrading'),
  '/examiner/subjects': () => import('../pages/admin/AdminSubjects'),
  '/examiner/classes': () => import('../pages/admin/AdminClasses'),
  '/examiner/students': () => import('../pages/admin/AdminStudents'),

  '/superadmin': () => import('../pages/superadmin/SuperAdminHome'),
  '/superadmin/schools': () => import('../pages/superadmin/SuperAdminSchools'),
  '/superadmin/applications': () => import('../pages/superadmin/SuperAdminApplications'),
  '/superadmin/support-reports': () => import('../pages/superadmin/SuperAdminSupportReports'),
  '/superadmin/activity-log': () => import('../pages/superadmin/SuperAdminActivityLog'),
};

const loadProfile = () => import('../pages/shared/ProfilePage');
loaders['/admin/profile'] = loadProfile;
loaders['/teacher/profile'] = loadProfile;
loaders['/accountant/profile'] = loadProfile;
loaders['/examiner/profile'] = loadProfile;
loaders['/superadmin/profile'] = loadProfile;

const started = new Set();

export function routeLoader(path) {
  return loaders[path];
}

export function prefetchRoute(path) {
  const load = loaders[path];
  if (!load || started.has(path)) return;
  started.add(path);
  load().catch(() => {
    started.delete(path);
  });
}
