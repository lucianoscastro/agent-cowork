import { useState } from 'react';
import { api } from '../api';
import { useT } from '../i18n';
import { Button, Card, Empty, Field, Loading, Message, PageHeader, Select, Text, Time, useAction, useFetch } from '../ui';

/**
 * The people who log in besides the environment's admin. A member (a lawyer) sees only the cases; an admin sees
 * everything. Each logs in as themselves, so approvals and the Activity log name who acted.
 */

type Role = 'admin' | 'member';
type Person = { username: string; role: Role; createdAt: string; createdBy: string };

const ROLES: { value: Role; label: string }[] = [
  { value: 'member', label: 'Member: the cases only' },
  { value: 'admin', label: 'Admin: everything' },
];

function PersonRow({ person, reload }: { person: Person; reload: () => Promise<void> }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const act = useAction();
  const put = (body: { role?: Role; password?: string }) =>
    act.run(async () => {
      await api(`/users/${encodeURIComponent(person.username)}`, { method: 'PUT', body });
      setPassword('');
      await reload();
    });
  const remove = () =>
    act.run(async () => {
      if (!window.confirm(t('Remove {user}? They are logged out at once.', { user: person.username }))) return;
      await api(`/users/${encodeURIComponent(person.username)}`, { method: 'DELETE' });
      await reload();
    });
  return (
    <tr>
      <td>{person.username}</td>
      <td>
        <Select value={person.role} onChange={(role) => put({ role })} options={ROLES.map((r) => ({ value: r.value, label: t(r.label) }))} label={t('Role of {user}', { user: person.username })} />
      </td>
      <td>
        <div className="row">
          <Text type="password" value={password} onChange={setPassword} placeholder={t('New password')} />
          <Button busy={act.busy} disabled={!password} onClick={() => put({ password })}>
            Set
          </Button>
        </div>
      </td>
      <td>
        <Time iso={person.createdAt} /> · {person.createdBy}
      </td>
      <td>
        <Button busy={act.busy} onClick={remove}>
          Remove
        </Button>
        <Message message={act.message} />
      </td>
    </tr>
  );
}

export function People() {
  const t = useT();
  const { data, error, reload } = useFetch<{ users: Person[]; minPassword: number }>('/users');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [password, setPassword] = useState('');
  const add = useAction();
  if (!data) return <Loading error={error} retry={reload} />;
  const create = () =>
    add.run(async () => {
      await api(`/users/${encodeURIComponent(username.trim())}`, { method: 'PUT', body: { role, password } });
      setUsername('');
      setPassword('');
      await reload();
    });
  return (
    <>
      <PageHeader title="People" />
      <p className="lead">{t('Each person logs in as themselves: approvals and the Activity log name who acted. The admin of the environment (ADMIN_USERNAME) is always an admin.')}</p>
      <Card title={t('Add a person')}>
        <div className="row fields">
          <Field label="Username">
            <Text value={username} onChange={setUsername} placeholder="ana.souza" />
          </Field>
          <Field label="Role">
            <Select value={role} onChange={setRole} options={ROLES.map((r) => ({ value: r.value, label: t(r.label) }))} />
          </Field>
          <Field label="Password" hint={t('At least {n} characters. Give it to the person yourself.', { n: data.minPassword })}>
            <Text type="password" value={password} onChange={setPassword} />
          </Field>
          <Button variant="primary" busy={add.busy} disabled={!username.trim() || password.length < data.minPassword} onClick={create}>
            Add
          </Button>
          <Message message={add.message} />
        </div>
      </Card>
      {data.users.length === 0 ? (
        <Empty>{t('Nobody else logs in yet.')}</Empty>
      ) : (
        <Card>
          <table>
            <thead>
              <tr>
                <th>{t('Username')}</th>
                <th>{t('Role')}</th>
                <th>{t('Password')}</th>
                <th>{t('Added')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.users.map((p) => (
                <PersonRow key={p.username} person={p} reload={reload} />
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
