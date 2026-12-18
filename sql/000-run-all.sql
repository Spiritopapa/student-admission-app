-- ============================================================
--  Student Admission Portal — Complete Schema Runner
--  Run this file in Supabase SQL Editor to execute ALL schema files
--  in the correct dependency order.
-- ============================================================
--  Usage: Copy and paste the entire content into Supabase SQL Editor
--  or run: psql -f 000-run-all.sql
-- ============================================================

-- ============================================================
--  EXECUTION ORDER (files are numbered for clarity):
-- ============================================================
--  001 - Helper Functions (must be first - used by RLS policies)
--  002 - Core Entities (schools, profiles, sub_admins, parent_links)
--  003 - Academic Entities (applications, teachers, accountants, classes, subjects)
--  004 - Exam Entities (exams, exam_results, exam_subjects, exam_student_details)
--  006 - Communication & Attendance (announcements, attendance)
--  007 - Settings & Permissions (settings, sub_admin_activities, modules, sub_admin_modules)
--  008 - Triggers (updated_at, auto-set school_id)
--  009 - Functions (ID generation, check, link, utility functions)
--  010 - Storage & Indexes (storage bucket, global indexes)
-- ============================================================

-- ============================================================
--  TABLE REFERENCE (30 tables total):
-- ============================================================
--  1.  schools               - School registrations
--  2.  profiles              - User profiles with roles
--  3.  sub_admins            - Sub admin records
--  4.  parent_links          - Parent-student relationships
--  5.  applications          - Student applications/admissions
--  6.  teachers              - Teacher records
--  7.  accountants           - Accountant records
--  8.  announcements         - School announcements
--  12. exams                 - Exam schedules
--  13. exam_results          - Student exam scores
--  14. exam_subjects         - Subjects per exam
--  15. exam_student_details  - Student exam details (attitude, remarks)
--  16. classes               - Class definitions
--  17. subjects              - Subject definitions
--  18. settings              - School settings
--  19. attendance            - Student attendance records
--  20. sub_admin_activities  - Sub admin activity logs
--  21. modules               - System modules
--  22. sub_admin_modules     - Sub admin module permissions
--  23. school_modules         - Per-school module lock/unlock
--  24. teacher_classes_subjects - Teacher multiple class-subject assignments
--  25. fee_categories        - Fee categories (Tuition, PTA, etc.)
--  26. class_fees            - Fee structure per class/term
--  27. fees                  - Per-student fee records per term
--  28. payment_transactions  - Individual payment records
--  29. receipts              - Stored receipts with JSONB data
--  30. examiners             - School examination staff
-- ============================================================

-- ============================================================
--  ROLES (8 roles):
-- ============================================================
--  super_admin | admin | sub_admin | teacher | student | parent | accountant | examiner
-- ============================================================

-- ============================================================
--  BEGIN EXECUTION
-- ============================================================

-- Step 1: Helper Functions (RLS dependencies)
\i 001-helper-functions.sql

-- Step 2: Core Entities
\i 002-core-entities.sql

-- Step 3: Academic Entities
\i 003-academic-entities.sql

-- Step 4: Exam Entities
\i 004-exam-entities.sql

-- Step 6: Communication & Attendance
\i 006-communication-attendance.sql

-- Step 7: Settings & Permissions (settings, sub_admin_activities, modules, sub_admin_modules)
\i 007-settings-permissions.sql

-- Step 8: Triggers
\i 008-triggers.sql

-- Step 9: Functions
\i 009-functions.sql

-- Step 10: Storage & Indexes
\i 010-storage-indexes.sql

-- Step 11: School Module Permissions
\i 011-school-modules.sql

-- Step 12: Grading Systems (per-school configurable grading)
\i 013-grading-systems.sql

-- Step 13: Teacher Multi Class-Subject Assignments
\i 014-teacher-class-subjects.sql

-- Step 14: Fees Management Module (broad spectrum fee management with 3-term support)
-- Includes: fee_categories, class_fees, fees, payment_transactions, receipts tables
-- Includes: process_fee_payment (with overpayment carry-forward), carry_forward_balance,
--           promote_student_fees, get_student_fee_summary, apply_overpaid_credit functions
\i 015-fees-management.sql

-- Step 15: Complete Student Deletion (atomic cascade delete for all student-related data)
-- Creates: delete_student_completely() function
-- Deletes from: parent_links, attendance, exam_student_details, exam_results,
--               payment_transactions, receipts, fees, applications, profiles, auth.users
\i 019-delete-student-cascade.sql

-- Step 16: School Name Auto-Fix (creates settings + school_settings for every school)
-- Creates: create_school_settings() trigger function + trg_create_school_settings trigger
--          sync_school_settings_on_update() trigger function + trg_sync_school_settings trigger
-- Backfills: settings and school_settings rows for all existing schools
\i 021-school-name-autofix.sql

-- Step 17: Registration Self-Claim Fix (teacher/accountant login lockout fix)
-- Fixes: link_teacher_to_user / link_accountant_to_user to allow the registering
--        user to SELF-CLAIM their record (previous version only allowed staff).
-- Adds: RLS self-read-by-registration_id policies for unlinked teachers/accountants.
-- Adds: auto_approve_teacher_on_login / auto_approve_accountant_on_login self-heal
--       functions so pre-approved accounts can sign in immediately.
\i 022-registration-self-claim.sql

-- Step 18: Teacher Profile Fields (comprehensive teacher profile data)
-- Adds: photo, personal info, IDs, appointment dates, school info, rank/salary fields
-- Creates: teacher_documents table for file uploads (certificate, appointment letter)
-- Creates: teacher-documents storage bucket
-- Adds: calculate_age function + auto-calculate age trigger
-- Adds: check_staff_id_exists / get_teacher_info_by_staff_id for staff ID login
\i 023-teacher-profile-fields.sql

-- Step 19: Teacher Document Delete Policies (allow teachers to delete old PDF files)
-- Fixes: teacher_documents DELETE RLS policy (teachers can delete their own records)
-- Fixes: storage.objects DELETE policy for teacher-documents bucket
-- Enables: deleteOldTeacherDocuments() in teacher-dashboard.js to remove old files
\i 024-teacher-document-delete-policy.sql

-- Step 20: Module Lock Dashboard Filter (helper function for locked modules)
-- Creates: get_locked_modules_for_school() function
-- Used by: admin-dashboard.js and super-admin.js to filter dashboard data
--          when modules are locked for a school
\i 025-module-lock-dashboard-filter.sql

-- Step 21: Reset School Admin Password (super admin can reset school admin passwords)
-- Creates: reset_school_password() function
-- Used by: super-admin.js to reset a school admin's password to a custom password
--          when the school admin forgets their password
\i 026-reset-school-password.sql

-- Step 22: Accountant Name Lock (prevent accountants from changing their own name)
-- Creates: prevent_accountant_name_change() trigger on accountants table
--          prevent_accountant_profile_name_change() trigger on profiles table
-- Blocks:  Accountants from updating their own full_name after the admin
--          has generated an ID (registration_id) for them.
-- Admins/sub_admins/super_admins can still update accountant names.
\i 027-accountant-name-lock.sql

-- Step 23: School Logo Support (adds logo_url to school_settings and schools)
-- Adds: logo_url column to school_settings and schools tables
-- Used by: super-admin.js to upload school logos when creating schools
--          admin-dashboard.js, admin-exams.js, admin-fees.js, teacher-dashboard.js,
--          accountant-dashboard.js to display logos on sidebars, report cards,
--          receipts, debtors lists, and other documents
\i 028-school-logo.sql

-- Step 24: Additional Teacher Profile Fields (education, bank, and appointment info)
-- Adds: date_assumption_district, date_assumption_present_station, college_attended,
--       shs_attended, salary_level, bank_account_name, bank_account_number,
--       account_branch, home_town, area_of_specialization,
--       professional_qualification, academic_qualification columns to teachers table
-- Used by: teacher-dashboard.js and admin-teachers.js for comprehensive teacher profiles
\i 029-teacher-profile-additional-fields.sql

-- Step 25: Delete Receipts by Class & Date (admin fees module)
-- Creates: delete_receipts_by_class_date() function
-- Used by: admin-fees.js "Delete Receipts" tab to delete receipts for
--          students in a class within a date range, and recalculate
--          the affected fee records' amount_paid and payment_status
\i 030-delete-receipts-by-class-date.sql

-- Step 26: Income & Expenditure Tracking Module
-- Creates: income_expense_categories, income_expenses tables
-- Creates: seed_income_expense_categories(), auto_seed_income_expense_categories(),
--          get_ie_summary(), get_ie_category_breakdown() functions
-- Used by: accountant-dashboard.js and admin-dashboard.js "Income & Expenses"
--          tab for tracking school income and expenses with category
--          management and reports
\i 031-income-expenses.sql

-- Step 27: Income & Expense Module Registration
-- Registers the 'income-expenses' module in the modules table
-- so the Super Admin can lock/unlock it per school via the
-- Module Locks management UI
\i 032-income-expense-module-registration.sql

-- Step 28: Exam Subjects Class-Based Filtering
-- Adds class_name column to exam_subjects so each class can
-- have its own set of subjects for an exam
\i 033-exam-subjects-class-filter.sql

-- Step 29: School & Sub-Admin Self-Claim Fix
-- Fixes: link_school_to_user / link_sub_admin_to_user to allow the
--        registering user to SELF-CLAIM their record (previous version
--        only allowed super_admin for schools / school admin for sub-admins).
-- Adds: RLS self-read-by-registration_id policies for unlinked schools/sub_admins.
-- Adds: auto_approve_school_on_login / auto_approve_sub_admin_on_login self-heal
--       functions so previously unlinked accounts can sign in immediately.
\i 034-school-subadmin-self-claim-fix.sql

-- Step 30: Data Isolation Closure (audit-remediation)
-- Closes remaining public/cross-school leaks discovered in the security audit:
--   - schools table readable by anyone (anon directory leak)
--   - get_ie_summary / get_ie_category_breakdown callable by anon + any school
--   - config RPCs (get_school_grades, get_school_module_status, etc.) callable by anon
--   - get_teacher_info_by_staff_id leaking teacher PII
--   - delete_auth_user callable by anon
--   - auto_approve_* / link_* accepting an arbitrary p_user_id
--   - storage upload/delete scoped to the owning school
-- REQUIRES: auth.js uses get_school_registration_info RPC for school registration.
\i 035-data-isolation-closure.sql

-- Step 31: Receipt Public Verification Lookup (short QR support)
-- Creates: get_receipt_for_verification() SECURITY DEFINER function.
-- Used by: verify-receipt.html to fetch a full receipt by its short
--          receipt_number (the only data now encoded in the printed QR),
--          keeping the QR small/sparse so phone cameras scan it easily.
\i 036-receipt-verification-lookup.sql

-- Step 32: Receipt Secure Verification Tokens (unguessable QR URLs)
-- Adds a random per-receipt verification_token, a BEFORE INSERT trigger
-- so every receipt gets one, and redefines get_receipt_for_verification()
-- to resolve by that token (with legacy receipt_number fallback).
-- The printed QR now encodes ONLY the unguessable token.
\i 037-receipt-verification-token.sql

-- Step 33: Delete a Single Receipt (with payment reversal)
-- Creates: delete_receipt() SECURITY DEFINER function.
-- Used by: admin-fees.js per-student "Delete Receipt" button in the
--          Fees Management (Student Fees) table. Deletes one mistaken
--          receipt + its payment transaction and reverses the fee
--          payment (recalculates amount_paid and payment_status).
\i 038-delete-single-receipt.sql

-- Step 34: Admin Password Reset for Teachers, Accountants & Students
-- Creates: reset_teacher_password() / reset_accountant_password() /
--          reset_student_password() SECURITY DEFINER functions +
--          _admin_reset_user_password() internal helper.
-- Used by: admin-teachers.js, admin-accountants.js and admin-students.js
--          "Password" buttons (see #adminResetPasswordModal) so an
--          admin can reset a forgotten portal password to a custom one.
\i 039-reset-user-passwords.sql

-- Step 35: Multi-Choice Assessments Module
-- Creates: assessment_questions / assessments / assessment_attempts tables,
--          start_assessment_attempt / submit_assessment_attempt SECURITY
--          DEFINER RPCs (server-side randomized snapshots + grading), RLS
--          policies, and registers the 'assessments' module for lock control.
-- Used by: admin-assessments.js, teacher-assessments.js, assessment-taking.js
\i 040-assessments.sql

-- Step 36: Nalo Solutions SMS Gateway Logging
-- Creates: sms_logs table (audit trail for fee-payment SMS notifications)
--          with per-school RLS policies (staff manage, staff view).
-- Used by: js/modules/sms-gateway.js which sends a parent SMS the moment a
--          fee payment is recorded via the /api/send-sms Vercel function.
\i 041-sms-gateway.sql

-- Step 37: Forgot Password (SMS OTP via Nalo)
-- Creates: profiles.phone (canonical mobile per user, backfilled),
--          password_reset_otps table, and the public RPCs
--          lookup_forgot_password_account / request_forgot_password_otp /
--          verify_forgot_password_otp (granted to anon) so logged-out users
--          can reset their password via an SMS OTP sent through /api/send-sms.
-- Used by: js/modules/forgot-password.js (sign-in page modal).
\i 042-forgot-password.sql

-- Step 38: SMS Monitoring Module
-- Registers the 'sms-monitoring' module in the modules table so the
-- Super Admin can lock/unlock it per school via the Module Locks UI.
-- The module is read-only monitoring over the existing sms_logs table
-- (created in step 36), so no new tables are required.
-- Used by: js/modules/admin-sms-monitor.js (admin sidebar tab).
\i 043-sms-monitoring-module.sql

-- Step 39: School Onboarding & Initials-Based School ID
-- Adds: schools.admin_name / school_type / student_population /
--       location columns. Rewrites generate_school_id(TEXT) so the
--       school registration ID carries the school name initials
--       (SCH-<INIT>-NNNN). Adds save_school_onboarding_info() anon-safe
--       RPC used by the school-admin registration wizard to persist the
--       admin name / school type / location / population / email / mobile
--       (for password change) before the account is created.
-- Used by: js/modules/super-admin.js (generate school ID with name) and
--          js/modules/auth.js (multi-stage school registration wizard).
\i 044-school-onboarding.sql

-- Step 40: Per-School Receipt Numbers
-- Rewrites generate_receipt_number() so each school's receipts use a
-- unique series built from the school name initials
-- (e.g. "Sunshine International School" -> RCP-SIN-000001).
-- Also redefines process_fee_payment() to pass school_id so receipts
-- are scoped per school while the receipt_number column stays globally unique.
\i 045-per-school-receipts.sql

-- Step 41: Per-School Teacher & Accountant IDs
-- Rewrites generate_teacher_id() / generate_accountant_id() so each
-- school's teacher/accountant IDs carry the school name initials
-- (e.g. Sunshine International School -> TCH-SIN-0001 / ACC-SIN-0001)
-- while the registration_id column stays globally unique.
\i 046-per-school-staff-ids.sql

-- Step 42: Login / Forgot-Password ID format resolution
-- The per-school initials ID formats (SCH-SIS-0001 / TCH-SIN-0001 /
-- ACC-SIN-0001) were introduced in steps 39 & 41, but the sign-in and
-- password-reset resolvers still only matched the old SCH-0001 patterns,
-- so a brand-new-format admin/teacher/accountant ID returned HTTP 400
-- "Invalid login credentials". Re-defines _fp_resolve_login_user() so
-- the forgot-password flow accepts both formats. (js/modules/auth.js is
-- updated separately with the matching browser-side rule.)
\i 047-login-id-format-resolution.sql

-- Step 43: Complete Teacher & Accountant Deletion
-- Creates: delete_teacher_completely() / delete_accountant_completely()
-- Each atomically removes the staff record, child rows, the linked
-- profile AND the auth.users account (staff can no longer sign in).
-- Mirrors the student cascade (delete_student_completely) for staff.
-- Used by: js/modules/admin-teachers.js (deleteTeacher) and
--          js/modules/admin-accountants.js (deleteAccountant).
\i 048-delete-staff-completely.sql

-- Step 44: School Onboarding Persistence Fix
-- Re-defines save_school_onboarding_info() so the school's own linked admin
-- can re-persist the stage-3 onboarding details (admin name, school type,
-- location, population, email, mobile) even after the account exists, and
-- idempotently ensures the onboarding columns exist on the live DB.
-- Used by: js/modules/auth.js — the school registration wizard now re-saves
--          the onboarding info at the final "Register as School" submit, so
--          every school's provided info appears on the Super Admin dashboard.
\i 049-school-onboarding-persistence-fix.sql

-- Step 45: Staff Type (Teaching / Non-Teaching)
-- Adds: teachers.staff_type column so the admin Staff module can classify
--       staff members as 'teaching' or 'non_teaching'. Class/subject
--       assignment fields in the admin staff forms are shown for teaching
--       staff and dropped for non-teaching staff.
-- Used by: js/modules/admin-teachers.js (admin Staff Module) — the ID
--          generation flow and the Add/Edit staff form.
\i 050-teacher-staff-type.sql

-- Step 46: Staff Activity Log
-- Creates: staff_activities table (with RLS) so school admins can open a
--          'Activity' button for each teacher & accountant and audit
--          login/logout, fee payments, income/expenditure, debtors list
--          generation, password changes, reprints, profile updates, exam
--          marks entry, attendance marking and assessment activity.
-- Used by: js/modules/utils.js (logStaffActivity), js/modules/admin-teachers.js
--          (viewTeacherActivities) and js/modules/admin-accountants.js
--          (viewAccountantActivities).
\i 051-staff-activity-log.sql

\i 052-attendance-present-absent-only.sql

-- Step 47: Clear Activity Logs (RLS DELETE policies)
-- Adds DELETE policies on staff_activities (teacher/accountant logs) and
-- sub_admin_activities so the 'Clear All Logs' button in the activity-log
-- modals can delete every log row for one user. Mirrors the existing SELECT
-- policies (super admin / school admin / the user themself). Safe to re-run.
-- Used by: js/modules/admin-teachers.js (clearStaffActivityLog),
--          js/modules/admin-accountants.js (shared clearStaffActivityLog),
--          js/modules/super-admin.js (clearSubAdminActivityLog).
\i 053-clear-activity-logs.sql

-- Step 48: Per-School SMS Enable/Disable
-- Adds: schools.sms_enabled column (default true), the
--       is_school_sms_enabled() SECURITY DEFINER RPC, and hardens
--       request_forgot_password_otp() so an OTP is never generated
--       for an account whose school has SMS disabled.
-- Used by: js/modules/super-admin.js (Enable/Disable SMS button and
--          "SMS" column in the Schools table) and enforced by
--          js/modules/sms-gateway.js (fee-payment SMS),
--          js/modules/admin-fees.js (bulk fee reminders),
--          js/modules/admin-sms-monitor.js (resend) and
--          js/modules/forgot-password.js (OTP).
\i 055-school-sms-toggle.sql

-- Step 49: Admin Assistance Phone in Every SMS
-- Adds: _fp_get_assistance_phone() — resolves the school administrator's
--       mobile for every role (staff / student / parent) — and extends
--       request_forgot_password_otp() so the password-reset OTP SMS can
--       close with "For any assistance, call …".
-- Used by: js/modules/sms-gateway.js (fee-payment SMS),
--          js/modules/admin-fees.js (bulk fee reminders) and
--          js/modules/forgot-password.js (OTP).
\i 056-sms-admin-assistance.sql

-- Step 50: Admin & Accountant Photos (with Frame)
-- Adds: schools.admin_photo_url, accountants.photo_url and the
--       public `staff-photos` storage bucket. The registration forms
--       apply a decorative frame to the selected picture (canvas) then
--       upload the FRAMED image and store its URL in these columns so it
--       shows in the sidebar avatar.
-- Used by: js/modules/auth.js (school + accountant registration),
--          js/modules/admin-students.js and js/modules/accountant-dashboard.js
--          (sidebar avatar display).
\i 057-admin-accountant-photos.sql
-- Step 51: School Registration Lookup — Always Return the School Name
-- Drops + recreates get_school_registration_info() so the school-admin
-- registration wizard reliably auto-shows the school name in Step 2
-- (the earlier 034 build only returned the school_id, breaking the
--  "we found your school" display). Returns id + name + registration_id.
-- Used by: js/modules/auth.js (schoolWizardGoNext).
\i 058-school-registration-lookup.sql

-- Step 52: Bug Reports & Suggestions
-- Adds: support_reports table + RLS + submit_support_report() SECURITY
--       DEFINER RPC. Any signed-in user can report a bug or send a
--       suggestion; the Super Admin views these on the Super Admin
--       dashboard (Bugs & Suggestions page).
-- Used by: js/modules/support-reports.js (submission modal),
--          js/modules/super-admin.js (dashboard review page).
\i 059-support-reports.sql

-- Step 53: School Onboarding Applications
-- Adds: school_applications table + RLS + submit_school_application()
--       SECURITY DEFINER RPC (granted to anon for the public page).
--       Prospective schools apply from school-onboarding.html and the
--       Super Admin reviews/approves/rejects them on the dashboard.
-- Used by: school-onboarding.html (submission),
--          js/modules/super-admin.js (dashboard review page).
\i 060-school-applications.sql

-- Step 54: Admission Items (Additional Fees) & Admin Settings Module
-- Creates: admission_items table (per-school additional fee items with a
--          default amount), adds fees.fee_breakdown JSONB snapshot so each
--          admitted student keeps an itemized term-fee breakdown, and
--          registers the 'settings' module for lock/unlock control.
-- Used by: js/modules/admin-settings.js (Settings module), the Admit Student
--          form in js/modules/admin-students.js, and the auto-generated
--          student admission form (openPrintWindow).
\i 061-admission-settings.sql

-- Step 55: Password-Reset OTP Monthly Limit
-- Hardens request_forgot_password_otp() so every user gets at most
-- 3 password-reset SMS OTPs in any rolling 30-day window. When the
-- allowance is exhausted the RPC returns otp_limit_exceeded = true
-- and js/modules/forgot-password.js shows a popup telling the user
-- to contact the developer for a password reset.
\i 062-reset-otp-monthly-limit.sql

-- Step 56: Student Transport System Module
-- Creates: transport_routes (bus destinations with their own fee),
--          transport_enrollments (selected students who ride the bus),
--          transport_fee_payments (daily transport fee collection),
--          and registers the 'transport' module for lock/unlock control.
-- Used by: js/modules/admin-transport.js (admin dashboard — daily
--          collection sheet grouped by destination, route & fee CRUD,
--          student enrollment, payments history & reports).
\i 063-student-transport.sql

-- Step 57: Transport Fees Collector Staff Flag
-- Adds teachers.is_transport_collector so the admin can flag selected
-- staff as responsible for transport fee collection when generating
-- their staff ID. Flagged staff get the Transport module (manage mode)
-- on their dashboard; the accountant gets view + print.
-- Used by: js/modules/transport-shared.js, js/modules/admin-teachers.js,
--          index.html (staff forms), teacher-dashboard.js / accountant-dashboard.js.
\i 064-transport-staff-collector.sql

-- Step 58: Transport Payment Delete Restriction
-- Restricts DELETION of transport_fee_payments to the school Admin /
-- Sub-Admins / Super Admin only. Transport Fees Collectors may still
-- ADD collections (mark students PAID) and the Accountant may view,
-- but neither role can delete / undo a recorded student collection.
-- Used by: sql/063's transport_fee_payments policy replacement
--          (enforced server-side for the transport workspace in
--          js/modules/transport-shared.js and admin-transport.js).
\i 065-transport-payment-delete-restrict.sql

-- Step 59: One Student = One Bus Destination
-- A student may ride only ONE bus destination at a time. Adds a partial
-- UNIQUE index on transport_enrollments(student_id) WHERE is_active so the
-- database itself rejects adding a student to a second destination (they
-- must first be removed from their current one). De-duplicates any legacy
-- data and the Enroll Students UI disables already-assigned students.
-- Used by: js/modules/admin-transport.js (Enroll Students tab).
\i 066-transport-one-route-per-student.sql

-- Step 60: Payment Date Selector for Fee Payments
-- Adds an optional p_payment_date parameter to process_fee_payment()
-- so admins/accountants can record a fee payment under the date it was
-- actually received (e.g. backdated cash receipts) instead of always
-- stamping now(). When omitted, now() is used (previous behaviour) and
-- the payment_transactions.payment_date, receipts.receipt_date and
-- fees.last_payment_date all receive the selected date.
-- Used by: js/modules/admin-fees.js (Fees Management → Record Payment)
--          and js/modules/accountant-dashboard.js (Fees Management).
\i 067-payment-date-selector.sql

-- Step 61: Transport Collector Route Assignments
-- Lets the Admin assign specific bus destinations to specific Transport
-- Fees Collection staff. Flagged staff then only see / handle the
-- destination(s) they were assigned to (enforced in
-- js/modules/transport-shared.js manage mode and configured via the
-- Transport → Collector Destinations tab in js/modules/admin-transport.js).
\i 068-transport-collector-assignments.sql

-- Step 62: Canonical Class Subjects
-- Adds public.class_subjects as the single source of truth mapping each
-- class to its subjects. The Admin Subjects page lets admins assign
-- subjects to a selected class, and the teacher dashboard / exam module
-- reads that mapping so each teacher sees exactly the subjects the admin
-- configured for the filtered class (e.g. English & Maths for JHS 1,
-- Science for JHS 2). Backfills from teacher_classes_subjects and
-- exam_subjects so existing data is preserved.
-- Used by: js/modules/admin-subjects.js (Assign Subjects to Classes),
--          js/modules/admin-teachers.js (per-class subject pickers),
--          js/modules/admin-exams.js (scoped exam subject selector),
--          js/modules/teacher-dashboard.js (class-scoped exam subjects).
\i 069-class-subjects-canonical.sql

-- Step 63: Settings Module Lockable
-- Flips public.modules.is_core to false for the 'settings' module so the
-- Super Admin can lock/unlock it per school (the Lock button is disabled
-- for core modules). When 'settings' (or 'fees') is locked, the Settings
-- page AND the Settings-fed "Term Fees (Class Fee + Additional Items)"
-- block on the Admit Student form are hidden for that school, and no fee
-- records are created on admission.
-- Used by: js/app.js (filterAdminSidebarByLockedModules),
--          js/modules/admin-students.js (admit form fee charges),
--          js/modules/super-admin.js (module lock manager).
\i 070-settings-module-lock.sql

-- Step 64: Backup & Restore Module Registration
-- Registers the 'backup' module (Backup & Restore admin page) as a
-- non-core module so the Super Admin can lock/unlock it per school like
-- every other module. When locked, js/app.js hides the sidebar item and
-- the page-admin-backup section for that school. Backup & Restore is a
-- standalone admin page that nothing else references, so no other
-- dependent UI exists to hide elsewhere.
-- Used by: js/app.js (filterAdminSidebarByLockedModules),
--          js/modules/super-admin.js (module lock manager),
--          js/modules/backup-restore.js (the page itself).
\i 071-backup-module.sql

-- Step 65: Attendance Event Days
-- Adds public.attendance_event_days so a school admin can mark a date as an
-- event day (Holiday or Manual / Special day). The row is a pure indicator:
-- it is highlighted in the attendance Daily mode, 30-day grid headers and
-- report Daily views, but never creates or blocks attendance records.
-- Used by: js/modules/admin-attendance.js (manage + show),
--          js/modules/teacher-dashboard.js (show),
--          js/modules/attendance-report.js (show).
\i 072-attendance-event-days.sql

-- Step 66: Supabase Storage Buckets & RLS
-- Creates the public file buckets used by the React app: student-photos,
-- applications, school-logos and documents, plus the upload/read
-- storage.object RLS policies. Without these, student photo uploads fail
-- ("Bucket not found") and photos cannot be stored or displayed.
-- Safe to re-run (ON CONFLICT DO NOTHING / IF NOT EXISTS).
\i 073-supabase-storage-buckets.sql

-- Step 67: Public admission application (public Apply page)
-- Creates get_public_schools() + submit_admission_application() secure RPCs
-- so anon visitors can apply and admins can review the pending rows.
-- Safe to re-run (CREATE OR REPLACE).
\i 074-public-admission-application.sql

-- Step 68: Complete student deletion
-- Extends delete_student_completely to remove EVERYTHING tied to a student:
-- parent_links, sms_logs, attendance, exam results/details, payments,
-- receipts, fees, transport records, the applications row (+ assessments
-- via cascade), the user profile and the auth.users portal account.
-- Safe to re-run (CREATE OR REPLACE).
\i 075-delete-student-complete.sql

-- Step 69: School public listing control
-- Adds schools.show_on_homepage so a Super Admin can allow or disallow a
-- school name from appearing in the public "apply for admission" list.
-- get_public_schools() and submit_admission_application() are recreated to
-- respect the flag. Existing schools stay visible (default true).
-- Safe to re-run (IF NOT EXISTS / CREATE OR REPLACE).
\i 076-school-public-listing.sql

-- Step 70: SMS school branding
-- Adds schools.show_on_homepage sibling migration 077: the password-reset
-- OTP RPC now returns school_name (via _fp_get_school_name) so the OTP SMS
-- can be branded with the school name, completing the goal that every SMS
-- (fee receipt, debtor reminder, OTP) carries the school name + contact
-- number. Fee receipt / debtor messages are composed client-side.
-- Safe to re-run (CREATE OR REPLACE).
\i 077-sms-school-branding.sql

-- Step 71: Profile photo sync
-- Guarantees profiles.photo_url exists (the React profile page writes it but
-- no earlier migration created the column), backfills it from the role tables
-- (teachers.photo_url, accountants.photo_url, schools.admin_photo_url,
-- applications.student_photo_url) and mirrors existing profile photos back
-- into those tables so profile edits reflect in every part of the app.
-- Safe to re-run (IF NOT EXISTS / UPDATE ... WHERE ... NULL-updates).
\i 078-profile-photo-sync.sql

-- Step 72: Bidirectional school logo/name sync
-- Keeps `schools` and `school_settings` in sync for name + logo_url in both
-- directions (25/021 only synced schools.name -> settings). Fixes the Super
-- Admin dashboard showing a stale logo after the school admin updates it in
-- School Settings, and backfills existing gaps.
-- Safe to re-run (CREATE OR REPLACE / trigger drop / guarded UPDATEs).
\i 079-school-logo-bidirectional-sync.sql

-- Step 73: Student Activity Log
-- Creates: student_activities table (with RLS + DELETE policies) so school
--          admins can audit student actions — login, profile updates and
--          other key operations — exactly like the teacher/accountant
--          `staff_activities` log.
-- Used by: src/lib/activity.js (logStudentActivity), the admin Activity Log
--          page and the per-student Activity modal / "Clear All Logs" button.
\i 080-student-activity-log.sql

-- Step 74: Multi-Class Teacher RLS
-- Adds is_teacher_for_class() and rewrites the teacher SELECT policy on
-- applications + the tutor branches of exam_results / exam_student_details,
-- so teachers assigned to several classes (teacher_classes_subjects junction
-- or class_taught CSV) can read their students and enter exam marks for every
-- class they teach.
-- Used by: src/pages/teacher/TeacherExams.jsx (Examinations module), and
--          the My Class / Attendance teacher pages for multi-class staff.
\i 081-teacher-multi-class-rls.sql
-- ============================================================
--  Per-class grading systems (grading_systems.class_name + class-aware helpers)
--  Used by: src/pages/admin/AdminGrading.jsx (class-scope editor),
--           src/lib/gradingScale.js (effective scale resolution),
--           AdminExams / TeacherExams / examReports / StudentResults.
-- ============================================================
\i 082-grading-class-scope.sql
-- ============================================================
--  FIFO fee payment waterfall (allocate payments oldest term first),
--  itemised arrears on termly bills, and truthful non-double-counting
--  balances (total_amount - amount_paid; fees.debt is display-only).
--  Used by: src/lib/feeMath.js + all fee screens + process_fee_payment RPC.
-- ============================================================
\i 083-fee-payment-waterfall.sql
-- ============================================================
--  Parent ⇄ ward connectivity (self-service linking, login self-heal,
--  school-staff linking from the Parents management screen).
--  Used by: src/pages/parent/* (Connect a Ward), AuthContext login
--  self-heal, and src/pages/admin/AdminParents.jsx.
-- ============================================================
\i 084-parent-ward-linking.sql
-- ============================================================
--  FIX: process_fee_payment failed with "FOR UPDATE is not allowed
--  with aggregate functions" (row lock + SUM in one statement).
-- ============================================================
\i 085-fix-fee-payment-for-update.sql
-- ============================================================
--  fees.debt is now a REAL charge: balance = total + debt − paid, so
--  debt entered on the admin Edit Fees screen adds to the outstanding.
--  Carry-forward no longer duplicates arrears into debt; existing debt
--  values are zeroed (balances unchanged) — re-enter manual debts.
-- ============================================================
\i 086-debt-counts-as-real-charge.sql
-- ============================================================
--  Fee receipt "Generated by" = processor name + title:
--  process_fee_payment snapshots processed_by / processed_by_label
--  into receipt_data again (dropped by the 083 waterfall rewrite)
--  and existing receipts are backfilled from their transaction.
--  Used by: src/components/ReceiptModal.jsx (student/parent/admin
--  receipt views + print).
-- ============================================================
\i 087-receipt-processed-by.sql
-- ============================================================
--  Super Admin activity log for every school admin:
--  sub_admin_activities.school_id (backfilled) so sub-admin rows can be
--  filtered by school; school-admin rows are stored in staff_activities
--  with staff_type = 'admin' (RLS already lets super admins read them).
--  Used by: src/lib/activity.js (logAdminActivity) and
--           src/pages/superadmin/SuperAdminActivityLog.jsx
-- ============================================================
\i 088-school-admin-activity-log.sql
-- ============================================================
-- Weekly class timetables for administrators, teachers and students.
-- ============================================================
\i 091-timetables.sql
-- Hard-enforces timetable locks for every role at the database layer.
\i 092-timetable-lock-enforcement.sql
-- School-wide account activation/suspension for all linked users.
\i 093-school-account-activation.sql
-- Secure student/parent visibility for published exam results.
\i 094-exam-publication-visibility.sql
-- ============================================================
--  Explicit Data API grants for all public schema tables
--  Required after Supabase stops auto-granting new tables
--  (effective 30 Oct 2026). Keeps PostgREST / supabase-js
--  working on fresh schema deployments (preview branches,
--  `supabase db reset`, new projects).
-- ============================================================
\i 095-data-api-grants.sql
-- ============================================================
-- Login grants and self-claim RLS policies (fixes inconsistent
-- admin / staff login where the direct UPDATE fallback was blocked
-- by RLS). Required on fresh deployments too.
-- ============================================================
\i 096-fix-login-grants-and-self-claim-rls.sql
-- Manual exam attendance: per-student days present and shared total days.
\i 103-exam-manual-attendance.sql
\i 104-examiners.sql
\i 105-examiner-scoresheet-performance.sql
\i 109-accurate-exam-progress.sql
\i 110-class-aware-report-rankings.sql
-- ============================================================
-- ============================================================
--  SCHEMA DEPLOYMENT COMPLETE
-- ============================================================
--  Next steps:
--  1. Create a super_admin user via the app
--  2. Register schools via super admin dashboard
--  3. School admins register sub_admins, teachers, accountants, examiners
--  4. Sub admins admit students and manage the school
-- ============================================================
--  OPTIONAL FIX SCRIPTS (run only if needed for existing data):
--  - 016-fix-missing-profiles.sql  - Backfill missing profile records
--  - 017-fix-settings-and-rls.sql  - Backfill missing settings & fix RLS
--  - 018-overpayment-handling.sql  - (Already merged into 015-fees-management.sql)
-- ============================================================
