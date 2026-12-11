import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { ProtectedRoute, RoleRoute, PublicOnlyRoute } from './components/guards';
import { PublicLayout } from './layout/PublicLayout';
import { DashboardLayout } from './layout/DashboardLayout';
import { Spinner } from './components/ui';
import { roleBasePath } from './lib/nav';
import { routeLoader } from './lib/routePrefetch';
import Landing from './pages/public/Landing';
import Login from './pages/public/Login';
import NotFound from './pages/NotFound';

const Register = lazy(routeLoader('/register'));
const ForgotPassword = lazy(routeLoader('/forgot-password'));
const Apply = lazy(routeLoader('/apply'));
const VerifyReceipt = lazy(routeLoader('/verify-receipt'));
const SchoolOnboarding = lazy(routeLoader('/school-onboarding'));

const StudentHome = lazy(routeLoader('/dashboard'));
const StudentFees = lazy(routeLoader('/dashboard/fees'));
const StudentResults = lazy(routeLoader('/dashboard/results'));
const StudentAttendance = lazy(routeLoader('/dashboard/attendance'));
const StudentTimetable = lazy(routeLoader('/dashboard/timetable'));
const StudentAssessments = lazy(routeLoader('/dashboard/assessments'));
const StudentAnnouncements = lazy(routeLoader('/dashboard/announcements'));
const StudentProfile = lazy(routeLoader('/dashboard/profile'));

const ParentHome = lazy(routeLoader('/parent'));
const ParentWards = lazy(routeLoader('/parent/wards'));
const ParentFees = lazy(routeLoader('/parent/fees'));
const ParentAnnouncements = lazy(routeLoader('/parent/announcements'));
const ParentProfile = lazy(routeLoader('/parent/profile'));

const AdminHome = lazy(routeLoader('/admin'));
const AdminStudents = lazy(routeLoader('/admin/students'));
const AdminParents = lazy(routeLoader('/admin/parents'));
const AdminClasses = lazy(routeLoader('/admin/classes'));
const AdminSubjects = lazy(routeLoader('/admin/subjects'));
const AdminTeachers = lazy(routeLoader('/admin/teachers'));
const AdminAccountants = lazy(routeLoader('/admin/accountants'));
const AdminExaminers = lazy(routeLoader('/admin/examiners'));
const AdminPayslips = lazy(routeLoader('/admin/payslips'));
const AdminAnnouncements = lazy(routeLoader('/admin/announcements'));
const AdminAttendance = lazy(routeLoader('/admin/attendance'));
const AdminTimetable = lazy(routeLoader('/admin/timetable'));
const AdminExams = lazy(routeLoader('/admin/exams'));
const AdminAssessments = lazy(routeLoader('/admin/assessments'));
const AdminGrading = lazy(routeLoader('/admin/grading'));
const AdminFees = lazy(routeLoader('/admin/fees'));
const AdminTransport = lazy(routeLoader('/admin/transport'));
const AdminIncomeExpenses = lazy(routeLoader('/admin/income-expenses'));
const AdminActivityLog = lazy(routeLoader('/admin/activity-log'));
const AdminSmsMonitor = lazy(routeLoader('/admin/sms-monitoring'));
const AdminBackupRestore = lazy(routeLoader('/admin/backup'));
const AdminSettings = lazy(routeLoader('/admin/settings'));

const TeacherHome = lazy(routeLoader('/teacher'));
const TeacherStudents = lazy(routeLoader('/teacher/students'));
const TeacherAttendance = lazy(routeLoader('/teacher/attendance'));
const TeacherTimetable = lazy(routeLoader('/teacher/timetable'));
const TeacherExams = lazy(routeLoader('/teacher/exams'));
const TeacherAssessments = lazy(routeLoader('/teacher/assessments'));

const AccountantHome = lazy(routeLoader('/accountant'));
const AccountantCollect = lazy(routeLoader('/accountant/collect'));
const AccountantReceipts = lazy(routeLoader('/accountant/receipts'));
const AccountantDebtors = lazy(routeLoader('/accountant/debtors'));

const ExaminerHome = lazy(routeLoader('/examiner'));
const ExaminerExams = lazy(routeLoader('/examiner/exams'));
const ExaminerGrading = lazy(routeLoader('/examiner/grading'));
const ExaminerSubjects = lazy(routeLoader('/examiner/subjects'));
const ExaminerClasses = lazy(routeLoader('/examiner/classes'));
const ExaminerStudents = lazy(routeLoader('/examiner/students'));

const SuperAdminHome = lazy(routeLoader('/superadmin'));
const SuperAdminSchools = lazy(routeLoader('/superadmin/schools'));
const SuperAdminApplications = lazy(routeLoader('/superadmin/applications'));
const SuperAdminSupportReports = lazy(routeLoader('/superadmin/support-reports'));
const SuperAdminActivityLog = lazy(routeLoader('/superadmin/activity-log'));

const ProfilePage = lazy(routeLoader('/admin/profile'));

function RouteFallback() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center">
      <Spinner label="Loading page..." />
    </div>
  );
}

function HomeRedirect() {
  const { user, profile } = useAuth();
  if (!user) return <Navigate to="/" replace />;
  return <Navigate to={roleBasePath(profile?.role)} replace />;
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Landing />} />
        <Route
          path="/login"
          element={
            <PublicOnlyRoute>
              <Login />
            </PublicOnlyRoute>
          }
        />
        <Route
          path="/register"
          element={
            <PublicOnlyRoute>
              <Register />
            </PublicOnlyRoute>
          }
        />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/apply" element={<Apply />} />
        <Route path="/verify-receipt" element={<VerifyReceipt />} />
        <Route path="/school-onboarding" element={<SchoolOnboarding />} />
      </Route>

      <Route element={<ProtectedRoute />}>
        <Route element={<DashboardLayout />}>
          <Route path="/dashboard" element={<RoleRoute roles={['student']}><StudentHome /></RoleRoute>} />
          <Route path="/dashboard/fees" element={<RoleRoute roles={['student']}><StudentFees /></RoleRoute>} />
          <Route path="/dashboard/results" element={<RoleRoute roles={['student']}><StudentResults /></RoleRoute>} />
          <Route path="/dashboard/attendance" element={<RoleRoute roles={['student']}><StudentAttendance /></RoleRoute>} />
          <Route path="/dashboard/timetable" element={<RoleRoute roles={['student']}><StudentTimetable /></RoleRoute>} />
          <Route path="/dashboard/assessments" element={<RoleRoute roles={['student']}><StudentAssessments /></RoleRoute>} />
          <Route path="/dashboard/announcements" element={<RoleRoute roles={['student']}><StudentAnnouncements /></RoleRoute>} />
          <Route path="/dashboard/profile" element={<RoleRoute roles={['student']}><StudentProfile /></RoleRoute>} />

          <Route path="/parent" element={<RoleRoute roles={['parent']}><ParentHome /></RoleRoute>} />
          <Route path="/parent/wards" element={<RoleRoute roles={['parent']}><ParentWards /></RoleRoute>} />
          <Route path="/parent/fees" element={<RoleRoute roles={['parent']}><ParentFees /></RoleRoute>} />
          <Route path="/parent/announcements" element={<RoleRoute roles={['parent']}><ParentAnnouncements /></RoleRoute>} />
          <Route path="/parent/profile" element={<RoleRoute roles={['parent']}><ParentProfile /></RoleRoute>} />

          <Route path="/admin" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminHome /></RoleRoute>} />
          <Route path="/admin/students" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminStudents /></RoleRoute>} />
          <Route path="/admin/parents" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminParents /></RoleRoute>} />
          <Route path="/admin/classes" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminClasses /></RoleRoute>} />
          <Route path="/admin/subjects" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminSubjects /></RoleRoute>} />
          <Route path="/admin/teachers" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminTeachers /></RoleRoute>} />
          <Route path="/admin/accountants" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminAccountants /></RoleRoute>} />
          <Route path="/admin/examiners" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminExaminers /></RoleRoute>} />
          <Route path="/admin/payslips" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminPayslips /></RoleRoute>} />
          <Route path="/admin/announcements" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminAnnouncements /></RoleRoute>} />
          <Route path="/admin/attendance" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminAttendance /></RoleRoute>} />
          <Route path="/admin/timetable" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminTimetable /></RoleRoute>} />
          <Route path="/admin/exams" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminExams /></RoleRoute>} />
          <Route path="/admin/assessments" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminAssessments /></RoleRoute>} />
          <Route path="/admin/grading" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminGrading /></RoleRoute>} />
          <Route path="/admin/fees" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminFees /></RoleRoute>} />
          <Route path="/admin/transport" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminTransport /></RoleRoute>} />
          <Route path="/admin/income-expenses" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminIncomeExpenses /></RoleRoute>} />
          <Route path="/admin/activity-log" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminActivityLog /></RoleRoute>} />
          <Route path="/admin/sms-monitoring" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminSmsMonitor /></RoleRoute>} />
          <Route path="/admin/backup" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminBackupRestore /></RoleRoute>} />
          <Route path="/admin/settings" element={<RoleRoute roles={['admin', 'sub_admin']}><AdminSettings /></RoleRoute>} />
          <Route path="/admin/profile" element={<RoleRoute roles={['admin', 'sub_admin']}><ProfilePage /></RoleRoute>} />

          <Route path="/teacher" element={<RoleRoute roles={['teacher']}><TeacherHome /></RoleRoute>} />
          <Route path="/teacher/students" element={<RoleRoute roles={['teacher']}><TeacherStudents /></RoleRoute>} />
          <Route path="/teacher/attendance" element={<RoleRoute roles={['teacher']}><TeacherAttendance /></RoleRoute>} />
          <Route path="/teacher/timetable" element={<RoleRoute roles={['teacher']}><TeacherTimetable /></RoleRoute>} />
          <Route path="/teacher/exams" element={<RoleRoute roles={['teacher']}><TeacherExams /></RoleRoute>} />
          <Route path="/teacher/assessments" element={<RoleRoute roles={['teacher']}><TeacherAssessments /></RoleRoute>} />
          <Route path="/teacher/profile" element={<RoleRoute roles={['teacher']}><ProfilePage /></RoleRoute>} />

          <Route path="/accountant" element={<RoleRoute roles={['accountant']}><AccountantHome /></RoleRoute>} />
          <Route path="/accountant/collect" element={<RoleRoute roles={['accountant']}><AccountantCollect /></RoleRoute>} />
          <Route path="/accountant/receipts" element={<RoleRoute roles={['accountant']}><AccountantReceipts /></RoleRoute>} />
          <Route path="/accountant/debtors" element={<RoleRoute roles={['accountant']}><AccountantDebtors /></RoleRoute>} />
          <Route path="/accountant/profile" element={<RoleRoute roles={['accountant']}><ProfilePage /></RoleRoute>} />

          <Route path="/examiner" element={<RoleRoute roles={['examiner']}><ExaminerHome /></RoleRoute>} />
          <Route path="/examiner/exams" element={<RoleRoute roles={['examiner']}><ExaminerExams /></RoleRoute>} />
          <Route path="/examiner/grading" element={<RoleRoute roles={['examiner']}><ExaminerGrading /></RoleRoute>} />
          <Route path="/examiner/subjects" element={<RoleRoute roles={['examiner']}><ExaminerSubjects /></RoleRoute>} />
          <Route path="/examiner/classes" element={<RoleRoute roles={['examiner']}><ExaminerClasses /></RoleRoute>} />
          <Route path="/examiner/students" element={<RoleRoute roles={['examiner']}><ExaminerStudents /></RoleRoute>} />
          <Route path="/examiner/profile" element={<RoleRoute roles={['examiner']}><ProfilePage /></RoleRoute>} />

          <Route path="/superadmin" element={<RoleRoute roles={['super_admin']}><SuperAdminHome /></RoleRoute>} />
          <Route path="/superadmin/schools" element={<RoleRoute roles={['super_admin']}><SuperAdminSchools /></RoleRoute>} />
          <Route path="/superadmin/applications" element={<RoleRoute roles={['super_admin']}><SuperAdminApplications /></RoleRoute>} />
          <Route path="/superadmin/support-reports" element={<RoleRoute roles={['super_admin']}><SuperAdminSupportReports /></RoleRoute>} />
          <Route path="/superadmin/activity-log" element={<RoleRoute roles={['super_admin']}><SuperAdminActivityLog /></RoleRoute>} />
          <Route path="/superadmin/profile" element={<RoleRoute roles={['super_admin']}><ProfilePage /></RoleRoute>} />
        </Route>
      </Route>

      <Route path="/home" element={<HomeRedirect />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
  );
}
