-- Todis: tabelle con permessi per ruolo (capo / dipendente / in attesa)

-- la vecchia tabella era aperta a chiunque: si chiude l'accesso
drop policy if exists allow_anon_read_write_store_state on public.todis_store_state;

create table public.employees (
  id text primary key,
  name text not null,
  dept text not null default 'Cassa',
  created_at timestamptz not null default now()
);

create table public.employee_private (
  employee_id text primary key references public.employees(id) on delete cascade,
  contract_hours numeric not null default 40,
  hourly_rate numeric not null default 0,
  phone text not null default '',
  annual_leave_days int not null default 26,
  bank_adjustments jsonb not null default '{}'::jsonb
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'attesa' check (role in ('capo','dipendente','attesa')),
  employee_id text unique references public.employees(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.settings (
  id int primary key default 1 check (id = 1),
  store_name text not null default 'Todis #142',
  staff_target_min numeric not null default 10,
  staff_target_max numeric not null default 12,
  shift_types jsonb
);
insert into public.settings (id) values (1);

create table public.schedules (
  week_key text not null,
  employee_id text not null references public.employees(id) on delete cascade,
  days text[] not null check (array_length(days,1) = 7),
  primary key (week_key, employee_id)
);

create table public.week_locks (week_key text primary key);

create table public.leave_days (
  employee_id text not null references public.employees(id) on delete cascade,
  day date not null,
  code text not null check (code in ('F','ML')),
  status text not null default 'richiesta' check (status in ('richiesta','approvata')),
  primary key (employee_id, day)
);

create table public.templates (name text primary key, cells jsonb not null);

create table public.cash_tx (
  id text primary key,
  type text not null check (type in ('income','variable','fixed')),
  date date not null,
  amount numeric not null check (amount >= 0),
  note text not null default ''
);

create table public.cash_closings (
  id text primary key,
  date date not null,
  cash numeric not null default 0,
  pos numeric not null default 0,
  vouchers numeric not null default 0,
  expected numeric,
  note text not null default ''
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  ts timestamptz not null default now(),
  actor text not null default '',
  action text not null,
  detail text not null default ''
);

create schema if not exists private;
grant usage on schema private to authenticated;

create function private.my_role() returns text language sql stable security definer set search_path = '' as
$$ select role from public.profiles where id = (select auth.uid()) $$;
create function private.my_employee() returns text language sql stable security definer set search_path = '' as
$$ select employee_id from public.profiles where id = (select auth.uid()) and role <> 'attesa' $$;

-- ogni nuova registrazione resta in attesa
create function private.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email,''), left(coalesce(new.raw_user_meta_data->>'full_name',''), 80));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- non si può togliere l'ultimo capo
create function private.keep_one_boss() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  if old.role = 'capo' and new.role <> 'capo'
     and not exists (select 1 from public.profiles where role = 'capo' and id <> old.id) then
    raise exception 'Deve restare almeno un capo';
  end if;
  return new;
end $$;
create trigger keep_one_boss before update on public.profiles
  for each row execute function private.keep_one_boss();

-- se un dipendente viene rimosso, il suo account perde l'accesso
create function private.revoke_on_employee_delete() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  update public.profiles set role = 'attesa' where employee_id = old.id and role = 'dipendente';
  return old;
end $$;
create trigger revoke_on_employee_delete before delete on public.employees
  for each row execute function private.revoke_on_employee_delete();

revoke execute on all functions in schema private from public, anon;
grant execute on function private.my_role(), private.my_employee() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['employees','employee_private','profiles','settings','schedules','week_locks',
                           'leave_days','templates','cash_tx','cash_closings','audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy capo_tutto on public.%I for all to authenticated
      using ((select private.my_role()) = 'capo') with check ((select private.my_role()) = 'capo')$p$, t);
  end loop;
  -- lettura per tutto il personale approvato
  foreach t in array array['employees','settings','schedules','week_locks'] loop
    execute format($p$create policy personale_legge on public.%I for select to authenticated
      using ((select private.my_role()) = 'dipendente')$p$, t);
  end loop;
end $$;

create policy proprio_profilo on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy propri_dati on public.employee_private for select to authenticated using (employee_id = (select private.my_employee()));
create policy proprie_ferie on public.leave_days for select to authenticated using (employee_id = (select private.my_employee()));
-- tutti vedono le assenze approvate, perché compaiono nella griglia turni
create policy assenze_in_griglia on public.leave_days for select to authenticated
  using (status = 'approvata' and (select private.my_role()) = 'dipendente');
create policy richiede_ferie on public.leave_days for insert to authenticated
  with check (employee_id = (select private.my_employee()) and code = 'F' and status = 'richiesta');
create policy annulla_richiesta on public.leave_days for delete to authenticated
  using (employee_id = (select private.my_employee()) and status = 'richiesta');

alter publication supabase_realtime add table public.employees, public.employee_private, public.profiles,
  public.settings, public.schedules, public.week_locks, public.leave_days, public.cash_tx, public.cash_closings;
