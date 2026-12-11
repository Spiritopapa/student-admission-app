import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Plus, Pencil, ShieldCheck, ShieldOff } from 'lucide-react';
import { useSchoolId } from '../../hooks/useSchool';
import { useToast } from '../../context/ToastContext';
import { PageHeader, Card, Button, Input, Spinner, EmptyState, Badge, SearchInput } from '../../components/ui';
import { Modal, Alert } from '../../components/ui-extras';
import { supabase } from '../../lib/supabase';

const EMPTY_FORM = { full_name: '', email: '', phone: '' };

export default function AdminExaminers() {
  const schoolId = useSchoolId();
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusBusy, setStatusBusy] = useState(null);

  const load = async () => {
    if (!schoolId) return;
    setLoading(true);
    const { data, error: loadError } = await supabase
      .from('examiners')
      .select('*')
      .eq('school_id', schoolId)
      .order('created_at', { ascending: false });
    if (loadError) toast.error('Could not load examiners', loadError.message);
    else setRows(data || []);
    setLoading(false);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolId]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((row) =>
      `${row.full_name || ''} ${row.email || ''} ${row.phone || ''} ${row.registration_id || ''}`
        .toLowerCase()
        .includes(term)
    );
  }, [rows, query]);

  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const openAdd = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setError('');
    setOpen(true);
  };

  const openEdit = (row) => {
    setEditing(row);
    setForm({ full_name: row.full_name || '', email: row.email || '', phone: row.phone || '' });
    setError('');
    setOpen(true);
  };

  const save = async () => {
    const fullName = form.full_name.trim();
    if (!fullName) {
      setError('Full name is required.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const details = {
        full_name: fullName,
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
      };
      if (editing) {
        const { error: updateError } = await supabase.from('examiners').update(details).eq('id', editing.id);
        if (updateError) throw new Error(updateError.message);
        if (editing.user_id) {
          const { error: profileError } = await supabase
            .from('profiles')
            .update({ full_name: fullName, phone: details.phone })
            .eq('id', editing.user_id);
          if (profileError) console.warn('Could not sync examiner profile:', profileError.message);
        }
        toast.success('Examiner updated', fullName);
      } else {
        const { data: registrationId, error: idError } = await supabase.rpc('generate_examiner_id');
        if (idError || !registrationId) throw new Error(idError?.message || 'Could not generate an Examiner ID.');
        const { data: authData } = await supabase.auth.getUser();
        const { error: insertError } = await supabase.from('examiners').insert([{
          ...details,
          registration_id: registrationId,
          school_id: schoolId,
          created_by: authData.user?.id || null,
          is_approved: true,
        }]);
        if (insertError) throw new Error(insertError.message);
        toast.success('Examiner added', `${fullName} · ${registrationId}. Share the ID so they can register.`);
      }
      setOpen(false);
      await load();
    } catch (saveError) {
      setError(saveError.message || 'Could not save examiner.');
    } finally {
      setBusy(false);
    }
  };

  const toggleApproval = async (row) => {
    setStatusBusy(row.id);
    const approved = row.is_approved === false;
    const { error: updateError } = await supabase
      .from('examiners')
      .update({ is_approved: approved })
      .eq('id', row.id);
    if (updateError) toast.error('Could not update examiner access', updateError.message);
    else {
      toast.success(approved ? 'Examiner access enabled' : 'Examiner access disabled', row.full_name);
      await load();
    }
    setStatusBusy(null);
  };

  return (
    <div>
      <PageHeader
        title="Examiners"
        subtitle="Add examination staff and manage access to exams, classes, and student records."
        icon={ClipboardList}
        actions={<Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden="true" />Add examiner</Button>}
      />

      <div className="mb-5 max-w-sm">
        <SearchInput value={query} onChange={setQuery} placeholder="Search examiners..." />
      </div>

      {loading ? <Spinner label="Loading examiners..." /> : filtered.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((row) => (
            <Card key={row.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 font-bold text-brand-700">
                    {(row.full_name || 'E').charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{row.full_name}</p>
                    <p className="truncate text-xs text-slate-500">{row.registration_id}</p>
                  </div>
                </div>
                <Badge tone={row.is_approved === false ? 'slate' : 'teal'}>
                  {row.is_approved === false ? 'Disabled' : row.user_id ? 'Registered' : 'Invited'}
                </Badge>
              </div>
              <div className="mt-3 space-y-1 text-sm text-slate-500">
                {row.email ? <p>{row.email}</p> : null}
                {row.phone ? <p>{row.phone}</p> : null}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={statusBusy === row.id}
                  onClick={() => toggleApproval(row)}
                >
                  {row.is_approved === false
                    ? <><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Enable access</>
                    : <><ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />Disable access</>}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={ClipboardList}
          title={query ? 'No matching examiners' : 'No examiners yet'}
          message={query ? 'Try another name or Examiner ID.' : 'Add examiners to help manage school examinations.'}
          action={!query ? <Button onClick={openAdd}>Add examiner</Button> : null}
        />
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? 'Edit examiner' : 'Add an examiner'}
        size="md"
        footer={
          <div className="flex w-full gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)} className="flex-1">Cancel</Button>
            <Button onClick={save} loading={busy} className="flex-1">{editing ? 'Save changes' : 'Add examiner'}</Button>
          </div>
        }
      >
        {error ? <Alert tone="error" className="mb-4">{error}</Alert> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Full name *" value={form.full_name} onChange={set('full_name')} />
          <Input label="Email" type="email" value={form.email} onChange={set('email')} />
          <Input label="Phone" type="tel" value={form.phone} onChange={set('phone')} className="sm:col-span-2" />
        </div>
        {!editing ? (
          <p className="mt-4 rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-800">
            An Examiner ID is generated automatically. Share it with the examiner so they can create their portal account.
          </p>
        ) : null}
      </Modal>
    </div>
  );
}
