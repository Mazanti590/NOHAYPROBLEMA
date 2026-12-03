-- =========================================================
--  NO HAY PROBLEMA · MESA DE PÓKER (Texas Hold'em, fichas ficticias)
--  Pegá TODO esto en Supabase → SQL Editor → New query → Run
--  (se puede correr más de una vez sin romper nada)
-- =========================================================

-- ---------- tablas ----------
create table if not exists public.poker_tables (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  created_by uuid default auth.uid() references auth.users on delete set null,
  sb int not null default 10,
  bb int not null default 20,
  start_stack int not null default 1000,
  hand_no int not null default 0,
  dealer int not null default -1,
  street text not null default 'idle',          -- idle | preflop | flop | turn | river | showdown
  board int[] not null default '{}',
  pot int not null default 0,                    -- fichas de calles anteriores
  current_bet int not null default 0,
  min_raise int not null default 20,
  to_act int,
  last_action_at timestamptz not null default now(),
  results jsonb,
  log text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.poker_seats (
  table_id uuid not null references public.poker_tables on delete cascade,
  seat int not null check (seat between 0 and 7),
  user_id uuid references auth.users on delete cascade,
  bot_name text,
  stack int not null default 0,
  bet int not null default 0,          -- apostado en esta calle
  committed int not null default 0,    -- apostado en toda la mano
  status text not null default 'out',  -- out | active | folded | allin
  acted boolean not null default false,
  leaving boolean not null default false,
  last_action text,
  primary key (table_id, seat),
  unique (table_id, user_id)
);

-- mazo: nadie lo puede leer (solo las funciones del servidor)
create table if not exists public.poker_private (
  table_id uuid primary key references public.poker_tables on delete cascade,
  deck int[] not null default '{}'
);

-- cartas propias: cada uno ve SOLO las suyas
create table if not exists public.poker_hole (
  table_id uuid not null references public.poker_tables on delete cascade,
  seat int not null,
  user_id uuid,
  cards int[] not null,
  primary key (table_id, seat)
);

alter table public.poker_tables  enable row level security;
alter table public.poker_seats   enable row level security;
alter table public.poker_private enable row level security;
alter table public.poker_hole    enable row level security;

drop policy if exists "poker tables read" on public.poker_tables;
create policy "poker tables read" on public.poker_tables for select to authenticated using (public.is_member());
drop policy if exists "poker seats read" on public.poker_seats;
create policy "poker seats read" on public.poker_seats for select to authenticated using (public.is_member());
drop policy if exists "poker hole own" on public.poker_hole;
create policy "poker hole own" on public.poker_hole for select to authenticated using (user_id = auth.uid());
-- sin políticas de escritura: todo pasa por las funciones de abajo

-- ---------- evaluación de manos ----------
-- carta = 0..51 · valor = carta/4 (0 = 2 … 12 = As) · palo = carta%4
create or replace function public.poker_eval5(c int[]) returns bigint
language plpgsql immutable as $$
declare rk int[]; cn int[]; flush boolean; straight boolean := false; hi int; cat int; sc bigint := 0; i int;
begin
  select array_agg(r order by n desc, r desc), array_agg(n order by n desc, r desc) into rk, cn
  from (select x / 4 as r, count(*)::int as n from unnest(c) x group by 1) q;
  select count(distinct x % 4) = 1 into flush from unnest(c) x;
  if array_length(rk, 1) = 5 then
    if rk[1] - rk[5] = 4 then straight := true; hi := rk[1];
    elsif rk = array[12, 3, 2, 1, 0] then straight := true; hi := 3; end if;
  end if;
  if straight and flush then cat := 8;
  elsif cn[1] = 4 then cat := 7;
  elsif cn[1] = 3 and cn[2] = 2 then cat := 6;
  elsif flush then cat := 5;
  elsif straight then cat := 4;
  elsif cn[1] = 3 then cat := 3;
  elsif cn[1] = 2 and cn[2] = 2 then cat := 2;
  elsif cn[1] = 2 then cat := 1;
  else cat := 0; end if;
  if straight then return cat::bigint * 371293 + hi; end if;
  for i in 1 .. array_length(rk, 1) loop sc := sc * 13 + rk[i]; end loop;
  for i in array_length(rk, 1) + 1 .. 5 loop sc := sc * 13; end loop;
  return cat::bigint * 371293 + sc;
end $$;

create or replace function public.poker_best(c int[]) returns bigint
language plpgsql immutable as $$
declare n int := coalesce(array_length(c, 1), 0); best bigint := -1; i int; j int; s bigint;
begin
  if n < 5 then return -1; end if;
  if n = 5 then return public.poker_eval5(c); end if;
  for i in 1 .. n loop
    for j in i .. n loop
      if n = 6 and j <> i then continue; end if;
      if n = 7 and j = i then continue; end if;
      if n > 7 then continue; end if;
      select public.poker_eval5(array_agg(c[k] order by k)) into s
      from generate_subscripts(c, 1) k where k <> i and k <> j;
      if s > best then best := s; end if;
    end loop;
  end loop;
  return best;
end $$;

create or replace function public.poker_hand_name(sc bigint) returns text
language sql immutable as $$
  select case
    when sc >= 8 * 371293 + 12 then 'Escalera real'
    else (array['Carta alta','Par','Doble par','Trío','Escalera','Color','Full','Póker','Escalera de color'])[(sc / 371293)::int + 1]
  end
$$;

-- ---------- utilidades internas ----------
create or replace function public.poker_next(t uuid, from_seat int, sts text[]) returns int
language sql stable as $$
  select seat from public.poker_seats where table_id = t and status = any(sts)
  order by (seat - from_seat - 1 + 16) % 8 limit 1
$$;

create or replace function public.poker_need(t uuid, from_seat int) returns int
language sql stable as $$
  select s.seat from public.poker_seats s join public.poker_tables tb on tb.id = s.table_id
  where s.table_id = t and s.status = 'active' and (not s.acted or s.bet < tb.current_bet)
  order by (s.seat - from_seat - 1 + 16) % 8 limit 1
$$;

create or replace function public.poker_name(t uuid, s int) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(ps.bot_name, split_part(p.name, ' ', 1), 'Jugador')
  from public.poker_seats ps left join public.profiles p on p.id = ps.user_id
  where ps.table_id = t and ps.seat = s
$$;

create or replace function public.poker_log(t uuid, msg text) returns void
language plpgsql as $$
begin
  update public.poker_tables
     set log = (log || msg)[greatest(1, coalesce(array_length(log, 1), 0) + 1 - 29):]
   where id = t;
end $$;

create or replace function public.poker_post(t uuid, s int, amt int) returns void
language plpgsql as $$
begin
  update public.poker_seats
     set bet = bet + least(amt, stack), committed = committed + least(amt, stack),
         status = case when stack <= amt then 'allin' else status end,
         stack = stack - least(amt, stack)
   where table_id = t and seat = s;
end $$;

-- ---------- motor ----------
create or replace function public.poker_award_single(t uuid) returns void
language plpgsql as $$
declare w int; total int;
begin
  select seat into w from public.poker_seats where table_id = t and status in ('active','allin') limit 1;
  select tb.pot + coalesce((select sum(bet) from public.poker_seats where table_id = t), 0) into total
  from public.poker_tables tb where tb.id = t;
  update public.poker_seats set stack = stack + total where table_id = t and seat = w;
  update public.poker_seats set bet = 0 where table_id = t;
  update public.poker_tables
     set pot = 0, street = 'showdown', to_act = null, current_bet = 0, last_action_at = now(), updated_at = now(),
         results = jsonb_build_object('winners', jsonb_build_array(jsonb_build_object('seat', w, 'amount', total, 'hand', null)), 'shown', '[]'::jsonb)
   where id = t;
  perform public.poker_log(t, public.poker_name(t, w) || ' se lleva ' || total);
end $$;

create or replace function public.poker_showdown(t uuid) returns void
language plpgsql as $$
declare tb public.poker_tables; r record; lvl int; prev int := 0; part int; best bigint; nw int; share int; rem int;
        scores bigint[] := array_fill(-1::bigint, array[8]); won int[] := array_fill(0, array[8]);
        winners jsonb := '[]'; shown jsonb := '[]'; k int; first boolean;
begin
  select * into tb from public.poker_tables where id = t;
  for r in select s.seat, h.cards from public.poker_seats s join public.poker_hole h on h.table_id = s.table_id and h.seat = s.seat
           where s.table_id = t and s.status in ('active','allin') loop
    scores[r.seat + 1] := public.poker_best(r.cards || tb.board);
    shown := shown || jsonb_build_object('seat', r.seat, 'cards', to_jsonb(r.cards), 'hand', public.poker_hand_name(scores[r.seat + 1]));
  end loop;
  for lvl in select distinct committed from public.poker_seats where table_id = t and committed > 0 order by 1 loop
    select coalesce(sum(least(committed, lvl) - least(committed, prev)), 0) into part from public.poker_seats where table_id = t;
    select max(scores[seat + 1]) into best from public.poker_seats
     where table_id = t and status in ('active','allin') and committed >= lvl;
    if best is null then  -- nadie elegible: vuelve al que más puso de los que siguen
      select seat into k from public.poker_seats where table_id = t and status in ('active','allin') order by committed desc limit 1;
      won[k + 1] := won[k + 1] + part;
    else
      select count(*) into nw from public.poker_seats
       where table_id = t and status in ('active','allin') and committed >= lvl and scores[seat + 1] = best;
      share := part / nw; rem := part % nw; first := true;
      for k in select seat from public.poker_seats
                where table_id = t and status in ('active','allin') and committed >= lvl and scores[seat + 1] = best
                order by (seat - tb.dealer - 1 + 16) % 8 loop
        won[k + 1] := won[k + 1] + share + case when first then rem else 0 end; first := false;
      end loop;
    end if;
    prev := lvl;
  end loop;
  for k in 0 .. 7 loop
    if won[k + 1] > 0 then
      update public.poker_seats set stack = stack + won[k + 1] where table_id = t and seat = k;
      winners := winners || jsonb_build_object('seat', k, 'amount', won[k + 1], 'hand', public.poker_hand_name(scores[k + 1]));
      perform public.poker_log(t, public.poker_name(t, k) || ' gana ' || won[k + 1] || ' con ' || lower(public.poker_hand_name(scores[k + 1])));
    end if;
  end loop;
  update public.poker_seats set bet = 0 where table_id = t;
  update public.poker_tables set pot = 0, street = 'showdown', to_act = null, current_bet = 0,
         results = jsonb_build_object('winners', winners, 'shown', shown), last_action_at = now(), updated_at = now()
   where id = t;
end $$;

create or replace function public.poker_progress(t uuid) returns void
language plpgsql as $$
declare tb public.poker_tables; alive int; act int; owing boolean; nxt int; d int[];
begin
  loop
    select * into tb from public.poker_tables where id = t;
    select count(*) filter (where status in ('active','allin')), count(*) filter (where status = 'active'),
           bool_or(status = 'active' and bet < tb.current_bet)
      into alive, act, owing from public.poker_seats where table_id = t;
    if alive <= 1 then perform public.poker_award_single(t); return; end if;
    nxt := public.poker_need(t, coalesce(tb.to_act, tb.dealer));
    if nxt is not null and not (act <= 1 and not coalesce(owing, false)) then
      update public.poker_tables set to_act = nxt, last_action_at = now(), updated_at = now() where id = t;
      return;
    end if;
    -- terminó la ronda de apuestas
    update public.poker_tables
       set pot = pot + coalesce((select sum(bet) from public.poker_seats where table_id = t), 0),
           current_bet = 0, min_raise = bb, to_act = null
     where id = t;
    update public.poker_seats set bet = 0, acted = false, last_action = case when status = 'active' then null else last_action end
     where table_id = t;
    if tb.street = 'river' then perform public.poker_showdown(t); return; end if;
    select deck into d from public.poker_private where table_id = t;
    if tb.street = 'preflop' then
      update public.poker_tables set street = 'flop', board = d[1:3] where id = t; d := d[4:];
      perform public.poker_log(t, '— Flop');
    elsif tb.street = 'flop' then
      update public.poker_tables set street = 'turn', board = board || d[1] where id = t; d := d[2:];
      perform public.poker_log(t, '— Turn');
    else
      update public.poker_tables set street = 'river', board = board || d[1] where id = t; d := d[2:];
      perform public.poker_log(t, '— River');
    end if;
    update public.poker_private set deck = d where table_id = t;
  end loop;
end $$;

create or replace function public.poker_start_hand(t uuid) returns void
language plpgsql as $$
declare tb public.poker_tables; n int; sbs int; bbs int; d int[]; r record;
begin
  select * into tb from public.poker_tables where id = t;
  delete from public.poker_seats where table_id = t and leaving;
  delete from public.poker_hole where table_id = t;
  update public.poker_seats
     set status = case when stack > 0 then 'active' else 'out' end, bet = 0, committed = 0, acted = false, last_action = null
   where table_id = t;
  select count(*) into n from public.poker_seats where table_id = t and status = 'active';
  if n < 2 then
    update public.poker_tables set street = 'idle', to_act = null, board = '{}', pot = 0, current_bet = 0,
           last_action_at = now(), updated_at = now() where id = t;
    return;
  end if;
  tb.dealer := public.poker_next(t, tb.dealer, array['active']);
  if n = 2 then sbs := tb.dealer; else sbs := public.poker_next(t, tb.dealer, array['active']); end if;
  bbs := public.poker_next(t, sbs, array['active']);
  select array_agg(c order by random()) into d from generate_series(0, 51) c;
  for r in select seat, user_id from public.poker_seats where table_id = t and status = 'active' order by seat loop
    insert into public.poker_hole (table_id, seat, user_id, cards) values (t, r.seat, r.user_id, array[d[1], d[2]]);
    d := d[3:];
  end loop;
  insert into public.poker_private (table_id, deck) values (t, d)
    on conflict (table_id) do update set deck = excluded.deck;
  perform public.poker_post(t, sbs, tb.sb);
  perform public.poker_post(t, bbs, tb.bb);
  update public.poker_seats set last_action = 'Ciega ' || bet where table_id = t and seat in (sbs, bbs);
  update public.poker_tables
     set hand_no = hand_no + 1, dealer = tb.dealer, street = 'preflop', board = '{}', pot = 0,
         current_bet = greatest(tb.bb, (select max(bet) from public.poker_seats where table_id = t)),
         min_raise = tb.bb, results = null, to_act = bbs, last_action_at = now(), updated_at = now()
   where id = t;
  perform public.poker_log(t, 'Mano #' || (tb.hand_no + 1));
  perform public.poker_progress(t);
end $$;

create or replace function public.poker_apply(t uuid, s int, action text, amt int) returns void
language plpgsql as $$
declare tb public.poker_tables; st public.poker_seats; tocall int; maxto int; inc int; a int; label text;
begin
  select * into tb from public.poker_tables where id = t;
  select * into st from public.poker_seats where table_id = t and seat = s;
  tocall := greatest(tb.current_bet - st.bet, 0);
  maxto := st.bet + st.stack;
  if action = 'allin' then action := 'raise'; amt := maxto; end if;
  if action = 'raise' and least(amt, maxto) <= tb.current_bet then action := 'call'; end if;
  if action = 'call' and tocall = 0 then action := 'check'; end if;

  if action = 'fold' then
    update public.poker_seats set status = 'folded', acted = true, last_action = 'Se tira' where table_id = t and seat = s;
    label := 'se tira';
  elsif action = 'check' then
    if tocall > 0 then raise exception 'No podés pasar: tenés que pagar %', tocall; end if;
    update public.poker_seats set acted = true, last_action = 'Pasa' where table_id = t and seat = s;
    label := 'pasa';
  elsif action = 'call' then
    a := least(tocall, st.stack);
    update public.poker_seats
       set stack = stack - a, bet = bet + a, committed = committed + a, acted = true,
           status = case when stack - a = 0 then 'allin' else status end,
           last_action = case when stack - a = 0 then 'All-in' else 'Paga ' || a end
     where table_id = t and seat = s;
    label := case when st.stack - a = 0 then 'va all-in con ' || a else 'paga ' || a end;
  elsif action = 'raise' then
    amt := least(amt, maxto);
    if amt < tb.current_bet + tb.min_raise and amt < maxto then
      raise exception 'La subida mínima es a %', tb.current_bet + tb.min_raise;
    end if;
    inc := amt - tb.current_bet;
    a := amt - st.bet;
    update public.poker_tables set current_bet = amt, min_raise = greatest(min_raise, inc) where id = t;
    update public.poker_seats set acted = false where table_id = t and seat <> s and status = 'active';
    update public.poker_seats
       set stack = stack - a, bet = amt, committed = committed + a, acted = true,
           status = case when stack - a = 0 then 'allin' else status end,
           last_action = case when stack - a = 0 then 'All-in ' || amt when tb.current_bet = 0 then 'Apuesta ' || amt else 'Sube a ' || amt end
     where table_id = t and seat = s;
    label := case when st.stack - a = 0 then 'va all-in (' || amt || ')' when tb.current_bet = 0 then 'apuesta ' || amt else 'sube a ' || amt end;
  else
    raise exception 'Acción inválida';
  end if;
  perform public.poker_log(t, public.poker_name(t, s) || ' ' || label);
  update public.poker_tables set to_act = s where id = t;
  perform public.poker_progress(t);
end $$;

create or replace function public.poker_bot_move(t uuid, s int) returns void
language plpgsql as $$
declare tb public.poker_tables; st public.poker_seats; h int[]; r1 int; r2 int; str numeric; sc bigint; cat int;
        tocall int; potnow int; target int;
begin
  select * into tb from public.poker_tables where id = t;
  select * into st from public.poker_seats where table_id = t and seat = s;
  select cards into h from public.poker_hole where table_id = t and seat = s;
  r1 := greatest(h[1] / 4, h[2] / 4); r2 := least(h[1] / 4, h[2] / 4);
  if tb.street = 'preflop' then
    str := (r1 * 2 + r2)::numeric / 36 * 0.55;
    if r1 = r2 then str := str + 0.32 + r1 * 0.01; end if;
    if h[1] % 4 = h[2] % 4 then str := str + 0.06; end if;
    if r1 - r2 <= 2 and r1 <> r2 then str := str + 0.04; end if;
  else
    sc := public.poker_best(h || tb.board); cat := (sc / 371293)::int;
    str := case cat when 0 then 0.12 + r1::numeric / 12 * 0.15 when 1 then 0.45 when 2 then 0.66 when 3 then 0.76 else 0.92 end;
    if cat = 1 and (sc / 28561) % 13 < 7 then str := str - 0.1; end if;  -- par bajo
  end if;
  str := str + (random() - 0.5) * 0.2;
  tocall := greatest(tb.current_bet - st.bet, 0);
  potnow := tb.pot + coalesce((select sum(bet) from public.poker_seats where table_id = t), 0);
  if str > 0.78 and random() < 0.7 then
    target := tb.current_bet + greatest(tb.min_raise, (round(potnow * 0.6 / tb.bb) * tb.bb)::int);
    perform public.poker_apply(t, s, 'raise', target);
  elsif tocall = 0 then
    if random() < 0.12 then perform public.poker_apply(t, s, 'raise', tb.current_bet + tb.min_raise);
    else perform public.poker_apply(t, s, 'check', 0); end if;
  elsif str >= tocall::numeric / (potnow + tocall) + 0.15 or (tocall <= tb.bb and str > 0.3) then
    perform public.poker_apply(t, s, 'call', 0);
  else
    perform public.poker_apply(t, s, 'fold', 0);
  end if;
end $$;

-- ---------- funciones que llama la página ----------
create or replace function public.poker_my_seat(t uuid) returns int
language sql stable security definer set search_path = public as $$
  select seat from public.poker_seats where table_id = t and user_id = auth.uid()
$$;

create or replace function public.poker_guard() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_member() then raise exception 'No autorizado'; end if;
end $$;

create or replace function public.poker_create(p_name text, p_bots int default 0) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid; i int; names text[] := array['Bot Mate','Bot Fernet','Bot Asado','Bot Bizcocho','Bot Ponchito','Bot Pomarola','Bot Absolut'];
begin
  perform public.poker_guard();
  insert into public.poker_tables (name) values (left(coalesce(nullif(trim(p_name), ''), 'Mesa'), 40)) returning id into t;
  insert into public.poker_seats (table_id, seat, user_id, stack) values (t, 0, auth.uid(), 1000);
  for i in 1 .. least(greatest(coalesce(p_bots, 0), 0), 7) loop
    insert into public.poker_seats (table_id, seat, bot_name, stack) values (t, i, names[i], 1000);
  end loop;
  return t;
end $$;

create or replace function public.poker_sit(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.poker_tables;
begin
  perform public.poker_guard();
  select * into tb from public.poker_tables where id = t for update;
  if public.poker_my_seat(t) is not null then raise exception 'Ya estás sentado en esta mesa'; end if;
  if exists (select 1 from public.poker_seats where table_id = t and seat = s) then raise exception 'Ese lugar está ocupado'; end if;
  insert into public.poker_seats (table_id, seat, user_id, stack) values (t, s, auth.uid(), tb.start_stack);
  perform public.poker_log(t, public.poker_name(t, s) || ' se sienta');
  update public.poker_tables set updated_at = now() where id = t;
end $$;

create or replace function public.poker_add_bot(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.poker_tables; nm text;
begin
  perform public.poker_guard();
  select * into tb from public.poker_tables where id = t for update;
  if exists (select 1 from public.poker_seats where table_id = t and seat = s) then raise exception 'Ese lugar está ocupado'; end if;
  select n into nm from unnest(array['Bot Mate','Bot Fernet','Bot Asado','Bot Bizcocho','Bot Ponchito','Bot Pomarola','Bot Absolut','Bot Roblox']) n
   where n not in (select coalesce(bot_name, '') from public.poker_seats where table_id = t) limit 1;
  insert into public.poker_seats (table_id, seat, bot_name, stack) values (t, s, coalesce(nm, 'Bot'), tb.start_stack);
  perform public.poker_log(t, coalesce(nm, 'Bot') || ' se sienta');
  update public.poker_tables set updated_at = now() where id = t;
end $$;

create or replace function public.poker_drop(t uuid, s int) returns void
language plpgsql as $$
declare tb public.poker_tables; st public.poker_seats;
begin
  select * into tb from public.poker_tables where id = t;
  select * into st from public.poker_seats where table_id = t and seat = s;
  if st is null then return; end if;
  if tb.street in ('idle','showdown') or st.status in ('out','folded') then
    delete from public.poker_seats where table_id = t and seat = s;
    delete from public.poker_hole where table_id = t and seat = s;
  else
    update public.poker_seats set leaving = true where table_id = t and seat = s;
    if st.status = 'active' then
      if tb.to_act = s then perform public.poker_apply(t, s, 'fold', 0);
      else
        update public.poker_seats set status = 'folded', last_action = 'Se fue' where table_id = t and seat = s;
        perform public.poker_progress(t);
      end if;
    end if;
  end if;
  update public.poker_tables set updated_at = now() where id = t;
end $$;

create or replace function public.poker_leave(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s int;
begin
  perform public.poker_guard();
  perform 1 from public.poker_tables where id = t for update;
  s := public.poker_my_seat(t);
  if s is null then return; end if;
  perform public.poker_log(t, public.poker_name(t, s) || ' se levanta');
  perform public.poker_drop(t, s);
end $$;

create or replace function public.poker_remove_bot(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.poker_guard();
  perform 1 from public.poker_tables where id = t for update;
  if not exists (select 1 from public.poker_seats where table_id = t and seat = s and bot_name is not null) then return; end if;
  perform public.poker_log(t, public.poker_name(t, s) || ' se va');
  perform public.poker_drop(t, s);
end $$;

create or replace function public.poker_start(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.poker_tables;
begin
  perform public.poker_guard();
  select * into tb from public.poker_tables where id = t for update;
  if public.poker_my_seat(t) is null then raise exception 'Sentate para repartir'; end if;
  if tb.street not in ('idle','showdown') then raise exception 'Ya hay una mano en juego'; end if;
  if (select count(*) from public.poker_seats where table_id = t and stack > 0 and not leaving) < 2 then
    raise exception 'Hacen falta al menos 2 jugadores con fichas';
  end if;
  perform public.poker_start_hand(t);
end $$;

create or replace function public.poker_act(t uuid, p_action text, p_amount int default 0) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.poker_tables; s int;
begin
  perform public.poker_guard();
  select * into tb from public.poker_tables where id = t for update;
  s := public.poker_my_seat(t);
  if s is null or tb.to_act is distinct from s or tb.street not in ('preflop','flop','turn','river') then
    raise exception 'No es tu turno';
  end if;
  perform public.poker_apply(t, s, p_action, coalesce(p_amount, 0));
end $$;

create or replace function public.poker_rebuy(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.poker_tables; s int;
begin
  perform public.poker_guard();
  select * into tb from public.poker_tables where id = t for update;
  s := public.poker_my_seat(t);
  if s is null then return; end if;
  update public.poker_seats set stack = tb.start_stack
   where table_id = t and seat = s and stack = 0 and (status in ('out','folded') or tb.street in ('idle','showdown'));
  perform public.poker_log(t, public.poker_name(t, s) || ' recarga fichas');
  update public.poker_tables set updated_at = now() where id = t;
end $$;

-- la página lo llama cada tanto: mueve a los bots, aplica el tiempo límite y reparte la mano siguiente
create or replace function public.poker_tick(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.poker_tables; st public.poker_seats; idle interval;
begin
  perform public.poker_guard();
  select * into tb from public.poker_tables where id = t for update skip locked;
  if tb.id is null then return; end if;
  idle := now() - tb.last_action_at;
  if tb.street = 'showdown' and idle > interval '6 seconds' then
    update public.poker_seats set stack = 1000 where table_id = t and bot_name is not null and stack = 0;  -- los bots recargan solos
    if (select count(*) from public.poker_seats where table_id = t and user_id is not null and not leaving) > 0 then
      perform public.poker_start_hand(t);
    else
      update public.poker_tables set street = 'idle', updated_at = now() where id = t;
    end if;
  elsif tb.street in ('preflop','flop','turn','river') and tb.to_act is not null then
    select * into st from public.poker_seats where table_id = t and seat = tb.to_act;
    if st.bot_name is not null and idle > interval '900 milliseconds' then
      perform public.poker_bot_move(t, st.seat);
    elsif st.user_id is not null and idle > interval '35 seconds' then
      perform public.poker_apply(t, st.seat, case when tb.current_bet > st.bet then 'fold' else 'check' end, 0);
    end if;
  end if;
end $$;

create or replace function public.poker_delete(t uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.poker_guard();
  delete from public.poker_tables where id = t and (created_by = auth.uid() or public.is_admin());
end $$;

-- solo las funciones públicas se pueden llamar desde la página
do $$
declare f text;
begin
  foreach f in array array['poker_eval5(int[])','poker_best(int[])','poker_next(uuid,int,text[])','poker_need(uuid,int)',
    'poker_log(uuid,text)','poker_post(uuid,int,int)','poker_award_single(uuid)','poker_showdown(uuid)','poker_progress(uuid)',
    'poker_start_hand(uuid)','poker_apply(uuid,int,text,int)','poker_bot_move(uuid,int)','poker_drop(uuid,int)','poker_name(uuid,int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

-- ---------- tiempo real ----------
do $$
declare t text;
begin
  foreach t in array array['poker_tables','poker_seats','poker_hole'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
