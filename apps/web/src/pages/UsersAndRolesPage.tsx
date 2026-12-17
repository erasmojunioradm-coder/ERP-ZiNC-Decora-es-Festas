import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  formatDateTimeBR,
  PERMISSION_CATALOG,
  type PermissionDefinition,
} from '@zinc/shared';
import {
  Copy,
  History,
  KeyRound,
  Plus,
  Shield,
  SlidersHorizontal,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  DataTable,
  FormField,
  PageHeader,
  SectionCard,
  StatusBadge,
  Tabs,
  useToast,
  type DataTableColumn,
} from '../components/ui/index.js';
import {useAuth} from '../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../lib/api.js';

interface EmployeeRow {
  id: string;
  name: string;
  cpf: string | null;
  phone: string | null;
  email: string | null;
  jobTitle: string | null;
  notes: string | null;
  active: boolean;
  userAccount?: {id: string; email: string; active: boolean; roleId: string} | null;
}

interface UserRow {
  id: string;
  employeeId: string | null;
  employeeName: string | null;
  roleId: string;
  roleCode: string;
  roleName: string;
  name: string;
  email: string;
  cpf: string | null;
  phone: string | null;
  isOwner: boolean;
  mustChangePassword: boolean;
  hasPin: boolean;
  active: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  permissionOverrides: Array<{permissionKey: string; granted: boolean}>;
  effectivePermissions: string[];
}

interface RoleRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isAdminAreaAllowed: boolean;
  active: boolean;
  userCount: number;
  permissionKeys: string[];
}

interface AuditRow {
  id: string;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  beforeJson: string | null;
  afterJson: string | null;
  ipAddress: string | null;
  requestId: string | null;
  createdAt: string;
}

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

function formatAuditJson(raw: string | null | undefined): string {
  if (!raw) return '—';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function UsersAndRolesPage() {
  const {hasPermission} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canEmployees = hasPermission('admin:employees') || hasPermission('admin:users');
  const canUsers = hasPermission('admin:users');
  const canRoles = hasPermission('admin:roles') || hasPermission('admin:users');
  const canAudit = hasPermission('admin:audit');

  const employeesQuery = useQuery({
    queryKey: ['admin-employees'],
    enabled: canEmployees,
    queryFn: () => apiFetch<{employees: EmployeeRow[]}>('/api/v1/employees'),
  });

  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    enabled: canUsers,
    queryFn: () => apiFetch<{users: UserRow[]}>('/api/v1/users'),
  });

  const rolesQuery = useQuery({
    queryKey: ['admin-roles'],
    enabled: canRoles,
    queryFn: () => apiFetch<{roles: RoleRow[]}>('/api/v1/roles'),
  });

  const auditQuery = useQuery({
    queryKey: ['admin-audit'],
    enabled: canAudit,
    queryFn: () => apiFetch<{logs: AuditRow[]}>('/api/v1/audit-logs?limit=120'),
  });

  // ---- Estado Funcionários ----
  const [empForm, setEmpForm] = useState({
    id: '',
    name: '',
    cpf: '',
    phone: '',
    email: '',
    jobTitle: '',
    notes: '',
  });
  const [empModalOpen, setEmpModalOpen] = useState(false);

  // ---- Estado Usuários ----
  const [userForm, setUserForm] = useState({
    id: '',
    employeeId: '',
    roleId: '',
    name: '',
    email: '',
    cpf: '',
    phone: '',
    password: '',
    pin: '',
    mustChangePassword: true,
    active: true,
  });
  const [userModalOpen, setUserModalOpen] = useState(false);

  // ---- Estado Permissões Individuais ----
  const [permTargetUser, setPermTargetUser] = useState<UserRow | null>(null);
  const [overrideMap, setOverrideMap] = useState<Record<string, 'inherit' | 'grant' | 'revoke'>>(
    {},
  );

  // ---- Estado Redefinir Senha ----
  const [resetTargetUser, setResetTargetUser] = useState<UserRow | null>(null);
  const [resetMode, setResetMode] = useState<'token' | 'provisional'>('token');
  const [provisionalPwd, setProvisionalPwd] = useState('');
  const [generatedCode, setGeneratedCode] = useState<{code: string; expiresAt: string} | null>(
    null,
  );

  // ---- Estado Perfis ----
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [roleDraftName, setRoleDraftName] = useState('');
  const [roleDraftDesc, setRoleDraftDesc] = useState('');
  const [roleDraftAdmin, setRoleDraftAdmin] = useState(false);
  const [roleDraftPerms, setRoleDraftPerms] = useState<Set<string>>(new Set());
  const [creatingNewRole, setCreatingNewRole] = useState(false);

  // ---- Estado Auditoria ----
  const [selectedAudit, setSelectedAudit] = useState<AuditRow | null>(null);

  const permissionsByModule = useMemo(() => {
    const groups = new Map<string, PermissionDefinition[]>();
    for (const perm of PERMISSION_CATALOG) {
      const list = groups.get(perm.module) ?? [];
      list.push(perm);
      groups.set(perm.module, list);
    }
    return Array.from(groups.entries());
  }, []);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({queryKey: ['admin-employees']}),
      queryClient.invalidateQueries({queryKey: ['staff-employees']}),
      queryClient.invalidateQueries({queryKey: ['admin-users']}),
      queryClient.invalidateQueries({queryKey: ['admin-roles']}),
      queryClient.invalidateQueries({queryKey: ['admin-audit']}),
    ]);
  };

  // ---- Handlers Funcionários ----
  const openNewEmployee = () => {
    setEmpForm({id: '', name: '', cpf: '', phone: '', email: '', jobTitle: '', notes: ''});
    setEmpModalOpen(true);
  };

  const openEditEmployee = (emp: EmployeeRow) => {
    setEmpForm({
      id: emp.id,
      name: emp.name,
      cpf: emp.cpf ?? '',
      phone: emp.phone ?? '',
      email: emp.email ?? '',
      jobTitle: emp.jobTitle ?? '',
      notes: emp.notes ?? '',
    });
    setEmpModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (empForm.id) {
        await apiFetch(`/api/v1/employees/${empForm.id}`, {
          method: 'PUT',
          body: empForm,
        });
        showToast({title: 'Funcionário atualizado', tone: 'success'});
      } else {
        await apiFetch('/api/v1/employees', {
          method: 'POST',
          body: empForm,
        });
        showToast({
          title: 'Funcionário cadastrado',
          description: 'Lembrete: nenhum login foi criado automaticamente.',
          tone: 'success',
        });
      }
      setEmpModalOpen(false);
      await refreshAll();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar funcionário',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados.',
        tone: 'error',
      });
    }
  };

  const handleDeactivateEmployee = async (emp: EmployeeRow) => {
    try {
      await apiFetch(`/api/v1/employees/${emp.id}`, {method: 'DELETE'});
      showToast({title: `${emp.name} inativado(a)`, tone: 'info'});
      await refreshAll();
    } catch (err) {
      showToast({
        title: 'Erro ao inativar funcionário',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  // ---- Handlers Usuários ----
  const openCreateUser = (fromEmployee?: EmployeeRow) => {
    const roles = rolesQuery.data?.roles ?? [];
    const defaultRole = roles.find((r) => r.code === 'VENDEDOR') ?? roles[0];
    setUserForm({
      id: '',
      employeeId: fromEmployee?.id ?? '',
      roleId: defaultRole?.id ?? '',
      name: fromEmployee?.name ?? '',
      email: fromEmployee?.email ?? '',
      cpf: fromEmployee?.cpf ?? '',
      phone: fromEmployee?.phone ?? '',
      password: '',
      pin: '',
      mustChangePassword: true,
      active: true,
    });
    setUserModalOpen(true);
  };

  const openEditUser = (u: UserRow) => {
    setUserForm({
      id: u.id,
      employeeId: u.employeeId ?? '',
      roleId: u.roleId,
      name: u.name,
      email: u.email,
      cpf: u.cpf ?? '',
      phone: u.phone ?? '',
      password: '',
      pin: '',
      mustChangePassword: u.mustChangePassword,
      active: u.active,
    });
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (userForm.id) {
        await apiFetch(`/api/v1/users/${userForm.id}`, {
          method: 'PUT',
          body: {
            employeeId: userForm.employeeId || null,
            roleId: userForm.roleId,
            name: userForm.name,
            email: userForm.email,
            cpf: userForm.cpf || null,
            phone: userForm.phone || null,
            active: userForm.active,
          },
        });
        showToast({title: 'Conta de usuário atualizada', tone: 'success'});
      } else {
        await apiFetch('/api/v1/users', {
          method: 'POST',
          body: {
            employeeId: userForm.employeeId || null,
            roleId: userForm.roleId,
            name: userForm.name,
            email: userForm.email,
            cpf: userForm.cpf || null,
            phone: userForm.phone || null,
            password: userForm.password,
            pin: userForm.pin,
            mustChangePassword: userForm.mustChangePassword,
          },
        });
        showToast({title: 'Login de usuário criado com sucesso', tone: 'success'});
      }
      setUserModalOpen(false);
      await refreshAll();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar conta de acesso',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados informados.',
        tone: 'error',
      });
    }
  };

  // ---- Handlers Permissões Individuais ----
  const openUserPermissions = (u: UserRow) => {
    const map: Record<string, 'inherit' | 'grant' | 'revoke'> = {};
    for (const perm of PERMISSION_CATALOG) {
      map[perm.key] = 'inherit';
    }
    for (const ov of u.permissionOverrides) {
      map[ov.permissionKey] = ov.granted ? 'grant' : 'revoke';
    }
    setOverrideMap(map);
    setPermTargetUser(u);
  };

  const saveUserPermissions = async () => {
    if (!permTargetUser) return;
    const overrides = Object.entries(overrideMap)
      .filter(([, state]) => state !== 'inherit')
      .map(([permissionKey, state]) => ({
        permissionKey,
        granted: state === 'grant',
      }));
    try {
      await apiFetch(`/api/v1/users/${permTargetUser.id}/permissions`, {
        method: 'PUT',
        body: {overrides},
      });
      showToast({
        title: `Permissões individuais de ${permTargetUser.name} salvas`,
        tone: 'success',
      });
      setPermTargetUser(null);
      await refreshAll();
    } catch (err) {
      showToast({
        title: 'Erro ao atualizar permissões',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  // ---- Handlers Redefinir Senha ----
  const openResetPasswordModal = (u: UserRow) => {
    setResetTargetUser(u);
    setResetMode('token');
    setProvisionalPwd('');
    setGeneratedCode(null);
  };

  const handleIssueReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetUser) return;
    try {
      if (resetMode === 'token') {
        const res = await apiFetch<{resetCode: string; expiresAt: string; message: string}>(
          `/api/v1/users/${resetTargetUser.id}/reset-password`,
          {method: 'POST', body: {mode: 'token', expiresInMinutes: 30}},
        );
        setGeneratedCode({code: res.resetCode, expiresAt: res.expiresAt});
        showToast({title: 'Código único gerado', description: res.message, tone: 'success'});
      } else {
        const res = await apiFetch<{message: string}>(
          `/api/v1/users/${resetTargetUser.id}/reset-password`,
          {method: 'POST', body: {mode: 'provisional', provisionalPassword: provisionalPwd}},
        );
        showToast({title: 'Senha provisória definida', description: res.message, tone: 'success'});
        setResetTargetUser(null);
      }
      await refreshAll();
    } catch (err) {
      showToast({
        title: 'Erro na recuperação de senha',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados.',
        tone: 'error',
      });
    }
  };

  // ---- Handlers Perfis ----
  const selectRoleForEdit = (role: RoleRow) => {
    setCreatingNewRole(false);
    setSelectedRoleId(role.id);
    setRoleDraftName(role.name);
    setRoleDraftDesc(role.description ?? '');
    setRoleDraftAdmin(role.isAdminAreaAllowed);
    setRoleDraftPerms(new Set(role.permissionKeys));
  };

  const startNewRole = () => {
    setCreatingNewRole(true);
    setSelectedRoleId('');
    setRoleDraftName('');
    setRoleDraftDesc('');
    setRoleDraftAdmin(false);
    setRoleDraftPerms(new Set(['dashboard:view']));
  };

  const saveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (creatingNewRole) {
        const res = await apiFetch<{role: RoleRow}>('/api/v1/roles', {
          method: 'POST',
          body: {
            name: roleDraftName,
            description: roleDraftDesc,
            isAdminAreaAllowed: roleDraftAdmin,
            permissionKeys: Array.from(roleDraftPerms),
          },
        });
        showToast({title: `Perfil "${res.role.name}" criado`, tone: 'success'});
        setCreatingNewRole(false);
        setSelectedRoleId(res.role.id);
      } else if (selectedRoleId) {
        await apiFetch(`/api/v1/roles/${selectedRoleId}`, {
          method: 'PUT',
          body: {
            name: roleDraftName,
            description: roleDraftDesc,
            isAdminAreaAllowed: roleDraftAdmin,
            permissionKeys: Array.from(roleDraftPerms),
          },
        });
        showToast({title: 'Perfil e matriz de permissões atualizados', tone: 'success'});
      }
      await refreshAll();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar perfil',
        description: err instanceof ApiClientError ? err.message : 'Verifique as permissões.',
        tone: 'error',
      });
    }
  };

  const employeeColumns: DataTableColumn<EmployeeRow>[] = [
    {key: 'name', header: 'Funcionário', accessor: (r) => r.name},
    {key: 'jobTitle', header: 'Função / Cargo', accessor: (r) => r.jobTitle ?? '—'},
    {
      key: 'cpf',
      header: 'CPF',
      accessor: (r) => r.cpf ?? '—',
      render: (r) => <span className="font-mono text-xs">{r.cpf ?? '—'}</span>,
    },
    {
      key: 'userAccount',
      header: 'Conta de Acesso',
      accessor: (r) => (r.userAccount ? r.userAccount.email : 'Sem login'),
      render: (r) =>
        r.userAccount ? (
          <StatusBadge label={`Login: ${r.userAccount.email}`} tone="info" />
        ) : (
          <StatusBadge label="Sem login automático" tone="neutral" />
        ),
    },
    {
      key: 'active',
      header: 'Situação',
      accessor: (r) => (r.active ? 'Ativo' : 'Inativo'),
      render: (r) => (
        <StatusBadge label={r.active ? 'Ativo' : 'Inativo'} tone={r.active ? 'success' : 'danger'} />
      ),
    },
    {
      key: 'actions',
      header: 'Ações',
      sortable: false,
      render: (r) => (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => openEditEmployee(r)}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            Editar
          </button>
          {canUsers && !r.userAccount && r.active && (
            <button
              type="button"
              onClick={() => openCreateUser(r)}
              className="rounded-lg bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
            >
              Criar login
            </button>
          )}
          {r.active && (
            <button
              type="button"
              onClick={() => void handleDeactivateEmployee(r)}
              className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 cursor-pointer"
            >
              Inativar
            </button>
          )}
        </div>
      ),
    },
  ];

  const userColumns: DataTableColumn<UserRow>[] = [
    {
      key: 'name',
      header: 'Usuário',
      accessor: (r) => `${r.name} ${r.email}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">
            {r.name}{' '}
            {r.isOwner && (
              <span className="ml-1 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                DONO
              </span>
            )}
          </p>
          <p className="text-xs text-slate-500">{r.email}</p>
        </div>
      ),
    },
    {key: 'roleName', header: 'Perfil', accessor: (r) => r.roleName},
    {
      key: 'overrides',
      header: 'Permissões',
      accessor: (r) => r.effectivePermissions.length,
      render: (r) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {r.effectivePermissions.length} ativas
          {r.permissionOverrides.length > 0 && ` (${r.permissionOverrides.length} ajustes)`}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Estado',
      accessor: (r) => (r.active ? 'Ativo' : 'Inativo'),
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          <StatusBadge
            label={r.active ? 'Ativo' : 'Inativo'}
            tone={r.active ? 'success' : 'danger'}
          />
          {r.mustChangePassword && <StatusBadge label="Trocar senha" tone="warning" />}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Ações',
      sortable: false,
      render: (r) => (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => openEditUser(r)}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            Editar
          </button>
          {!r.isOwner && (
            <button
              type="button"
              onClick={() => openUserPermissions(r)}
              className="inline-flex items-center gap-1 rounded-lg bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
            >
              <SlidersHorizontal className="h-3 w-3" />
              Permissões
            </button>
          )}
          <button
            type="button"
            onClick={() => openResetPasswordModal(r)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300 cursor-pointer"
          >
            <KeyRound className="h-3 w-3" />
            Recuperar senha
          </button>
        </div>
      ),
    },
  ];

  const auditColumns: DataTableColumn<AuditRow>[] = [
    {
      key: 'createdAt',
      header: 'Data / Hora (Brasília)',
      accessor: (r) => r.createdAt,
      render: (r) => <span className="font-mono text-xs">{formatDateTimeBR(r.createdAt)}</span>,
    },
    {key: 'actorName', header: 'Usuário', accessor: (r) => r.actorName ?? 'Sistema'},
    {
      key: 'action',
      header: 'Evento',
      accessor: (r) => r.action,
      render: (r) => <span className="font-mono text-xs font-semibold">{r.action}</span>,
    },
    {key: 'summary', header: 'Resumo', accessor: (r) => r.summary},
    {
      key: 'detail',
      header: 'Detalhes',
      sortable: false,
      render: (r) => (
        <button
          type="button"
          onClick={() => setSelectedAudit(r)}
          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
        >
          Ver antes/depois
        </button>
      ),
    },
  ];

  const rolesList = rolesQuery.data?.roles ?? [];
  const activeEditingRole = rolesList.find((r) => r.id === selectedRoleId);

  const tabItems = [
    ...(canEmployees
      ? [
          {
            id: 'employees',
            label: 'Funcionários (sem login automático)',
            content: (
              <SectionCard
                title="Funcionários da ZiNC Decorações & Festas"
                description="O cadastro de funcionário registra a pessoa na equipe sem conceder login nem acesso administrativo automaticamente."
                action={
                  <button
                    type="button"
                    onClick={openNewEmployee}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4" />
                    Novo funcionário
                  </button>
                }
              >
                <DataTable
                  data={employeesQuery.data?.employees ?? []}
                  columns={employeeColumns}
                  rowKey={(r) => r.id}
                  emptyTitle="Nenhum funcionário cadastrado"
                  emptyDescription="Cadastre os membros da equipe da loja e escolha depois quem terá conta de acesso."
                />
              </SectionCard>
            ),
          },
        ]
      : []),
    ...(canUsers
      ? [
          {
            id: 'users',
            label: 'Contas de Acesso e Permissões',
            content: (
              <SectionCard
                title="Usuários, Logins Individuais e Recuperação de Senha"
                description="Crie contas separadamente, personalize permissões individuais ou inicie recuperação segura de senha para funcionários."
                action={
                  <button
                    type="button"
                    onClick={() => openCreateUser()}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    Criar login de usuário
                  </button>
                }
              >
                <DataTable
                  data={usersQuery.data?.users ?? []}
                  columns={userColumns}
                  rowKey={(r) => r.id}
                />
              </SectionCard>
            ),
          },
        ]
      : []),
    ...(canRoles
      ? [
          {
            id: 'roles',
            label: 'Perfis e Matriz de Permissões',
            content: (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <SectionCard
                  title="Perfis da Loja"
                  description="8 perfis iniciais sugeridos, editáveis pelo Dono."
                  className="xl:col-span-4"
                  action={
                    <button
                      type="button"
                      onClick={startNewRole}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Novo perfil
                    </button>
                  }
                >
                  <ul className="space-y-2">
                    {rolesList.map((role) => {
                      const active = !creatingNewRole && selectedRoleId === role.id;
                      return (
                        <li key={role.id}>
                          <button
                            type="button"
                            onClick={() => selectRoleForEdit(role)}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                              active
                                ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/40'
                                : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                                {role.name}
                              </p>
                              <p className="text-xs text-slate-500">
                                {role.permissionKeys.length} permissões · {role.userCount} usuário(s)
                              </p>
                            </div>
                            {role.isAdminAreaAllowed && (
                              <StatusBadge label="Admin" tone="info" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </SectionCard>

                <SectionCard
                  title={
                    creatingNewRole
                      ? 'Criar Novo Perfil'
                      : activeEditingRole
                        ? `Editar Matriz — ${activeEditingRole.name}`
                        : 'Selecione um perfil ao lado'
                  }
                  description="Permissões organizadas por módulo e ação (ver, criar, editar, excluir, aprovar, exportar)."
                  className="xl:col-span-8"
                >
                  {creatingNewRole || activeEditingRole ? (
                    <form onSubmit={saveRole} className="space-y-5">
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <FormField label="Nome do perfil" required>
                          <input
                            type="text"
                            required
                            disabled={activeEditingRole?.code === 'DONO'}
                            value={roleDraftName}
                            onChange={(e) => setRoleDraftName(e.target.value)}
                            className={inputCls}
                          />
                        </FormField>
                        <FormField label="Descrição">
                          <input
                            type="text"
                            disabled={activeEditingRole?.code === 'DONO'}
                            value={roleDraftDesc}
                            onChange={(e) => setRoleDraftDesc(e.target.value)}
                            className={inputCls}
                          />
                        </FormField>
                      </div>

                      <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 p-3 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={activeEditingRole?.code === 'DONO'}
                          checked={roleDraftAdmin}
                          onChange={(e) => setRoleDraftAdmin(e.target.checked)}
                        />
                        Permitir acesso à área administrativa da ZiNC Decorações &amp; Festas
                      </label>

                      <div className="space-y-3">
                        {permissionsByModule.map(([moduleName, perms]) => (
                          <div
                            key={moduleName}
                            className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-800"
                          >
                            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                              {moduleName}
                            </p>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {perms.map((perm) => (
                                <label
                                  key={perm.key}
                                  className="flex items-start gap-2 rounded-lg p-1.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    disabled={activeEditingRole?.code === 'DONO'}
                                    checked={roleDraftPerms.has(perm.key)}
                                    onChange={(e) => {
                                      const next = new Set(roleDraftPerms);
                                      if (e.target.checked) next.add(perm.key);
                                      else next.delete(perm.key);
                                      setRoleDraftPerms(next);
                                    }}
                                    className="mt-0.5"
                                  />
                                  <span>
                                    <strong className="text-slate-900 dark:text-white">
                                      [{perm.action}] {perm.label}
                                    </strong>
                                    <span className="block text-[11px] text-slate-500">
                                      {perm.description}
                                    </span>
                                  </span>
                                </label>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>

                      {activeEditingRole?.code !== 'DONO' && (
                        <button
                          type="submit"
                          className="min-h-[44px] rounded-xl bg-violet-600 px-6 py-2 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
                        >
                          Salvar matriz do perfil
                        </button>
                      )}
                    </form>
                  ) : (
                    <p className="text-sm text-slate-500">
                      Clique em qualquer perfil à esquerda para visualizar ou editar suas permissões.
                    </p>
                  )}
                </SectionCard>
              </div>
            ),
          },
        ]
      : []),
    ...(canAudit
      ? [
          {
            id: 'audit',
            label: 'Auditoria de Segurança',
            content: (
              <SectionCard
                title="Trilha de Auditoria"
                description="Registro imutável de logins, falhas, alterações cadastrais, mudanças de permissão e redefinições de senha."
              >
                <DataTable
                  data={auditQuery.data?.logs ?? []}
                  columns={auditColumns}
                  rowKey={(r) => r.id}
                />
              </SectionCard>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        kicker="Administração · Controle de Acesso"
        title="Funcionários, Perfis e Auditoria"
        subtitle="Cadastre funcionários sem liberar login automático, configure perfis e permissões individuais e acompanhe a auditoria."
      />

      {tabItems.length === 0 ? (
        <SectionCard title="Acesso restrito">
          <p className="text-sm text-rose-600">
            Somente o Dono ou usuários explicitamente autorizados podem gerenciar equipe, perfis e
            auditoria.
          </p>
        </SectionCard>
      ) : (
        <Tabs items={tabItems} />
      )}

      {/* Modal Funcionário */}
      {empModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setEmpModalOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="flex items-center gap-2 text-base font-bold">
                <Users className="h-4 w-4 text-violet-600" />
                {empForm.id ? 'Editar Funcionário' : 'Cadastrar Funcionário'}
              </h3>
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEmployee} className="mt-4 space-y-3">
              <FormField label="Nome completo" required>
                <input
                  type="text"
                  required
                  value={empForm.name}
                  onChange={(e) => setEmpForm({...empForm, name: e.target.value})}
                  className={inputCls}
                />
              </FormField>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label="CPF">
                  <input
                    type="text"
                    value={empForm.cpf}
                    onChange={(e) => setEmpForm({...empForm, cpf: e.target.value})}
                    className={`${inputCls} font-mono`}
                  />
                </FormField>
                <FormField label="Cargo / Função na loja">
                  <input
                    type="text"
                    value={empForm.jobTitle}
                    onChange={(e) => setEmpForm({...empForm, jobTitle: e.target.value})}
                    placeholder="Ex.: Decoradora, Caixa, Montador"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Telefone / WhatsApp">
                  <input
                    type="text"
                    value={empForm.phone}
                    onChange={(e) => setEmpForm({...empForm, phone: e.target.value})}
                    className={inputCls}
                  />
                </FormField>
                <FormField label="E-mail de contato">
                  <input
                    type="email"
                    value={empForm.email}
                    onChange={(e) => setEmpForm({...empForm, email: e.target.value})}
                    className={inputCls}
                  />
                </FormField>
              </div>
              <FormField label="Observações">
                <textarea
                  rows={2}
                  value={empForm.notes}
                  onChange={(e) => setEmpForm({...empForm, notes: e.target.value})}
                  className={`${inputCls} py-2`}
                />
              </FormField>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEmpModalOpen(false)}
                  className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  Salvar funcionário
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Criar/Editar Conta de Acesso */}
      {userModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setUserModalOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="flex items-center gap-2 text-base font-bold">
                <Shield className="h-4 w-4 text-violet-600" />
                {userForm.id ? 'Editar Conta de Acesso' : 'Criar Conta de Acesso'}
              </h3>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveUser} className="mt-4 space-y-3">
              <FormField label="Perfil de acesso" required>
                <select
                  required
                  value={userForm.roleId}
                  onChange={(e) => setUserForm({...userForm, roleId: e.target.value})}
                  className={inputCls}
                >
                  {rolesList.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </FormField>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label="Nome de exibição" required>
                  <input
                    type="text"
                    required
                    value={userForm.name}
                    onChange={(e) => setUserForm({...userForm, name: e.target.value})}
                    className={inputCls}
                  />
                </FormField>
                <FormField label="E-mail de login" required>
                  <input
                    type="email"
                    required
                    value={userForm.email}
                    onChange={(e) => setUserForm({...userForm, email: e.target.value})}
                    className={inputCls}
                  />
                </FormField>
                <FormField label="CPF">
                  <input
                    type="text"
                    value={userForm.cpf}
                    onChange={(e) => setUserForm({...userForm, cpf: e.target.value})}
                    className={`${inputCls} font-mono`}
                  />
                </FormField>
                <FormField label="Telefone">
                  <input
                    type="text"
                    value={userForm.phone}
                    onChange={(e) => setUserForm({...userForm, phone: e.target.value})}
                    className={inputCls}
                  />
                </FormField>
              </div>

              {!userForm.id && (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <FormField label="Senha inicial (mín. 8 caracteres)" required>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={userForm.password}
                        onChange={(e) => setUserForm({...userForm, password: e.target.value})}
                        className={inputCls}
                      />
                    </FormField>
                    <FormField label="PIN rápido PDV (6 a 8 dígitos, opcional)">
                      <input
                        type="password"
                        maxLength={8}
                        value={userForm.pin}
                        onChange={(e) =>
                          setUserForm({
                            ...userForm,
                            pin: e.target.value.replace(/\D/g, '').slice(0, 8),
                          })
                        }
                        className={`${inputCls} font-mono`}
                      />
                    </FormField>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={userForm.mustChangePassword}
                      onChange={(e) =>
                        setUserForm({...userForm, mustChangePassword: e.target.checked})
                      }
                    />
                    Exigir troca de senha no primeiro acesso deste usuário
                  </label>
                </>
              )}

              {userForm.id && (
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={userForm.active}
                    onChange={(e) => setUserForm({...userForm, active: e.target.checked})}
                  />
                  Conta ativa (desmarcar bloqueia login imediatamente)
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  Salvar conta
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Permissões Individuais por Usuário */}
      {permTargetUser && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setPermTargetUser(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 p-5 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold">
                  Permissões individuais — {permTargetUser.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Perfil base: <strong>{permTargetUser.roleName}</strong>. Escolha exatamente o que
                  este usuário pode acessar além ou abaixo do perfil.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPermTargetUser(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {permissionsByModule.map(([moduleName, perms]) => (
                <div
                  key={moduleName}
                  className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-800"
                >
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                    {moduleName}
                  </p>
                  <div className="space-y-2">
                    {perms.map((perm) => {
                      const state = overrideMap[perm.key] ?? 'inherit';
                      return (
                        <div
                          key={perm.key}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50/70 px-3 py-2 text-xs dark:bg-slate-950/60"
                        >
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">
                              [{perm.action}] {perm.label}
                            </p>
                            <p className="text-[11px] text-slate-500">{perm.description}</p>
                          </div>
                          <select
                            value={state}
                            onChange={(e) =>
                              setOverrideMap((prev) => ({
                                ...prev,
                                [perm.key]: e.target.value as 'inherit' | 'grant' | 'revoke',
                              }))
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="inherit">Seguir perfil</option>
                            <option value="grant">Liberar individualmente</option>
                            <option value="revoke">Bloquear individualmente</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 p-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPermTargetUser(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void saveUserPermissions()}
                className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                Salvar permissões individuais
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Recuperar / Redefinir Senha pelo Dono */}
      {resetTargetUser && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setResetTargetUser(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="flex items-center gap-2 text-base font-bold">
                <KeyRound className="h-4 w-4 text-amber-600" />
                Recuperar senha — {resetTargetUser.name}
              </h3>
              <button
                type="button"
                onClick={() => setResetTargetUser(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {generatedCode ? (
              <div className="mt-4 space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Entregue este código temporário de <strong>uso único</strong> ao funcionário após
                  validar sua identidade. Ele funciona em &ldquo;Esqueci minha senha&rdquo; na tela
                  de login e expira em 30 minutos.
                </p>
                <div className="flex items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 p-3 dark:border-violet-900 dark:bg-violet-950/40">
                  <code className="font-mono text-base font-bold tracking-wider text-violet-800 dark:text-violet-200">
                    {generatedCode.code}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(generatedCode.code);
                      showToast({title: 'Código copiado', tone: 'info'});
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-violet-700 shadow-xs dark:bg-slate-900 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copiar
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setResetTargetUser(null)}
                  className="min-h-[40px] w-full rounded-xl bg-violet-600 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  Concluir
                </button>
              </div>
            ) : (
              <form onSubmit={handleIssueReset} className="mt-4 space-y-4">
                <div className="space-y-2 text-xs">
                  <label className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800 cursor-pointer">
                    <input
                      type="radio"
                      name="resetMode"
                      checked={resetMode === 'token'}
                      onChange={() => setResetMode('token')}
                      className="mt-0.5"
                    />
                    <span>
                      <strong>Gerar código temporário de uso único (Recomendado)</strong>
                      <span className="block text-slate-500">
                        Válido por 30 minutos e invalidado assim que o funcionário definir a nova
                        senha.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800 cursor-pointer">
                    <input
                      type="radio"
                      name="resetMode"
                      checked={resetMode === 'provisional'}
                      onChange={() => setResetMode('provisional')}
                      className="mt-0.5"
                    />
                    <span>
                      <strong>Definir senha provisória</strong>
                      <span className="block text-slate-500">
                        Obriga o funcionário a escolher uma nova senha pessoal no próximo acesso.
                      </span>
                    </span>
                  </label>
                </div>

                {resetMode === 'provisional' && (
                  <FormField label="Senha provisória (mín. 8 caracteres)" required>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={provisionalPwd}
                      onChange={(e) => setProvisionalPwd(e.target.value)}
                      className={inputCls}
                    />
                  </FormField>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setResetTargetUser(null)}
                    className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="min-h-[40px] rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    {resetMode === 'token' ? 'Gerar código único' : 'Salvar senha provisória'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal Detalhes Auditoria */}
      {selectedAudit && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setSelectedAudit(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="flex items-center gap-2 text-base font-bold">
                <History className="h-4 w-4 text-violet-600" />
                {selectedAudit.action}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedAudit(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200">{selectedAudit.summary}</p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <p className="mb-1 text-xs font-bold text-slate-500">Antes</p>
                <pre className="max-h-60 overflow-auto font-mono text-[11px] whitespace-pre-wrap">
                  {formatAuditJson(selectedAudit.beforeJson)}
                </pre>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <p className="mb-1 text-xs font-bold text-slate-500">Depois</p>
                <pre className="max-h-60 overflow-auto font-mono text-[11px] whitespace-pre-wrap">
                  {formatAuditJson(selectedAudit.afterJson)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
