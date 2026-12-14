import { useEffect, useMemo, useState } from 'react';
import { MessageSquare, Send, XCircle, RotateCw, RefreshCw, Eye, Users } from 'lucide-react';
import { useSchoolId } from '../../hooks/useSchool';
import { useToast } from '../../context/ToastContext';
import { PageHeader, Card, Button, Spinner, EmptyState, Badge, SearchInput, Select, Textarea } from '../../components/ui';
import { Alert, Modal } from '../../components/ui-extras';
import { supabase } from '../../lib/supabase';
import { formatDateTime } from '../../lib/format';
import { normalizeGhanaPhone, sendPlainSms } from '../../lib/api';

export default function AdminSmsMonitor() {
  const schoolId = useSchoolId();
  const toast = useToast();

  const [logs, setLogs] = useState([]);
  const [students, setStudents] = useState([]);
  const [classes, setClasses] = useState([]);
  const [studentMap, setStudentMap] = useState({});
  const [smsEnabled, setSmsEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [recipientError, setRecipientError] = useState('');
  const [tab, setTab] = useState('all'); // all | sent | failed
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState(null);
  const [resendBusy, setResendBusy] = useState(null);
  const [classFilter, setClassFilter] = useState('');
  const [recipientQuery, setRecipientQuery] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState(() => new Set());
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [sendBusy, setSendBusy] = useState(false);
  const [sendProgress, setSendProgress] = useState(null);

  const load = async () => {
    if (!schoolId) return;
    setLoading(true);
    try {
      const [schoolResult, logsResult, studentsResult, classesResult] = await Promise.all([
        supabase.from('schools').select('sms_enabled, name').eq('id', schoolId).maybeSingle(),
        supabase.from('sms_logs').select('*').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(200),
        supabase
          .from('applications')
          .select('student_id, first_name, middle_name, last_name, class_applying, parent_contact')
          .eq('school_id', schoolId)
          .eq('status', 'admitted')
          .order('last_name'),
        supabase.from('classes').select('id, name').eq('school_id', schoolId).order('name'),
      ]);
      if (schoolResult.error) throw schoolResult.error;
      if (logsResult.error) throw logsResult.error;
      setSmsEnabled(schoolResult.data?.sms_enabled !== false);
      const list = logsResult.data || [];
      const ids = [...new Set(list.map((l) => l.student_id).filter(Boolean))];
      let map = {};
      if (ids.length) {
        const { data: apps, error } = await supabase
          .from('applications')
          .select('student_id, first_name, middle_name, last_name')
          .in('student_id', ids);
        if (error) throw error;
        map = Object.fromEntries((apps || []).map((a) => [a.student_id, a]));
      }
      setLogs(list);
      setStudentMap(map);
      if (studentsResult.error || classesResult.error) {
        const error = studentsResult.error || classesResult.error;
        setRecipientError(error.message);
        setStudents([]);
        setClasses([]);
      } else {
        setRecipientError('');
        setStudents(studentsResult.data || []);
        setClasses(classesResult.data || []);
      }
    } catch (err) {
      toast.error('Could not load SMS logs', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((l) => {
      if (tab === 'sent' && !l.success) return false;
      if (tab === 'failed' && l.success) return false;
      if (q) {
        const app = studentMap[l.student_id];
        const name = app ? [app.first_name, app.middle_name, app.last_name].filter(Boolean).join(' ') : '';
        const hay = `${l.recipient || ''} ${l.receipt_number || ''} ${l.message || ''} ${name} ${l.error || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, tab, query, studentMap]);

  const stats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const sentToday = logs.filter((l) => l.success && (l.created_at || '').slice(0, 10) === today).length;
    return {
      total: logs.length,
      sent: logs.filter((l) => l.success).length,
      failed: logs.filter((l) => !l.success).length,
      sentToday,
    };
  }, [logs]);

  const visibleRecipients = useMemo(() => {
    const q = recipientQuery.trim().toLowerCase();
    return students.filter((student) => {
      if (classFilter && student.class_applying !== classFilter) return false;
      if (!q) return true;
      const name = [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(' ');
      return `${name} ${student.student_id || ''} ${student.parent_contact || ''}`.toLowerCase().includes(q);
    });
  }, [students, classFilter, recipientQuery]);

  const selectedRecipients = useMemo(
    () => students.filter((student) => selectedStudentIds.has(student.student_id)),
    [students, selectedStudentIds]
  );

  const selectableVisible = visibleRecipients.filter((student) => isValidPhone(student.parent_contact));
  const allVisibleSelected =
    selectableVisible.length > 0 && selectableVisible.every((student) => selectedStudentIds.has(student.student_id));

  const toggleRecipient = (studentId) => {
    setSelectedStudentIds((current) => {
      const next = new Set(current);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const toggleVisibleRecipients = () => {
    setSelectedStudentIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) selectableVisible.forEach((student) => next.delete(student.student_id));
      else selectableVisible.forEach((student) => next.add(student.student_id));
      return next;
    });
  };

  const sendGeneralMessage = async () => {
    const message = broadcastMessage.trim();
    if (!smsEnabled) {
      toast.error('SMS disabled', 'The Super Admin has disabled SMS for this school.');
      return;
    }
    if (!message || !selectedRecipients.length || sendBusy) return;

    setSendBusy(true);
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    setSendProgress({ completed: 0, total: selectedRecipients.length, sent, failed, skipped });
    try {
      for (let i = 0; i < selectedRecipients.length; i += 1) {
        const student = selectedRecipients[i];
        const result = await sendPlainSms({
          schoolId,
          studentId: student.student_id,
          phone: student.parent_contact,
          message,
        });
        if (result.skipped) skipped += 1;
        else if (result.ok) sent += 1;
        else failed += 1;
        setSendProgress({ completed: i + 1, total: selectedRecipients.length, sent, failed, skipped });
      }
      setSelectedStudentIds(new Set());
      toast[sent > 0 && failed === 0 && skipped === 0 ? 'success' : 'error'](
        sent > 0 && failed === 0 && skipped === 0 ? 'Messages sent' : 'Message delivery incomplete',
        `${sent} sent · ${failed} failed${skipped ? ` · ${skipped} skipped` : ''}.`
      );
      await load();
    } catch (err) {
      toast.error('Could not complete message sending', err.message);
    } finally {
      setSendBusy(false);
    }
  };

  const resend = async (log) => {
    if (!smsEnabled) {
      toast.error('SMS disabled', 'The Super Admin has disabled SMS for this school.');
      return;
    }
    setResendBusy(log.id);
    try {
      const res = await fetch('/api/send-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: log.recipient, message: log.message || '' }),
      });
      const resp = await res.json().catch(() => null);
      const success = Boolean(resp && resp.success);
      const { data: { user } } = await supabase.auth.getUser();
      await supabase.from('sms_logs').insert({
        school_id: schoolId || log.school_id || null,
        student_id: log.student_id || null,
        receipt_number: log.receipt_number || null,
        recipient: log.recipient || null,
        message: log.message || null,
        sender_id: (resp && resp.sender_id) || log.sender_id || null,
        status: (resp && resp.status) || null,
        success,
        provider_response: (resp && resp.providerRaw) || null,
        error: success ? null : ((resp && (resp.error || resp.message)) || 'Gateway error'),
        created_by: user?.id || null,
      });
      toast[success ? 'success' : 'error'](success ? 'SMS resent' : 'Resend failed', success ? `Sent to ${log.recipient}` : 'See the new row in the list.');
      if (detail && detail.id === log.id) setDetail(null);
      load();
    } catch (err) {
      toast.error('Resend error', err.message);
    } finally {
      setResendBusy(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="SMS Monitoring"
        subtitle="Audit trail of every SMS sent through the school gateway."
        icon={MessageSquare}
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Badge tone={smsEnabled ? 'green' : 'red'}>{smsEnabled ? 'SMS enabled' : 'SMS disabled for this school'}</Badge>
        <Badge tone="slate">{stats.total} total</Badge>
        <Badge tone="green">{stats.sent} sent</Badge>
        <Badge tone="red">{stats.failed} failed</Badge>
        <Badge tone="blue">{stats.sentToday} sent today</Badge>
      </div>

      <Card className="mb-6 overflow-hidden">
        <div className="border-b border-slate-100 bg-gradient-to-r from-brand-50/80 to-white px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
                <Users className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-800">Send a general message</h2>
                <p className="text-xs text-slate-500">Choose admitted students by class and message their parent or guardian.</p>
              </div>
            </div>
            <Badge tone="blue">{selectedRecipients.length} selected</Badge>
          </div>
        </div>
        <div className="space-y-4 p-5">
          {!smsEnabled ? (
            <Alert tone="warning">SMS sending is disabled for this school.</Alert>
          ) : null}
          {recipientError ? (
            <Alert tone="error" title="Student recipients unavailable">{recipientError}</Alert>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Filter by class" value={classFilter} onChange={(event) => setClassFilter(event.target.value)} disabled={!!recipientError}>
              <option value="">All classes</option>
              {classes.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
            </Select>
            <div className="self-end">
              <SearchInput value={recipientQuery} onChange={setRecipientQuery} placeholder="Find student by name, ID or phone..." />
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-600">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleVisibleRecipients}
                  disabled={!selectableVisible.length || sendBusy}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  aria-label="Select all students currently shown"
                />
                Select all shown ({selectableVisible.length})
              </label>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500">{visibleRecipients.length} students</span>
                {selectedRecipients.length ? (
                  <button
                    type="button"
                    onClick={() => setSelectedStudentIds(new Set())}
                    disabled={sendBusy}
                    className="text-xs font-semibold text-brand-700 hover:text-brand-900 disabled:opacity-50"
                  >
                    Clear selection
                  </button>
                ) : null}
              </div>
            </div>
            {loading ? (
              <div className="px-4"><Spinner label="Loading student recipients..." /></div>
            ) : visibleRecipients.length ? (
              <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
                {visibleRecipients.map((student) => {
                  const name = [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(' ');
                  const validPhone = isValidPhone(student.parent_contact);
                  return (
                    <label
                      key={student.student_id}
                      className={`flex items-center gap-3 px-4 py-3 ${validPhone ? 'cursor-pointer hover:bg-brand-50/50' : 'cursor-not-allowed bg-slate-50/60'}`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedStudentIds.has(student.student_id)}
                        onChange={() => toggleRecipient(student.student_id)}
                        disabled={!validPhone || sendBusy}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                        aria-label={`Select ${name}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-slate-800">{name}</span>
                        <span className="block truncate text-xs text-slate-500">
                          {student.student_id} · {student.class_applying} · {student.parent_contact || 'No parent phone'}
                        </span>
                      </span>
                      {!validPhone ? <Badge tone="amber">Invalid phone</Badge> : null}
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="px-4 py-8 text-center text-sm text-slate-500">
                {students.length ? 'No admitted students match this filter.' : 'No admitted students are available.'}
              </p>
            )}
          </div>

          {selectedRecipients.some((student) => !isValidPhone(student.parent_contact)) ? (
            <Alert tone="warning">Some selected students do not have a valid parent or guardian phone number. They will be skipped.</Alert>
          ) : null}
          <Textarea
            label="Message *"
            value={broadcastMessage}
            onChange={(event) => setBroadcastMessage(event.target.value)}
            placeholder="Write a general message for the selected students' families..."
            rows={4}
            maxLength={1000}
            disabled={sendBusy}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500">
              {sendProgress ? (
                <span aria-live="polite">
                  {sendBusy ? `Sending ${sendProgress.completed} of ${sendProgress.total}...` : 'Last send complete'}{' '}
                  · {sendProgress.sent} sent · {sendProgress.failed} failed
                  {sendProgress.skipped ? ` · ${sendProgress.skipped} skipped` : ''}
                </span>
              ) : (
                `${broadcastMessage.length}/1000 characters`
              )}
            </div>
            <Button
              onClick={sendGeneralMessage}
              loading={sendBusy}
              disabled={!smsEnabled || !!recipientError || !selectedRecipients.length || !broadcastMessage.trim()}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {sendBusy ? 'Sending messages...' : `Send to ${selectedRecipients.length} ${selectedRecipients.length === 1 ? 'student' : 'students'}`}
            </Button>
          </div>
        </div>
      </Card>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
          {[
            { value: 'all', label: 'All' },
            { value: 'sent', label: 'Sent' },
            { value: 'failed', label: 'Failed/Unsent' },
          ].map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setTab(t.value)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${tab === t.value ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="w-full sm:max-w-xs">
          <SearchInput value={query} onChange={setQuery} placeholder="Search phone, receipt, student..." />
        </div>
      </div>

      {loading ? (
        <Spinner label="Loading SMS logs..." />
      ) : filtered.length ? (
        <Card className="overflow-hidden">
          <div className="divide-y divide-slate-100">
            {filtered.map((log) => {
              const app = studentMap[log.student_id];
              const name = app ? [app.first_name, app.middle_name, app.last_name].filter(Boolean).join(' ') : '';
              return (
                <div key={log.id} className="flex items-center gap-3 px-4 py-3">
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${log.success ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                    {log.success ? <Send className="h-4 w-4" aria-hidden="true" /> : <XCircle className="h-4 w-4" aria-hidden="true" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-800">{name || log.recipient || 'Unknown recipient'}</p>
                    <p className="truncate text-xs text-slate-400">
                      {log.recipient || '—'} · {log.receipt_number ? `Receipt ${log.receipt_number} · ` : ''}
                      {formatDateTime(log.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {log.success ? <Badge tone="green">Sent</Badge> : <Badge tone="red">{log.error ? 'Failed' : 'Unsent'}</Badge>}
                    <button type="button" onClick={() => setDetail(log)} className="rounded-lg p-1.5 text-slate-400 hover:bg-brand-50 hover:text-brand-600" aria-label="View SMS detail">
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    </button>
                    {!log.success ? (
                      <Button size="sm" variant="secondary" onClick={() => resend(log)} loading={resendBusy === log.id} disabled={resendBusy !== null}>
                        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                        Resend
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      ) : (
        <EmptyState icon={MessageSquare} title="No SMS logs" message="SMS delivery attempts from fee notifications and general messages appear here." />
      )}

      <Modal open={!!detail} onClose={() => setDetail(null)} title="SMS details" size="md">
        {detail ? (
          <div className="space-y-3 text-sm">
            <Row label="Recipient" value={detail.recipient || '-'} />
            {studentMap[detail.student_id] ? (
              <Row label="Student" value={[studentMap[detail.student_id].first_name, studentMap[detail.student_id].middle_name, studentMap[detail.student_id].last_name].filter(Boolean).join(' ')} />
            ) : null}
            <Row label="Receipt" value={detail.receipt_number || '-'} />
            <Row label="Status" value={detail.status || (detail.success ? 'sent' : 'failed')} />
            <Row label="Sender ID" value={detail.sender_id || '-'} />
            <Row label="Sent at" value={formatDateTime(detail.created_at)} />
            {detail.message ? (
              <div>
                <p className="text-[11px] uppercase tracking-wide text-slate-400">Message</p>
                <p className="mt-1 rounded-xl bg-slate-50 px-3 py-2 text-slate-700">{detail.message}</p>
              </div>
            ) : null}
            {detail.error ? (
              <div>
                <p className="text-[11px] uppercase tracking-wide text-slate-400">Error</p>
                <p className="mt-1 rounded-xl bg-rose-50 px-3 py-2 text-rose-700">{detail.error}</p>
              </div>
            ) : null}
            {detail.provider_response ? (
              <div>
                <p className="text-[11px] uppercase tracking-wide text-slate-400">Provider response</p>
                <p className="mt-1 rounded-xl bg-slate-50 px-3 py-2 text-slate-700">{detail.provider_response}</p>
              </div>
            ) : null}
            {!detail.success ? (
              <Button onClick={() => resend(detail)} loading={resendBusy === detail.id} className="w-full">
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                Resend SMS
              </Button>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <p className="text-[11px] uppercase tracking-wide text-slate-400">{label}</p>
      <p className="text-right font-semibold text-slate-700">{value}</p>
    </div>
  );
}

function isValidPhone(phone) {
  return /^233\d{9}$/.test(normalizeGhanaPhone(phone));
}