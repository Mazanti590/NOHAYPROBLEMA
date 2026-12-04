-- =========================================================
--  03b · BLACKJACK (crupier fijo, jugadores reales y bots)
--  carta 0..51 · valor = carta/4 (0=2 … 8=10, 9=J, 10=Q, 11=K, 12=A)
-- =========================================================
create table if not exists public.bj_tables (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  created_by uuid default auth.uid() references auth.users on delete set null,
  phase text not null default 'idle',      -- idle | betting | playing | done
  phase_at timestamptz not null default now(),
  round_no int not null default 0,
  dealer int[] not null default '{}',      -- cartas visibles del crupier
  to_act int,
  log text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.bj_private (
  table_id uuid primary key references public.bj_tables on delete cascade,
  deck int[] not null default '{}',
  hole int
);
create table if not exists public.bj_seats (
  table_id uuid not null references public.bj_tables on delete cascade,
  seat int not null check (seat between 0 and 4),
  user_id uuid references auth.users on delete cascade,
  bot_name text,
  bot_chips int not null default 1000,
  bet int not null default 0,
  cards int[] not null default '{}',
  status text not null default 'sitting',  -- sitting | bet | playing | stand | bust | bj
  result text,
  payout int not null default 0,
  leaving boolean not null default false,
  primary key (table_id, seat),
  unique (table_id, user_id)
);
alter table public.bj_tables enable row level security;
alter table public.bj_private enable row level security;
alter table public.bj_seats enable row level security;
drop policy if exists "bj tables read" on public.bj_tables;
create policy "bj tables read" on public.bj_tables for select to authenticated using (public.is_member());
drop policy if exists "bj seats read" on public.bj_seats;
create policy "bj seats read" on public.bj_seats for select to authenticated using (public.is_member());
grant select on public.bj_tables, public.bj_seats to anon, authenticated;

create or replace function public.bj_value(c int[]) returns int
language plpgsql immutable as $$
declare tot int := 0; aces int := 0; x int; r int;
begin
  foreach x in array coalesce(c, '{}') loop
    r := x / 4;
    if r = 12 then aces := aces + 1; tot := tot + 11;
    elsif r >= 8 then tot := tot + 10;
    else tot := tot + r + 2; end if;
  end loop;
  while tot > 21 and aces > 0 loop tot := tot - 10; aces := aces - 1; end loop;
  return tot;
end $$;

create or replace function public.bj_soft(c int[]) returns boolean
language sql immutable as $$
  select exists (select 1 from unnest(c) x where x / 4 = 12)
     and (select sum(case when x / 4 = 12 then 1 when x / 4 >= 8 then 10 else x / 4 + 2 end) from unnest(c) x) + 10 = public.bj_value(c)
$$;

create or replace function public.bj_log(t uuid, msg text) returns void language plpgsql as $$
begin
  update public.bj_tables set log = (log || msg)[greatest(1, coalesce(array_length(log, 1), 0) + 1 - 24):] where id = t;
end $$;

create or replace function public.bj_name(t uuid, s int) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(b.bot_name, split_part(p.name, ' ', 1), 'Jugador')
  from public.bj_seats b left join public.profiles p on p.id = b.user_id where b.table_id = t and b.seat = s
$$;

create or replace function public.bj_draw(t uuid) returns int language plpgsql as $$
declare d int[]; c int;
begin
  select deck into d from public.bj_private where table_id = t;
  if coalesce(array_length(d, 1), 0) < 1 then
    select array_agg(x order by random()) into d from generate_series(0, 51) x;
  end if;
  c := d[1];
  update public.bj_private set deck = d[2:] where table_id = t;
  return c;
end $$;

create or replace function public.bj_credit(t uuid, s int, amt int) returns void language plpgsql as $$
declare st public.bj_seats;
begin
  if amt = 0 then return; end if;
  select * into st from public.bj_seats where table_id = t and seat = s;
  if st.bot_name is not null then
    update public.bj_seats set bot_chips = bot_chips + amt where table_id = t and seat = s;
  else
    update public.wallets set chips = chips + amt, updated_at = now() where user_id = st.user_id;
  end if;
end $$;

create or replace function public.bj_next(t uuid, from_seat int) returns int language sql stable as $$
  select seat from public.bj_seats where table_id = t and status = 'playing' and seat > from_seat order by seat limit 1
$$;

create or replace function public.bj_finish(t uuid) returns void language plpgsql as $$
declare h int; dc int[]; dv int; dbj boolean; r record; pv int; pay int; res text;
begin
  select hole into h from public.bj_private where table_id = t;
  select dealer || h into dc from public.bj_tables where id = t;
  dbj := array_length(dc, 1) = 2 and public.bj_value(dc) = 21;
  if exists (select 1 from public.bj_seats where table_id = t and status in ('stand','playing')) then
    while public.bj_value(dc) < 17 loop dc := dc || public.bj_draw(t); end loop;
  end if;
  dv := public.bj_value(dc);
  update public.bj_tables set dealer = dc where id = t;
  perform public.bj_log(t, 'Crupier: ' || case when dbj then 'blackjack' when dv > 21 then 'se pasa (' || dv || ')' else dv::text end);
  for r in select * from public.bj_seats where table_id = t and bet > 0 loop
    pv := public.bj_value(r.cards);
    if r.status = 'bust' then pay := 0; res := 'Se pasó';
    elsif r.status = 'bj' and not dbj then pay := r.bet * 5 / 2; res := 'Blackjack';
    elsif r.status = 'bj' and dbj then pay := r.bet; res := 'Empate';
    elsif dbj then pay := 0; res := 'Pierde';
    elsif dv > 21 or pv > dv then pay := r.bet * 2; res := 'Gana';
    elsif pv = dv then pay := r.bet; res := 'Empate';
    else pay := 0; res := 'Pierde'; end if;
    perform public.bj_credit(t, r.seat, pay);
    update public.bj_seats set result = res, payout = pay, status = case when status = 'playing' then 'stand' else status end
     where table_id = t and seat = r.seat;
    perform public.bj_log(t, public.bj_name(t, r.seat) || ': ' || lower(res) || case when pay > r.bet then ' (+' || (pay - r.bet) || ')' else '' end);
  end loop;
  update public.bj_tables set phase = 'done', to_act = null, phase_at = now(), updated_at = now() where id = t;
end $$;

create or replace function public.bj_advance(t uuid, from_seat int) returns void language plpgsql as $$
declare nx int;
begin
  nx := public.bj_next(t, from_seat);
  if nx is null then perform public.bj_finish(t);
  else update public.bj_tables set to_act = nx, phase_at = now(), updated_at = now() where id = t; end if;
end $$;

create or replace function public.bj_deal(t uuid) returns void language plpgsql as $$
declare r record; d1 int; d2 int; up int;
begin
  -- los bots apuestan
  for r in select * from public.bj_seats where table_id = t and bot_name is not null and bet = 0 and not leaving loop
    if r.bot_chips < 10 then update public.bj_seats set bot_chips = 1000 where table_id = t and seat = r.seat; end if;
    update public.bj_seats set bet = least(bot_chips, (array[25,50,50,100,150])[1 + floor(random() * 5)::int]), status = 'bet'
     where table_id = t and seat = r.seat;
    update public.bj_seats set bot_chips = bot_chips - bet where table_id = t and seat = r.seat;
  end loop;
  insert into public.bj_private (table_id) values (t) on conflict (table_id) do update set deck = '{}';
  update public.bj_private set deck = (select array_agg(x order by random()) from generate_series(0, 51) x) where table_id = t;
  for r in select seat from public.bj_seats where table_id = t and bet > 0 order by seat loop
    update public.bj_seats set cards = array[public.bj_draw(t), public.bj_draw(t)], status = 'playing', result = null, payout = 0
     where table_id = t and seat = r.seat;
  end loop;
  d1 := public.bj_draw(t); d2 := public.bj_draw(t);
  update public.bj_private set hole = d2 where table_id = t;
  update public.bj_seats set status = 'bj' where table_id = t and status = 'playing' and public.bj_value(cards) = 21;
  update public.bj_tables set dealer = array[d1], phase = 'playing', round_no = round_no + 1, phase_at = now(), updated_at = now() where id = t;
  perform public.bj_log(t, '— Mano #' || (select round_no from public.bj_tables where id = t));
  up := d1 / 4;
  if (up = 12 or up >= 8) and public.bj_value(array[d1, d2]) = 21 then perform public.bj_finish(t); return; end if;
  perform public.bj_advance(t, -1);
end $$;

create or replace function public.bj_apply(t uuid, s int, action text) returns void language plpgsql as $$
declare st public.bj_seats; v int; w int;
begin
  select * into st from public.bj_seats where table_id = t and seat = s;
  if action = 'hit' then
    update public.bj_seats set cards = cards || public.bj_draw(t) where table_id = t and seat = s returning * into st;
    v := public.bj_value(st.cards);
    if v > 21 then
      update public.bj_seats set status = 'bust' where table_id = t and seat = s;
      perform public.bj_log(t, public.bj_name(t, s) || ' pide y se pasa (' || v || ')');
      perform public.bj_advance(t, s);
    elsif v = 21 then
      update public.bj_seats set status = 'stand' where table_id = t and seat = s;
      perform public.bj_log(t, public.bj_name(t, s) || ' llega a 21');
      perform public.bj_advance(t, s);
    else
      update public.bj_tables set phase_at = now(), updated_at = now() where id = t;
      perform public.bj_log(t, public.bj_name(t, s) || ' pide (' || v || ')');
    end if;
  elsif action = 'stand' then
    update public.bj_seats set status = 'stand' where table_id = t and seat = s;
    perform public.bj_log(t, public.bj_name(t, s) || ' se planta con ' || public.bj_value(st.cards));
    perform public.bj_advance(t, s);
  elsif action = 'double' then
    if array_length(st.cards, 1) <> 2 then raise exception 'Solo podés doblar con dos cartas'; end if;
    if st.bot_name is null then
      select chips into w from public.wallets where user_id = st.user_id for update;
      if w < st.bet then raise exception 'No te alcanzan las fichas para doblar'; end if;
      update public.wallets set chips = chips - st.bet where user_id = st.user_id;
    else
      update public.bj_seats set bot_chips = bot_chips - least(bot_chips, st.bet) where table_id = t and seat = s;
    end if;
    update public.bj_seats set bet = bet * 2, cards = cards || public.bj_draw(t) where table_id = t and seat = s returning * into st;
    v := public.bj_value(st.cards);
    update public.bj_seats set status = case when v > 21 then 'bust' else 'stand' end where table_id = t and seat = s;
    perform public.bj_log(t, public.bj_name(t, s) || ' dobla: ' || v || case when v > 21 then ' (se pasa)' else '' end);
    perform public.bj_advance(t, s);
  else raise exception 'Acción inválida'; end if;
end $$;

create or replace function public.bj_bot_move(t uuid, s int) returns void language plpgsql as $$
declare st public.bj_seats; v int; up int; soft boolean; a text;
begin
  select * into st from public.bj_seats where table_id = t and seat = s;
  select dealer[1] / 4 into up from public.bj_tables where id = t;
  up := case when up = 12 then 11 when up >= 8 then 10 else up + 2 end;
  v := public.bj_value(st.cards); soft := public.bj_soft(st.cards);
  if array_length(st.cards, 1) = 2 and v in (10, 11) and up < v then a := 'double';
  elsif soft then a := case when v >= 19 or (v = 18 and up <= 8) then 'stand' else 'hit' end;
  elsif v >= 17 then a := 'stand';
  elsif v between 13 and 16 then a := case when up <= 6 then 'stand' else 'hit' end;
  elsif v = 12 then a := case when up between 4 and 6 then 'stand' else 'hit' end;
  else a := 'hit'; end if;
  perform public.bj_apply(t, s, a);
end $$;

-- ---------- funciones que llama la página ----------
create or replace function public.bj_create(p_name text, p_bots int default 2) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid; i int; names text[] := array['Bot Mate','Bot Fernet','Bot Asado','Bot Bizcocho'];
begin
  perform public.poker_guard();
  perform public.wallet_me();
  insert into public.bj_tables (name) values (left(coalesce(nullif(trim(p_name), ''), 'Blackjack'), 40)) returning id into t;
  insert into public.bj_seats (table_id, seat, user_id) values (t, 0, auth.uid());
  for i in 1 .. least(greatest(coalesce(p_bots, 0), 0), 4) loop
    insert into public.bj_seats (table_id, seat, bot_name) values (t, i, names[i]);
  end loop;
  return t;
end $$;

create or replace function public.bj_sit(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.poker_guard(); perform public.wallet_me();
  perform 1 from public.bj_tables where id = t for update;
  if exists (select 1 from public.bj_seats where table_id = t and user_id = auth.uid()) then raise exception 'Ya estás en esta mesa'; end if;
  if exists (select 1 from public.bj_seats where table_id = t and seat = s) then raise exception 'Ese lugar está ocupado'; end if;
  insert into public.bj_seats (table_id, seat, user_id) values (t, s, auth.uid());
  update public.bj_tables set updated_at = now() where id = t;
end $$;

create or replace function public.bj_add_bot(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  perform public.poker_guard();
  perform 1 from public.bj_tables where id = t for update;
  if exists (select 1 from public.bj_seats where table_id = t and seat = s) then raise exception 'Ese lugar está ocupado'; end if;
  select n into nm from unnest(array['Bot Mate','Bot Fernet','Bot Asado','Bot Bizcocho','Bot Ponchito']) n
   where n not in (select coalesce(bot_name, '') from public.bj_seats where table_id = t) limit 1;
  insert into public.bj_seats (table_id, seat, bot_name) values (t, s, coalesce(nm, 'Bot'));
  update public.bj_tables set updated_at = now() where id = t;
end $$;

create or replace function public.bj_leave_seat(t uuid, s int) returns void language plpgsql as $$
declare ph text; st public.bj_seats;
begin
  select phase into ph from public.bj_tables where id = t;
  select * into st from public.bj_seats where table_id = t and seat = s;
  if st is null then return; end if;
  if ph in ('idle','done') or (ph = 'betting' and st.bet = 0) then
    delete from public.bj_seats where table_id = t and seat = s;
  elsif ph = 'betting' then
    perform public.bj_credit(t, s, st.bet);
    delete from public.bj_seats where table_id = t and seat = s;
  else
    update public.bj_seats set leaving = true where table_id = t and seat = s;
    if (select to_act from public.bj_tables where id = t) = s then perform public.bj_apply(t, s, 'stand');
    else update public.bj_seats set status = 'stand' where table_id = t and seat = s and status = 'playing'; end if;
  end if;
  update public.bj_tables set updated_at = now() where id = t;
end $$;

create or replace function public.bj_leave(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s int;
begin
  perform public.poker_guard();
  perform 1 from public.bj_tables where id = t for update;
  select seat into s from public.bj_seats where table_id = t and user_id = auth.uid();
  if s is not null then perform public.bj_leave_seat(t, s); end if;
end $$;

create or replace function public.bj_remove_bot(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.poker_guard();
  perform 1 from public.bj_tables where id = t for update;
  if exists (select 1 from public.bj_seats where table_id = t and seat = s and bot_name is not null) then perform public.bj_leave_seat(t, s); end if;
end $$;

create or replace function public.bj_bet(t uuid, p_amount int) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.bj_tables; s int; w int;
begin
  perform public.poker_guard(); perform public.wallet_me();
  select * into tb from public.bj_tables where id = t for update;
  if tb.phase not in ('idle','betting','done') then raise exception 'Esperá a que termine la mano'; end if;
  if p_amount < 10 or p_amount > 1000 then raise exception 'La apuesta va de 10 a 1.000'; end if;
  select seat into s from public.bj_seats where table_id = t and user_id = auth.uid();
  if s is null then raise exception 'Sentate primero'; end if;
  if tb.phase = 'done' then
    delete from public.bj_seats where table_id = t and leaving;
    update public.bj_seats set bet = 0, cards = '{}', status = 'sitting', result = null, payout = 0 where table_id = t;
    update public.bj_tables set dealer = '{}' where id = t;
  end if;
  if (select bet from public.bj_seats where table_id = t and seat = s) > 0 then raise exception 'Ya apostaste'; end if;
  select chips into w from public.wallets where user_id = auth.uid() for update;
  if w < p_amount then raise exception 'No te alcanzan las fichas'; end if;
  update public.wallets set chips = chips - p_amount, updated_at = now() where user_id = auth.uid();
  update public.bj_seats set bet = p_amount, status = 'bet', cards = '{}', result = null, payout = 0 where table_id = t and seat = s;
  if tb.phase <> 'betting' then
    update public.bj_tables set phase = 'betting', phase_at = now(), dealer = '{}' where id = t;
  end if;
  perform public.bj_log(t, public.bj_name(t, s) || ' apuesta ' || p_amount);
  update public.bj_tables set updated_at = now() where id = t;
  -- si ya apostaron todos los humanos, se reparte al toque
  if not exists (select 1 from public.bj_seats where table_id = t and user_id is not null and bet = 0 and not leaving) then
    perform public.bj_deal(t);
  end if;
end $$;

create or replace function public.bj_act(t uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.bj_tables; s int;
begin
  perform public.poker_guard();
  select * into tb from public.bj_tables where id = t for update;
  select seat into s from public.bj_seats where table_id = t and user_id = auth.uid();
  if tb.phase <> 'playing' or tb.to_act is distinct from s then raise exception 'No es tu turno'; end if;
  perform public.bj_apply(t, s, p_action);
end $$;

create or replace function public.bj_tick(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.bj_tables; st public.bj_seats; idle interval;
begin
  perform public.poker_guard();
  select * into tb from public.bj_tables where id = t for update skip locked;
  if tb.id is null then return; end if;
  idle := now() - tb.phase_at;
  if tb.phase = 'betting' and idle > interval '12 seconds' then
    perform public.bj_deal(t);
  elsif tb.phase = 'playing' and tb.to_act is not null then
    select * into st from public.bj_seats where table_id = t and seat = tb.to_act;
    if st.bot_name is not null and idle > interval '900 milliseconds' then perform public.bj_bot_move(t, st.seat);
    elsif st.user_id is not null and idle > interval '30 seconds' then perform public.bj_apply(t, st.seat, 'stand'); end if;
  elsif tb.phase = 'done' and idle > interval '7 seconds' then
    delete from public.bj_seats where table_id = t and leaving;
    update public.bj_seats set bet = 0, cards = '{}', status = 'sitting', result = null, payout = 0 where table_id = t;
    update public.bj_tables set phase = 'idle', dealer = '{}', phase_at = now(), updated_at = now() where id = t;
  end if;
end $$;

create or replace function public.bj_delete(t uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.poker_guard();
  delete from public.bj_tables where id = t and (created_by = auth.uid() or public.is_admin())
    and not exists (select 1 from public.bj_seats where table_id = t and bet > 0 and user_id is not null);
end $$;
