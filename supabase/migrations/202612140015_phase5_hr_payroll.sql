-- BCM Phase 5: HR, attendance, leave and controlled payroll.
-- Apply after migrations 001-014. Payroll values are explicit inputs; no tax/statutory
-- rates are guessed. Production payroll posting still requires local legal configuration.

create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  employee_code text not null,
  full_name text not null,
  email text,
  phone text,
  job_title text not null,
  employment_type text not null default 'permanent' check (employment_type in ('permanent','contract','part_time','intern','daily')),
  outlet_id uuid references public.outlets(id) on delete restrict,
  joined_on date not null,
  ended_on date,
  is_active boolean not null default true,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, employee_code),
  check (ended_on is null or ended_on >= joined_on)
);

create table if not exists public.employee_compensation (
  employee_id uuid primary key references public.employees(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  base_salary numeric(18,2) not null default 0 check (base_salary >= 0),
  bank_name text,
  bank_account_name text,
  bank_account_number text,
  effective_from date not null default current_date,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.employee_attendance (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  employee_id uuid not null references public.employees(id) on delete restrict,
  attendance_date date not null,
  status text not null check (status in ('present','late','absent','sick','leave','holiday','off')),
  check_in timestamptz,
  check_out timestamptz,
  minutes_late integer not null default 0 check (minutes_late >= 0),
  notes text,
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, attendance_date),
  check (check_out is null or check_in is null or check_out >= check_in)
);

create table if not exists public.employee_leave_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  employee_id uuid not null references public.employees(id) on delete restrict,
  leave_type text not null check (leave_type in ('annual','sick','unpaid','personal','maternity','other')),
  starts_on date not null,
  ends_on date not null,
  days numeric(6,2) not null check (days > 0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  requested_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create table if not exists public.payroll_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  period_code text not null,
  starts_on date not null,
  ends_on date not null,
  payment_date date,
  status text not null default 'open' check (status in ('open','processing','closed')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, period_code),
  check (ends_on >= starts_on)
);

create table if not exists public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  period_id uuid not null references public.payroll_periods(id) on delete restrict,
  run_number integer not null default 1 check (run_number > 0),
  status text not null default 'draft' check (status in ('draft','approved','paid','void')),
  employee_count integer not null default 0 check (employee_count >= 0),
  total_gross numeric(18,2) not null default 0 check (total_gross >= 0),
  total_deductions numeric(18,2) not null default 0 check (total_deductions >= 0),
  total_net numeric(18,2) not null default 0 check (total_net >= 0),
  notes text,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  paid_by uuid references auth.users(id) on delete set null,
  paid_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (period_id, run_number),
  check (total_net = total_gross - total_deductions)
);

create table if not exists public.payroll_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  payroll_run_id uuid not null references public.payroll_runs(id) on delete restrict,
  employee_id uuid not null references public.employees(id) on delete restrict,
  base_pay numeric(18,2) not null default 0 check (base_pay >= 0),
  allowances numeric(18,2) not null default 0 check (allowances >= 0),
  overtime_pay numeric(18,2) not null default 0 check (overtime_pay >= 0),
  bonus numeric(18,2) not null default 0 check (bonus >= 0),
  deductions numeric(18,2) not null default 0 check (deductions >= 0),
  gross_pay numeric(18,2) generated always as (base_pay + allowances + overtime_pay + bonus) stored,
  net_pay numeric(18,2) generated always as (base_pay + allowances + overtime_pay + bonus - deductions) stored,
  payment_reference text,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','paid')),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (payroll_run_id, employee_id),
  check (deductions <= base_pay + allowances + overtime_pay + bonus)
);

create index if not exists employees_org_active_idx on public.employees(organization_id,is_active,full_name);
create index if not exists attendance_org_date_idx on public.employee_attendance(organization_id,attendance_date desc);
create index if not exists leave_org_status_idx on public.employee_leave_requests(organization_id,status,starts_on);
create index if not exists payroll_period_org_idx on public.payroll_periods(organization_id,starts_on desc);
create index if not exists payroll_run_org_idx on public.payroll_runs(organization_id,created_at desc);

-- Scope validation prevents cross-organization foreign-key references.
create or replace function public.validate_hr_org_scope()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_table_name='employees' then
    if new.outlet_id is not null and not exists(select 1 from public.outlets o where o.id=new.outlet_id and o.organization_id=new.organization_id) then raise exception 'Employee outlet organization mismatch'; end if;
  elsif tg_table_name='employee_compensation' then
    if not exists(select 1 from public.employees e where e.id=new.employee_id and e.organization_id=new.organization_id) then raise exception 'Compensation employee organization mismatch'; end if;
  elsif tg_table_name='employee_attendance' then
    if not exists(select 1 from public.employees e where e.id=new.employee_id and e.organization_id=new.organization_id) then raise exception 'Employee organization mismatch'; end if;
  elsif tg_table_name='employee_leave_requests' then
    if not exists(select 1 from public.employees e where e.id=new.employee_id and e.organization_id=new.organization_id) then raise exception 'Employee organization mismatch'; end if;
  elsif tg_table_name='payroll_items' then
    if not exists(select 1 from public.employees e where e.id=new.employee_id and e.organization_id=new.organization_id) then raise exception 'Payroll employee organization mismatch'; end if;
    if not exists(select 1 from public.payroll_runs r where r.id=new.payroll_run_id and r.organization_id=new.organization_id and (r.status='draft' or (tg_op='UPDATE' and r.status='paid' and new.payment_status='paid' and old.payment_status='unpaid'))) then raise exception 'Payroll run is unavailable or locked'; end if;
  elsif tg_table_name='payroll_runs' then
    if not exists(select 1 from public.payroll_periods p where p.id=new.period_id and p.organization_id=new.organization_id and p.status in ('open','processing')) then raise exception 'Payroll period is unavailable'; end if;
  end if;
  return new;
end; $$;

drop trigger if exists employees_org_scope on public.employees;
create trigger employees_org_scope before insert or update on public.employees for each row execute function public.validate_hr_org_scope();
drop trigger if exists employee_compensation_org_scope on public.employee_compensation;
create trigger employee_compensation_org_scope before insert or update on public.employee_compensation for each row execute function public.validate_hr_org_scope();
drop trigger if exists attendance_org_scope on public.employee_attendance;
create trigger attendance_org_scope before insert or update on public.employee_attendance for each row execute function public.validate_hr_org_scope();
drop trigger if exists leave_org_scope on public.employee_leave_requests;
create trigger leave_org_scope before insert or update on public.employee_leave_requests for each row execute function public.validate_hr_org_scope();
drop trigger if exists payroll_item_org_scope on public.payroll_items;
create trigger payroll_item_org_scope before insert or update on public.payroll_items for each row execute function public.validate_hr_org_scope();
drop trigger if exists payroll_run_org_scope on public.payroll_runs;
create trigger payroll_run_org_scope before insert or update on public.payroll_runs for each row execute function public.validate_hr_org_scope();

create or replace function public.guard_payroll_immutability()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if old.status in ('approved','paid','void') and (new.period_id,new.run_number,new.employee_count,new.total_gross,new.total_deductions,new.total_net,new.notes,new.created_by,new.created_at) is distinct from (old.period_id,old.run_number,old.employee_count,old.total_gross,old.total_deductions,old.total_net,old.notes,old.created_by,old.created_at) then raise exception 'Approved, paid or void payroll amounts are immutable'; end if;
  if old.status <> 'draft' and new.status='draft' then raise exception 'Payroll status cannot return to draft'; end if;
  if old.status='approved' and new.status not in ('approved','paid','void') then raise exception 'Invalid payroll transition'; end if;
  if old.status='paid' and new.status<>'paid' then raise exception 'Paid payroll cannot be reopened'; end if;
  if old.status='void' and new.status<>'void' then raise exception 'Voided payroll cannot be reopened'; end if;
  return new;
end; $$;
drop trigger if exists payroll_run_immutable on public.payroll_runs;
create trigger payroll_run_immutable before update on public.payroll_runs for each row execute function public.guard_payroll_immutability();

create or replace function public.refresh_payroll_totals(p_run_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.payroll_runs r set
    employee_count=(select count(*) from public.payroll_items i where i.payroll_run_id=r.id),
    total_gross=coalesce((select sum(i.gross_pay) from public.payroll_items i where i.payroll_run_id=r.id),0),
    total_deductions=coalesce((select sum(i.deductions) from public.payroll_items i where i.payroll_run_id=r.id),0),
    total_net=coalesce((select sum(i.net_pay) from public.payroll_items i where i.payroll_run_id=r.id),0),
    updated_at=now()
  where r.id=p_run_id and r.organization_id=public.current_user_org_id() and r.status='draft';
end; $$;
create or replace function public.payroll_item_refresh_totals()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op='DELETE' then perform public.refresh_payroll_totals(old.payroll_run_id); return old; end if;
  perform public.refresh_payroll_totals(new.payroll_run_id);
  return new;
end; $$;
drop trigger if exists payroll_item_refresh on public.payroll_items;
create trigger payroll_item_refresh after insert or update or delete on public.payroll_items for each row execute function public.payroll_item_refresh_totals();

create or replace function public.decide_leave_request(p_request_id uuid,p_decision text,p_note text default null)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.has_permission('hr.leave.approve') then raise exception 'Permission denied'; end if;
  if p_decision not in ('approved','rejected') then raise exception 'Invalid leave decision'; end if;
  update public.employee_leave_requests set status=p_decision,decided_by=auth.uid(),decided_at=now(),decision_note=nullif(trim(p_note),'')
  where id=p_request_id and organization_id=public.current_user_org_id() and status='pending';
  if not found then raise exception 'Leave request not found or already decided'; end if;
end; $$;

create or replace function public.create_payroll_run(p_period_id uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_period public.payroll_periods%rowtype; v_run_id uuid; v_run_number integer;
begin
 if not public.has_permission('hr.payroll.manage') then raise exception 'Permission denied'; end if;
 select * into v_period from public.payroll_periods where id=p_period_id and organization_id=public.current_user_org_id() and status in ('open','processing') for update;
 if not found then raise exception 'Payroll period not found or closed'; end if;
 select coalesce(max(run_number),0)+1 into v_run_number from public.payroll_runs where period_id=p_period_id;
 insert into public.payroll_runs(organization_id,period_id,run_number,created_by)
 values(v_period.organization_id,v_period.id,v_run_number,auth.uid()) returning id into v_run_id;
 return v_run_id;
end; $$;

create or replace function public.transition_payroll_run(p_run_id uuid,p_action text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.payroll_runs%rowtype;
begin
  if not public.has_permission('hr.payroll.manage') then raise exception 'Permission denied'; end if;
  select * into r from public.payroll_runs where id=p_run_id and organization_id=public.current_user_org_id() for update;
  if not found then raise exception 'Payroll run not found'; end if;
  if p_action='approve' and r.status='draft' and r.employee_count>0 and r.total_net>=0 then
    update public.payroll_runs set status='approved',approved_by=auth.uid(),approved_at=now() where id=p_run_id;
  elsif p_action='paid' and r.status='approved' then
    update public.payroll_runs set status='paid',paid_by=auth.uid(),paid_at=now() where id=p_run_id;
    update public.payroll_items set payment_status='paid',paid_at=now() where payroll_run_id=p_run_id;
  elsif p_action='void' and r.status in ('draft','approved') then
    update public.payroll_runs set status='void' where id=p_run_id;
  else raise exception 'Invalid payroll transition'; end if;
end; $$;

-- Add HR permissions with deliberately conservative role grants.
insert into public.permission_catalog(permission_key,description) values
 ('hr.read','Read employee and HR records'),('hr.employee.manage','Create and maintain employee records'),
 ('hr.attendance.manage','Record and correct attendance'),('hr.leave.request','Submit leave requests'),
 ('hr.leave.approve','Approve or reject leave requests'),('hr.payroll.manage','Create, approve and settle payroll runs')
on conflict(permission_key) do update set description=excluded.description;
insert into public.role_permissions(role,permission_key) values
 ('owner','hr.read'),('owner','hr.employee.manage'),('owner','hr.attendance.manage'),('owner','hr.leave.request'),('owner','hr.leave.approve'),('owner','hr.payroll.manage'),
 ('admin','hr.read'),('admin','hr.employee.manage'),('admin','hr.attendance.manage'),('admin','hr.leave.request'),('admin','hr.leave.approve'),('admin','hr.payroll.manage'),
 ('supervisor','hr.read'),('supervisor','hr.attendance.manage'),('supervisor','hr.leave.request'),('supervisor','hr.leave.approve')
on conflict do nothing;

-- RLS is the actual boundary; UI role filters are only presentation.
grant select,insert,update,delete on public.employees,public.employee_attendance,public.employee_leave_requests,public.payroll_periods,public.payroll_runs,public.payroll_items,public.employee_compensation to authenticated;
do $$ declare t text; begin
 foreach t in array array['employees','employee_compensation','employee_attendance','employee_leave_requests','payroll_periods','payroll_runs','payroll_items'] loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from anon, public',t);
   execute format('grant select on public.%I to authenticated',t);
 end loop;
end $$;

drop policy if exists employees_read on public.employees;
create policy employees_read on public.employees for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.read'));
drop policy if exists employees_write on public.employees;
create policy employees_write on public.employees for all to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.employee.manage')) with check(organization_id=public.current_user_org_id() and public.has_permission('hr.employee.manage'));

drop policy if exists employee_compensation_read on public.employee_compensation;
create policy employee_compensation_read on public.employee_compensation for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.read'));
drop policy if exists employee_compensation_manage on public.employee_compensation;
create policy employee_compensation_manage on public.employee_compensation for all to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.manage')) with check(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.manage'));

drop policy if exists attendance_read on public.employee_attendance;
create policy attendance_read on public.employee_attendance for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.read'));
drop policy if exists attendance_write on public.employee_attendance;
create policy attendance_write on public.employee_attendance for all to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.attendance.manage')) with check(organization_id=public.current_user_org_id() and public.has_permission('hr.attendance.manage'));

drop policy if exists leave_read on public.employee_leave_requests;
create policy leave_read on public.employee_leave_requests for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.read'));
drop policy if exists leave_request_insert on public.employee_leave_requests;
create policy leave_request_insert on public.employee_leave_requests for insert to authenticated with check(organization_id=public.current_user_org_id() and public.has_permission('hr.leave.request') and requested_by=auth.uid() and status='pending');

drop policy if exists payroll_period_read on public.payroll_periods;
create policy payroll_period_read on public.payroll_periods for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.read'));
drop policy if exists payroll_period_manage on public.payroll_periods;
create policy payroll_period_manage on public.payroll_periods for all to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.manage')) with check(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.manage'));

drop policy if exists payroll_run_read on public.payroll_runs;
create policy payroll_run_read on public.payroll_runs for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.read'));
drop policy if exists payroll_run_manage on public.payroll_runs;
create policy payroll_run_manage on public.payroll_runs for insert to authenticated with check(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.manage') and created_by=auth.uid() and status='draft');
drop policy if exists payroll_items_read on public.payroll_items;
create policy payroll_items_read on public.payroll_items for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.read'));
drop policy if exists payroll_items_manage on public.payroll_items;
create policy payroll_items_manage on public.payroll_items for all to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.manage') and exists(select 1 from public.payroll_runs r where r.id=payroll_run_id and r.status='draft')) with check(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.manage') and exists(select 1 from public.payroll_runs r where r.id=payroll_run_id and r.status='draft'));

-- Compensation and payroll values use a dedicated permission, separate from general HR directory access.
insert into public.permission_catalog(permission_key,description) values('hr.payroll.read','Read payroll amounts and bank/payment details') on conflict do nothing;
insert into public.role_permissions(role,permission_key) values('owner','hr.payroll.read'),('admin','hr.payroll.read') on conflict do nothing;
-- Restrict payroll table visibility to payroll readers rather than general HR readers.
drop policy if exists payroll_run_read on public.payroll_runs;
create policy payroll_run_read on public.payroll_runs for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.read'));
drop policy if exists payroll_items_read on public.payroll_items;
create policy payroll_items_read on public.payroll_items for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('hr.payroll.read'));

-- Compensation is sensitive; audit every change and keep it outside employee directory rows.
drop trigger if exists employee_compensation_audit on public.employee_compensation;
create or replace function public.audit_hr_compensation_change()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid; v_employee uuid; v_before jsonb; v_after jsonb;
begin
 if tg_op='INSERT' then v_org:=new.organization_id; v_employee:=new.employee_id; v_after:=to_jsonb(new);
 elsif tg_op='UPDATE' then v_org:=new.organization_id; v_employee:=new.employee_id; v_before:=to_jsonb(old); v_after:=to_jsonb(new);
 else v_org:=old.organization_id; v_employee:=old.employee_id; v_before:=to_jsonb(old); end if;
 insert into public.audit_logs(organization_id,actor_user_id,table_name,record_key,action,before_data,after_data)
 values(v_org,auth.uid(),'employee_compensation',v_employee::text,tg_op,v_before,v_after);
 if tg_op='DELETE' then return old; end if; return new;
end; $$;
create trigger employee_compensation_audit after insert or update or delete on public.employee_compensation for each row execute function public.audit_hr_compensation_change();
drop trigger if exists employee_compensation_touch on public.employee_compensation;
create trigger employee_compensation_touch before update on public.employee_compensation for each row execute function public.touch_updated_at();

-- Audit and updated-at triggers use the common foundation helpers.
do $$ declare t text; begin
 foreach t in array array['employees','employee_attendance','employee_leave_requests','payroll_runs'] loop
   execute format('drop trigger if exists %I_touch on public.%I',t,t);
   execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()',t,t);
   execute format('drop trigger if exists %I_audit on public.%I',t,t);
   execute format('create trigger %I_audit after insert or update or delete on public.%I for each row execute function public.audit_row_change()',t,t);
 end loop;
end $$;

drop trigger if exists payroll_periods_audit on public.payroll_periods;
create trigger payroll_periods_audit after insert or update or delete on public.payroll_periods for each row execute function public.audit_row_change();
drop trigger if exists payroll_items_audit on public.payroll_items;
create trigger payroll_items_audit after insert or update or delete on public.payroll_items for each row execute function public.audit_row_change();

revoke all on function public.decide_leave_request(uuid,text,text) from public,anon;
grant execute on function public.decide_leave_request(uuid,text,text) to authenticated;
revoke all on function public.transition_payroll_run(uuid,text) from public,anon;
revoke all on function public.create_payroll_run(uuid) from public,anon;
grant execute on function public.transition_payroll_run(uuid,text) to authenticated;
grant execute on function public.create_payroll_run(uuid) to authenticated;
revoke all on function public.refresh_payroll_totals(uuid) from public,anon,authenticated;
revoke all on function public.validate_hr_org_scope() from public,anon,authenticated;
revoke all on function public.guard_payroll_immutability() from public,anon,authenticated;
revoke all on function public.payroll_item_refresh_totals() from public,anon,authenticated;
revoke all on function public.audit_hr_compensation_change() from public,anon,authenticated;
