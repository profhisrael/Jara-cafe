-- ============================================================================
-- Food Co tickets — Supabase database setup
--
-- How to use: Supabase dashboard → SQL Editor → New query → paste ALL of this →
-- Run. It is safe to run again later (e.g. after an update): it never deletes data.
--
-- Security model
--   * Nobody writes to the tables directly. Every change goes through one of the
--     functions below, which check the caller's staff role and do the whole job
--     in one locked step (so a ticket can't be sold or admitted twice).
--   * Staff (active rows in `staff`) can read tickets. Admins can read the staff list.
--   * The public (no login) can read event details and prices, open ONE ticket by
--     its secret link (get_pass) and confirm they received it. They cannot list
--     tickets or see buyers' details.
-- ============================================================================

-- ---------------------------------------------------------------- tables
create table if not exists public.staff (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  email       text not null,
  role        text not null check (role in ('admin', 'sales', 'gate')),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.settings (
  id     text primary key,
  name   text not null default '',
  date   text not null default '',
  venue  text not null default ''
);

create table if not exists public.categories (
  id        text primary key,
  name      text not null,
  price     integer not null check (price >= 0),
  code      text not null unique check (code ~ '^[A-Z0-9]{1,8}$'),
  color     text not null default '#FDB913',
  perks     text not null default '',
  last_seq  integer not null default 0 check (last_seq >= 0)
);

create table if not exists public.tickets (
  token               text primary key,
  serial              text not null unique,
  category_id         text not null references public.categories (id),
  seq                 integer not null,
  sk                  bigint not null,              -- sort key: price, then number
  paper               boolean not null default false,
  status              text not null default 'unsold' check (status in ('unsold', 'paid', 'checked_in', 'void')),
  received            boolean not null default false,
  received_at         timestamptz,
  buyer_name          text,
  buyer_phone         text,
  phone_norm          text,
  buyer_email         text,
  payment_method      text,
  payment_ref         text,
  amount_paid         integer,
  note                text,
  paid_at             timestamptz,
  paid_by             uuid,
  paid_by_name        text,
  checked_in_at       timestamptz,
  checked_in_by       uuid,
  checked_in_by_name  text,
  created_at          timestamptz not null default now(),
  unique (category_id, seq)
);
create index if not exists tickets_pick_idx   on public.tickets (category_id, status, paper, seq);
create index if not exists tickets_sk_idx     on public.tickets (sk);
create index if not exists tickets_admit_idx  on public.tickets (status, checked_in_at desc);
create index if not exists tickets_phone_idx  on public.tickets (phone_norm);

create table if not exists public.ticket_log (
  id       bigint generated always as identity primary key,
  token    text not null references public.tickets (token) on delete cascade,
  action   text not null,
  detail   jsonb,
  by       uuid,
  by_name  text,
  at       timestamptz not null default now()
);
create index if not exists ticket_log_token_idx on public.ticket_log (token, at desc);

-- Starting data (only added if missing — your edits are kept when re-running).
insert into public.settings (id, name) values ('event', 'Food Co Food Festival') on conflict (id) do nothing;
insert into public.categories (id, name, price, code, color, perks) values
  ('p2000',  'Access Pass',  2000, 'FC',   '#FDB913', 'Entry to the festival grounds'),
  ('p5000',  'Classic',      5000, 'FC5',  '#F7931E', 'Entry + 1 drink'),
  ('p13000', 'Premium',     13000, 'FC13', '#E4572E', 'Entry + food voucher + drink'),
  ('p15000', 'Gold',        15000, 'FC15', '#D4AF37', 'Entry + food voucher + 2 drinks'),
  ('p40000', 'VIP',         40000, 'FC40', '#B388FF', 'VIP lounge, priority entry, food & drinks')
on conflict (id) do nothing;

-- ---------------------------------------------------------------- who is calling?
-- The caller's role if they are active staff, otherwise null.
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.staff where id = auth.uid() and active
$$;

create or replace function public._require(roles text[]) returns public.staff
language plpgsql stable security definer set search_path = public as $$
declare s public.staff;
begin
  select * into s from public.staff where id = auth.uid() and active;
  if s.id is null then raise exception 'You are not signed in as active staff' using errcode = '42501'; end if;
  if s.role <> 'admin' and not (s.role = any (roles)) then
    raise exception 'You don''t have permission to do that' using errcode = '42501';
  end if;
  return s;
end $$;

create or replace function public._clean(v text, max_len int) returns text
language sql immutable as $$ select nullif(left(btrim(coalesce(v, '')), max_len), '') $$;

create or replace function public._serial(code text, seq int) returns text
language sql immutable as $$ select code || '-' || lpad(seq::text, greatest(4, length(seq::text)), '0') $$;

create or replace function public._token() returns text
language sql volatile as $$ select replace(gen_random_uuid()::text, '-', '') $$;

create or replace function public._log(p_token text, p_action text, p_detail jsonb, s public.staff) returns void
language sql security definer set search_path = public as $$
  insert into public.ticket_log (token, action, detail, by, by_name) values (p_token, p_action, p_detail, s.id, s.name)
$$;

-- ---------------------------------------------------------------- read access (RLS)
alter table public.staff      enable row level security;
alter table public.settings   enable row level security;
alter table public.categories enable row level security;
alter table public.tickets    enable row level security;
alter table public.ticket_log enable row level security;

drop policy if exists staff_read on public.staff;
create policy staff_read on public.staff for select to authenticated
  using (id = auth.uid() or public.my_role() = 'admin');

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select to anon, authenticated using (true);

drop policy if exists categories_read on public.categories;
create policy categories_read on public.categories for select to anon, authenticated using (true);

drop policy if exists tickets_read on public.tickets;
create policy tickets_read on public.tickets for select to authenticated using (public.my_role() is not null);

drop policy if exists ticket_log_read on public.ticket_log;
create policy ticket_log_read on public.ticket_log for select to authenticated using (public.my_role() is not null);

-- Reading only. All writes go through the functions below.
revoke all on public.staff, public.settings, public.categories, public.tickets, public.ticket_log from anon, authenticated;
grant select on public.settings, public.categories to anon, authenticated;
grant select on public.staff, public.tickets, public.ticket_log to authenticated;

-- ---------------------------------------------------------------- first-time setup
create or replace function public.needs_setup() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.staff)
$$;

-- The very first signed-in user becomes admin. After that, nobody can use this again.
create or replace function public.first_setup(p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  lock table public.staff in exclusive mode;
  if exists (select 1 from public.staff) then
    raise exception 'Setup was already done. Ask the admin for an account.' using errcode = '42501';
  end if;
  select email into v_email from auth.users where id = auth.uid();
  insert into public.staff (id, name, email, role)
    values (auth.uid(), coalesce(public._clean(p_name, 40), 'Admin'), coalesce(v_email, ''), 'admin');
end $$;

-- ---------------------------------------------------------------- staff (admin)
-- The app creates the login first (email + password), then calls this to give it a role.
create or replace function public.add_staff(p_uid uuid, p_name text, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  perform public._require('{}');
  if p_role not in ('admin', 'sales', 'gate') then raise exception 'Choose a role'; end if;
  select email into v_email from auth.users where id = p_uid;
  if v_email is null then raise exception 'That login does not exist'; end if;
  if exists (select 1 from public.staff where id = p_uid) then raise exception 'That person is already staff'; end if;
  insert into public.staff (id, name, email, role)
    values (p_uid, coalesce(public._clean(p_name, 40), 'Staff'), v_email, p_role);
end $$;

create or replace function public.update_staff(p_uid uuid, p_role text default null, p_active boolean default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require('{}');
  if p_uid = auth.uid() and (coalesce(p_role, 'admin') <> 'admin' or p_active is false) then
    raise exception 'You can''t remove your own admin access' using errcode = '42501';
  end if;
  if p_role is not null and p_role not in ('admin', 'sales', 'gate') then raise exception 'Choose a role'; end if;
  update public.staff set role = coalesce(p_role, role), active = coalesce(p_active, active) where id = p_uid;
  if not found then raise exception 'Staff member not found'; end if;
end $$;

-- Admin sets a new password for a staff member who forgot theirs.
create or replace function public.set_staff_password(p_uid uuid, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._require('{}');
  if char_length(coalesce(p_password, '')) < 6 then raise exception 'Password must be at least 6 characters'; end if;
  if not exists (select 1 from public.staff where id = p_uid) then raise exception 'Staff member not found'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
    where id = p_uid;
end $$;

-- ---------------------------------------------------------------- event & prices (admin)
create or replace function public.save_event(p_name text, p_date text, p_venue text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require('{}');
  insert into public.settings (id, name, date, venue)
    values ('event', coalesce(public._clean(p_name, 120), ''), coalesce(public._clean(p_date, 120), ''), coalesce(public._clean(p_venue, 120), ''))
  on conflict (id) do update set name = excluded.name, date = excluded.date, venue = excluded.venue;
end $$;

create or replace function public.update_category(p_id text, p_name text, p_color text, p_perks text, p_code text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c public.categories; v_code text;
begin
  perform public._require('{}');
  select * into c from public.categories where id = p_id for update;
  if c.id is null then raise exception 'Price not found'; end if;
  v_code := upper(regexp_replace(coalesce(p_code, c.code), '[^A-Za-z0-9]', '', 'g'));
  if v_code = '' then raise exception 'Serial code needs at least one letter or number'; end if;
  if left(v_code, 8) <> c.code then
    if c.last_seq > 0 then raise exception 'Serial code can''t change after tickets have been generated'; end if;
    if exists (select 1 from public.categories where code = left(v_code, 8) and id <> p_id) then
      raise exception 'Another price already uses that code';
    end if;
  end if;
  update public.categories set
    name = coalesce(public._clean(p_name, 40), 'Ticket'),
    color = coalesce(public._clean(p_color, 9), '#FDB913'),
    perks = coalesce(left(coalesce(p_perks, ''), 200), ''),
    code = left(v_code, 8)
  where id = p_id;
end $$;

-- ---------------------------------------------------------------- generate serials (admin)
create or replace function public.generate_tickets(p_category text, p_qty int, p_paper boolean) returns json
language plpgsql security definer set search_path = public as $$
declare c public.categories; v_start int;
begin
  perform public._require('{}');
  if p_qty is null or p_qty < 1 or p_qty > 2000 then raise exception 'Quantity must be 1–2000'; end if;
  update public.categories set last_seq = last_seq + p_qty where id = p_category returning * into c;
  if c.id is null then raise exception 'Price not found'; end if;
  v_start := c.last_seq - p_qty + 1;
  insert into public.tickets (token, serial, category_id, seq, sk, paper)
    select public._token(), public._serial(c.code, n), c.id, n, c.price::bigint * 100000 + n, coalesce(p_paper, false)
    from generate_series(v_start, c.last_seq) as n;
  return json_build_object('created', p_qty, 'first', public._serial(c.code, v_start), 'last', public._serial(c.code, c.last_seq));
end $$;

-- ---------------------------------------------------------------- confirm payment (sales)
-- p: buyer_name, buyer_phone, buyer_email, payment_method, payment_ref, amount_paid, note, category_id
-- p_serials: for a paper ticket, the typed serial in the forms it might be stored as (FC-0120 …).
--            Empty = give the next free DIGITAL serial at that price (never a printed one);
--            if none are spare, create the next number after everything already made.
create or replace function public.sell(p jsonb, p_serials text[] default null) returns public.tickets
language plpgsql security definer set search_path = public as $$
declare
  s public.staff := public._require('{sales}');
  t public.tickets; c public.categories;
  v_name text := public._clean(p->>'buyer_name', 80);
  v_method text := public._clean(p->>'payment_method', 30);
  v_phone text := public._clean(p->>'buyer_phone', 30);
  v_amount int; v_new boolean := false;
begin
  if v_name is null then raise exception 'Enter the buyer''s name'; end if;
  if v_method is null then raise exception 'Choose how they paid'; end if;

  if coalesce(array_length(p_serials, 1), 0) > 0 then
    select * into t from public.tickets where serial = any (p_serials) limit 1 for update;
    if t.token is null then raise exception 'No ticket with that serial'; end if;
    if t.status <> 'unsold' then raise exception '% is already %', t.serial, replace(t.status, '_', ' '); end if;
  else
    select * into t from public.tickets
      where category_id = p->>'category_id' and status = 'unsold' and not paper
      order by seq limit 1 for update skip locked;
    if t.token is null then
      update public.categories set last_seq = last_seq + 1
        where id = p->>'category_id' and last_seq > 0 returning * into c;
      if c.id is null then
        select * into c from public.categories where id = p->>'category_id';
        if c.id is null then raise exception 'Pick a ticket price first'; end if;
        raise exception 'Generate the printed paper tickets for % in Admin first, so new digital serials don''t clash with printed ones', c.name;
      end if;
      insert into public.tickets (token, serial, category_id, seq, sk, paper)
        values (public._token(), public._serial(c.code, c.last_seq), c.id, c.last_seq, c.price::bigint * 100000 + c.last_seq, false)
        returning * into t;
      v_new := true;
    end if;
  end if;

  select * into c from public.categories where id = t.category_id;
  v_amount := coalesce(nullif(p->>'amount_paid', '')::numeric::int, c.price);
  if v_amount < 0 then raise exception 'Amount can''t be negative'; end if;

  update public.tickets set
    status = 'paid', buyer_name = v_name, buyer_phone = v_phone,
    phone_norm = nullif(regexp_replace(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g'), '^234', '0'), ''),
    buyer_email = public._clean(p->>'buyer_email', 120), payment_method = v_method,
    payment_ref = public._clean(p->>'payment_ref', 80), amount_paid = v_amount, note = public._clean(p->>'note', 200),
    paid_at = now(), paid_by = s.id, paid_by_name = s.name
  where token = t.token returning * into t;

  perform public._log(t.token, 'payment_confirmed',
    jsonb_build_object('method', v_method, 'ref', t.payment_ref, 'amount', v_amount, 'new_serial', v_new), s);
  return t;
end $$;

-- ---------------------------------------------------------------- corrections (admin)
create or replace function public.undo_sale(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.staff := public._require('{}'); t public.tickets;
begin
  select * into t from public.tickets where token = p_token for update;
  if t.token is null then raise exception 'Ticket not found'; end if;
  if t.status = 'checked_in' then raise exception 'Already used at the gate'; end if;
  if t.status <> 'paid' then raise exception 'This ticket isn''t sold'; end if;
  update public.tickets set status = 'unsold', buyer_name = null, buyer_phone = null, phone_norm = null, buyer_email = null,
    payment_method = null, payment_ref = null, amount_paid = null, note = null, paid_at = null, paid_by = null,
    paid_by_name = null, received = false, received_at = null
  where token = p_token;
  perform public._log(p_token, 'reset_to_unsold', null, s);
end $$;

create or replace function public.void_ticket(p_token text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.staff := public._require('{}'); t public.tickets;
begin
  select * into t from public.tickets where token = p_token for update;
  if t.token is null then raise exception 'Ticket not found'; end if;
  if t.status = 'checked_in' then raise exception 'Already used at the gate'; end if;
  update public.tickets set status = 'void' where token = p_token;
  perform public._log(p_token, 'voided', jsonb_build_object('reason', public._clean(p_reason, 200)), s);
end $$;

-- ---------------------------------------------------------------- gate
-- Only paid → checked_in, once. Two gate phones scanning together: one wins, the other is told.
create or replace function public.admit(p_token text) returns public.tickets
language plpgsql security definer set search_path = public as $$
declare s public.staff := public._require('{gate}'); t public.tickets;
begin
  update public.tickets set status = 'checked_in', checked_in_at = now(), checked_in_by = s.id, checked_in_by_name = s.name
    where token = p_token and status = 'paid' returning * into t;
  if t.token is null then
    select * into t from public.tickets where token = p_token;
    if t.token is null then raise exception 'Ticket not found'; end if;
    raise exception 'Cannot admit: ticket is %', replace(t.status, '_', ' ');
  end if;
  perform public._log(p_token, 'checked_in', null, s);
  return t;
end $$;

-- ---------------------------------------------------------------- counts (staff)
create or replace function public.get_stats()
returns table (category_id text, unsold int, digital_left int, paid int, checked_in int, voided int, received int, revenue bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require('{sales,gate}');
  return query
    select c.id,
      count(t.token) filter (where t.status = 'unsold')::int,
      count(t.token) filter (where t.status = 'unsold' and not t.paper)::int,
      count(t.token) filter (where t.status = 'paid')::int,
      count(t.token) filter (where t.status = 'checked_in')::int,
      count(t.token) filter (where t.status = 'void')::int,
      count(t.token) filter (where t.received)::int,
      coalesce(sum(t.amount_paid) filter (where t.status in ('paid', 'checked_in')), 0)::bigint
    from public.categories c left join public.tickets t on t.category_id = c.id
    group by c.id;
end $$;

-- ---------------------------------------------------------------- reset (admin)
-- Deletes every ticket, sale, receipt and check-in, and restarts numbering at 0001.
-- Keeps staff accounts, event details and prices.
create or replace function public.reset_all_ticket_data() returns json
language plpgsql security definer set search_path = public as $$
declare v_tickets int; v_logs int;
begin
  perform public._require('{}');
  delete from public.ticket_log where true;
  get diagnostics v_logs = row_count;
  delete from public.tickets where true;
  get diagnostics v_tickets = row_count;
  update public.categories set last_seq = 0 where true;
  return json_build_object('deleted', v_tickets, 'logs', v_logs);
end $$;

-- ---------------------------------------------------------------- buyer's ticket page (public)
-- Opens exactly one ticket by its secret link. Shows no phone, email or payment details.
create or replace function public.get_pass(p_token text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'serial', serial, 'category_id', category_id, 'status', status, 'received', received,
    'received_at', received_at, 'paid_at', paid_at, 'checked_in_at', checked_in_at,
    'holder', split_part(coalesce(buyer_name, ''), ' ', 1))
  from public.tickets where token = p_token
$$;

create or replace function public.confirm_receipt(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.tickets set received = true, received_at = now()
    where token = p_token and status in ('paid', 'checked_in') and not received;
  return found;
end $$;

-- ---------------------------------------------------------------- who may call what
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'my_role', '_require', '_clean', '_serial', '_token', '_log', 'needs_setup', 'first_setup', 'add_staff',
      'update_staff', 'set_staff_password', 'save_event', 'update_category', 'generate_tickets', 'sell', 'undo_sale',
      'void_ticket', 'admit', 'get_stats', 'reset_all_ticket_data', 'get_pass', 'confirm_receipt')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function public.needs_setup(), public.get_pass(text), public.confirm_receipt(text) to anon, authenticated;
grant execute on function
  public.my_role(), public.first_setup(text), public.add_staff(uuid, text, text), public.update_staff(uuid, text, boolean),
  public.set_staff_password(uuid, text), public.save_event(text, text, text), public.update_category(text, text, text, text, text),
  public.generate_tickets(text, int, boolean), public.sell(jsonb, text[]), public.undo_sale(text), public.void_ticket(text, text),
  public.admit(text), public.get_stats(), public.reset_all_ticket_data()
to authenticated;

-- Tell the API about the new tables and functions straight away.
notify pgrst, 'reload schema';
