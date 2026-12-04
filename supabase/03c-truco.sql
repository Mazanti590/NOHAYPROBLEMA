-- =========================================================
--  03c · TRUCO ARGENTINO (sin flor) · 1v1, 2v2 y 3v3 · a 15 o 30
--  carta 0..39 · palo = carta/10 (0 espada, 1 basto, 2 oro, 3 copa)
--  número = (1,2,3,4,5,6,7,10,11,12)[carta%10 + 1]
--  equipo = asiento % 2 · se juega en sentido de los asientos
-- =========================================================
create table if not exists public.truco_tables (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  created_by uuid default auth.uid() references auth.users on delete set null,
  size int not null check (size in (2, 4, 6)),
  target int not null default 30 check (target in (15, 30)),
  status text not null default 'waiting',   -- waiting | playing | handover | finished
  score int[] not null default '{0,0}',
  hand_no int not null default 0,
  dealer int not null default -1,
  mano int,
  round int not null default 1,
  leader int,
  to_act int,
  round_wins int[] not null default '{}',   -- por ronda: 0, 1 o 2 (parda)
  played jsonb not null default '[]',       -- [{s, c, r}]
  truco int not null default 1,             -- puntos en juego por la mano
  truco_owner int,                          -- equipo que tiene el quiero (puede subir)
  pending jsonb,                            -- canto esperando respuesta
  suspended jsonb,                          -- truco suspendido por "el envido está primero"
  envido_done boolean not null default false,
  envido_info jsonb,
  last_hand jsonb,
  winner int,
  last_action_at timestamptz not null default now(),
  log text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.truco_seats (
  table_id uuid not null references public.truco_tables on delete cascade,
  seat int not null check (seat between 0 and 5),
  user_id uuid references auth.users on delete cascade,
  bot_name text,
  primary key (table_id, seat),
  unique (table_id, user_id)
);
create table if not exists public.truco_cards (
  table_id uuid not null references public.truco_tables on delete cascade,
  seat int not null,
  user_id uuid,
  cards int[] not null,
  dealt int[] not null,
  primary key (table_id, seat)
);
alter table public.truco_tables enable row level security;
alter table public.truco_seats enable row level security;
alter table public.truco_cards enable row level security;
drop policy if exists "truco tables read" on public.truco_tables;
create policy "truco tables read" on public.truco_tables for select to authenticated using (public.is_member());
drop policy if exists "truco seats read" on public.truco_seats;
create policy "truco seats read" on public.truco_seats for select to authenticated using (public.is_member());
drop policy if exists "truco cards own" on public.truco_cards;
create policy "truco cards own" on public.truco_cards for select to authenticated using (user_id = auth.uid());
grant select on public.truco_tables, public.truco_seats, public.truco_cards to anon, authenticated;

-- ---------- cartas ----------
create or replace function public.tr_num(c int) returns int language sql immutable as $$
  select (array[1,2,3,4,5,6,7,10,11,12])[c % 10 + 1]
$$;
create or replace function public.tr_rank(c int) returns int language sql immutable as $$
  select case
    when public.tr_num(c) = 1 and c / 10 = 0 then 14
    when public.tr_num(c) = 1 and c / 10 = 1 then 13
    when public.tr_num(c) = 7 and c / 10 = 0 then 12
    when public.tr_num(c) = 7 and c / 10 = 2 then 11
    when public.tr_num(c) = 3 then 10
    when public.tr_num(c) = 2 then 9
    when public.tr_num(c) = 1 then 8
    when public.tr_num(c) = 12 then 7
    when public.tr_num(c) = 11 then 6
    when public.tr_num(c) = 10 then 5
    when public.tr_num(c) = 7 then 4
    when public.tr_num(c) = 6 then 3
    when public.tr_num(c) = 5 then 2
    else 1 end
$$;
create or replace function public.tr_ev(c int) returns int language sql immutable as $$
  select case when public.tr_num(c) <= 7 then public.tr_num(c) else 0 end
$$;
create or replace function public.tr_envido(cs int[]) returns int language sql immutable as $$
  select greatest(
    coalesce((select max(20 + public.tr_ev(a) + public.tr_ev(b))
              from unnest(cs) with ordinality x(a, i) join unnest(cs) with ordinality y(b, j) on i < j and a / 10 = b / 10), 0),
    coalesce((select max(public.tr_ev(a)) from unnest(cs) a), 0))
$$;
create or replace function public.tr_card_name(c int) returns text language sql immutable as $$
  select public.tr_num(c) || ' de ' || (array['espada','basto','oro','copa'])[c / 10 + 1]
$$;

-- ---------- utilidades ----------
create or replace function public.tr_name(t uuid, s int) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(ts.bot_name, split_part(p.name, ' ', 1), 'Jugador')
  from public.truco_seats ts left join public.profiles p on p.id = ts.user_id where ts.table_id = t and ts.seat = s
$$;
create or replace function public.tr_log(t uuid, msg text) returns void language plpgsql as $$
begin
  update public.truco_tables set log = (log || msg)[greatest(1, coalesce(array_length(log, 1), 0) + 1 - 29):] where id = t;
end $$;
create or replace function public.tr_call_value(c text) returns int language sql immutable as $$
  select case c when 'E' then 2 when 'R' then 3 else 0 end
$$;
create or replace function public.tr_call_name(c text) returns text language sql immutable as $$
  select case c when 'E' then 'envido' when 'R' then 'real envido' when 'F' then 'falta envido' end
$$;

-- suma puntos y corta el partido si alguien llega
create or replace function public.tr_add(t uuid, team int, pts int, why text) returns boolean language plpgsql as $$
declare tb public.truco_tables; sc int[];
begin
  select * into tb from public.truco_tables where id = t;
  sc := tb.score; sc[team + 1] := least(tb.target, sc[team + 1] + pts);
  update public.truco_tables set score = sc where id = t;
  perform public.tr_log(t, (case when team = 0 then 'Nosotros (eq. 1)' else 'Ellos (eq. 2)' end) || ' +' || pts || ' · ' || why);
  if sc[team + 1] >= tb.target then
    update public.truco_tables set status = 'finished', winner = team, to_act = null, pending = null, last_action_at = now(), updated_at = now() where id = t;
    perform public.tr_log(t, '🏆 Ganó el equipo ' || (team + 1));
    return true;
  end if;
  return false;
end $$;

create or replace function public.tr_start_hand(t uuid) returns void language plpgsql as $$
declare tb public.truco_tables; d int[]; i int; uid uuid;
begin
  select * into tb from public.truco_tables where id = t;
  tb.dealer := (tb.dealer + 1) % tb.size;
  delete from public.truco_cards where table_id = t;
  select array_agg(x order by random()) into d from generate_series(0, 39) x;
  for i in 0 .. tb.size - 1 loop
    select user_id into uid from public.truco_seats where table_id = t and seat = i;
    insert into public.truco_cards (table_id, seat, user_id, cards, dealt) values (t, i, uid, d[i * 3 + 1 : i * 3 + 3], d[i * 3 + 1 : i * 3 + 3]);
  end loop;
  update public.truco_tables
     set status = 'playing', hand_no = hand_no + 1, dealer = tb.dealer, mano = (tb.dealer + 1) % tb.size,
         round = 1, leader = (tb.dealer + 1) % tb.size, to_act = (tb.dealer + 1) % tb.size, round_wins = '{}', played = '[]',
         truco = 1, truco_owner = null, pending = null, suspended = null, envido_done = false, envido_info = null,
         last_action_at = now(), updated_at = now()
   where id = t;
  perform public.tr_log(t, '— Mano #' || (tb.hand_no + 1) || ' · es mano ' || public.tr_name(t, (tb.dealer + 1) % tb.size));
end $$;

create or replace function public.tr_end_hand(t uuid, team int, why text) returns void language plpgsql as $$
declare tb public.truco_tables;
begin
  select * into tb from public.truco_tables where id = t;
  update public.truco_tables set last_hand = jsonb_build_object('team', team, 'points', tb.truco, 'why', why, 'played', tb.played) where id = t;
  if not public.tr_add(t, team, tb.truco, why) then
    update public.truco_tables set status = 'handover', to_act = null, pending = null, last_action_at = now(), updated_at = now() where id = t;
  end if;
end $$;

-- quién gana la mano según las rondas (null = sigue)
create or replace function public.tr_hand_winner(w int[], mano_team int) returns int language plpgsql immutable as $$
declare n int := coalesce(array_length(w, 1), 0);
begin
  if n < 2 then return null; end if;
  if n = 2 then
    if w[1] <> 2 and w[1] = w[2] then return w[1]; end if;
    if w[1] = 2 and w[2] <> 2 then return w[2]; end if;
    if w[1] <> 2 and w[2] = 2 then return w[1]; end if;
    return null;
  end if;
  if w[3] = 2 then return case when w[1] <> 2 then w[1] when w[2] <> 2 then w[2] else mano_team end; end if;
  return w[3];
end $$;

create or replace function public.tr_resolve_round(t uuid) returns void language plpgsql as $$
declare tb public.truco_tables; b0 int; b1 int; win int; top_seat int; hw int; w int[];
begin
  select * into tb from public.truco_tables where id = t;
  select max(public.tr_rank((e->>'c')::int)) filter (where (e->>'s')::int % 2 = 0),
         max(public.tr_rank((e->>'c')::int)) filter (where (e->>'s')::int % 2 = 1)
    into b0, b1 from jsonb_array_elements(tb.played) e where (e->>'r')::int = tb.round;
  win := case when b0 > b1 then 0 when b1 > b0 then 1 else 2 end;
  if win < 2 then
    select (e->>'s')::int into top_seat from jsonb_array_elements(tb.played) with ordinality x(e, o)
     where (e->>'r')::int = tb.round and (e->>'s')::int % 2 = win order by public.tr_rank((e->>'c')::int) desc, o limit 1;
  else top_seat := tb.leader; end if;
  w := tb.round_wins || win;
  perform public.tr_log(t, 'Ronda ' || tb.round || ': ' || case when win = 2 then 'parda' else 'gana ' || public.tr_name(t, top_seat) end);
  update public.truco_tables set round_wins = w where id = t;
  hw := public.tr_hand_winner(w, tb.mano % 2);
  if hw is not null then perform public.tr_end_hand(t, hw, 'mano ganada'); return; end if;
  update public.truco_tables set round = tb.round + 1, leader = top_seat, to_act = top_seat, last_action_at = now(), updated_at = now() where id = t;
end $$;

create or replace function public.tr_play(t uuid, s int, c int) returns void language plpgsql as $$
declare tb public.truco_tables; hand int[]; n int;
begin
  select * into tb from public.truco_tables where id = t;
  select cards into hand from public.truco_cards where table_id = t and seat = s;
  if not (c = any(hand)) then raise exception 'Esa carta no la tenés'; end if;
  update public.truco_cards set cards = array_remove(cards, c) where table_id = t and seat = s;
  update public.truco_tables set played = played || jsonb_build_array(jsonb_build_object('s', s, 'c', c, 'r', tb.round)) where id = t;
  perform public.tr_log(t, public.tr_name(t, s) || ' tira el ' || public.tr_card_name(c));
  select count(*) into n from jsonb_array_elements(tb.played || jsonb_build_array(jsonb_build_object('r', tb.round))) e where (e->>'r')::int = tb.round;
  if n >= tb.size then perform public.tr_resolve_round(t);
  else update public.truco_tables set to_act = (s + 1) % tb.size, last_action_at = now(), updated_at = now() where id = t; end if;
end $$;

create or replace function public.tr_has_played_r1(tb public.truco_tables, s int) returns boolean language sql immutable as $$
  select exists (select 1 from jsonb_array_elements(tb.played) e where (e->>'s')::int = s and (e->>'r')::int = 1)
$$;

-- resolver el envido querido
create or replace function public.tr_envido_resolve(t uuid, calls text[]) returns boolean language plpgsql as $$
declare tb public.truco_tables; pts int := 0; c text; best0 int; best1 int; win int; r record; info jsonb := '[]'; lead int;
begin
  select * into tb from public.truco_tables where id = t;
  if 'F' = any(calls) then
    pts := tb.target - greatest(tb.score[1], tb.score[2]);
  else
    foreach c in array calls loop pts := pts + public.tr_call_value(c); end loop;
  end if;
  for r in select seat, public.tr_envido(dealt) as e from public.truco_cards where table_id = t order by (seat - tb.mano + 12) % tb.size loop
    info := info || jsonb_build_object('seat', r.seat, 'points', r.e);
  end loop;
  select max((x->>'points')::int) filter (where (x->>'seat')::int % 2 = 0), max((x->>'points')::int) filter (where (x->>'seat')::int % 2 = 1)
    into best0, best1 from jsonb_array_elements(info) x;
  if best0 > best1 then win := 0; elsif best1 > best0 then win := 1;
  else  -- empate: gana el más cercano a la mano
    select (x->>'seat')::int % 2 into win from jsonb_array_elements(info) with ordinality y(x, o)
     where (x->>'points')::int = best0 order by o limit 1;
  end if;
  select (x->>'seat')::int into lead from jsonb_array_elements(info) x where (x->>'seat')::int % 2 = win order by (x->>'points')::int desc limit 1;
  update public.truco_tables set envido_done = true, pending = null,
         envido_info = jsonb_build_object('team', win, 'points', pts, 'best', jsonb_build_array(best0, best1), 'seat', lead)
   where id = t;
  perform public.tr_log(t, 'Envido: eq. 1 tiene ' || best0 || ', eq. 2 tiene ' || best1 || ' (' || public.tr_name(t, lead) || ')');
  return public.tr_add(t, win, pts, 'envido querido');
end $$;

-- después de cerrar un envido, vuelve el truco suspendido si había
create or replace function public.tr_after_envido(t uuid) returns void language plpgsql as $$
begin
  update public.truco_tables set pending = suspended, suspended = null, last_action_at = now(), updated_at = now()
   where id = t and status = 'playing';
end $$;

-- ---------- acción de un asiento (humano o bot) ----------
create or replace function public.tr_apply(t uuid, s int, action text, arg text) returns void language plpgsql as $$
declare tb public.truco_tables; team int := s % 2; p jsonb; calls text[]; last text; ne int; lvl int; pts int; ended boolean;
begin
  select * into tb from public.truco_tables where id = t;
  if tb.status <> 'playing' then raise exception 'La mano no está en juego'; end if;
  p := tb.pending;

  if action = 'play' then
    if p is not null then raise exception 'Primero hay que responder el canto'; end if;
    if tb.to_act <> s then raise exception 'No es tu turno'; end if;
    perform public.tr_play(t, s, arg::int);

  elsif action = 'truco' then
    if p is not null and (p->>'type') = 'truco' and (p->>'by')::int <> team then
      lvl := (p->>'level')::int + 1;          -- subir como respuesta (retruco / vale cuatro)
    elsif p is null and tb.to_act = s and (tb.truco_owner is null or tb.truco_owner = team) then
      lvl := tb.truco + 1;
    else raise exception 'Ahora no podés cantar eso'; end if;
    if lvl > 4 then raise exception 'Ya está en vale cuatro'; end if;
    if p is not null then update public.truco_tables set truco = (p->>'level')::int where id = t; end if;
    update public.truco_tables set pending = jsonb_build_object('type', 'truco', 'level', lvl, 'by', team, 'seat', s),
           last_action_at = now(), updated_at = now() where id = t;
    perform public.tr_log(t, public.tr_name(t, s) || ': ¡' || (array['', 'truco', 'quiero retruco', 'quiero vale cuatro'])[lvl] || '!');

  elsif action = 'envido' then
    if arg not in ('E','R','F') then raise exception 'Canto inválido'; end if;
    if tb.envido_done or tb.round <> 1 then raise exception 'El envido ya pasó'; end if;
    if p is not null and (p->>'type') = 'envido' and (p->>'by')::int <> team then
      calls := array(select jsonb_array_elements_text(p->'calls'));
    elsif p is not null and (p->>'type') = 'truco' and (p->>'by')::int <> team and (p->>'level')::int = 2 and tb.truco = 1 then
      calls := '{}';  -- el envido está primero
      update public.truco_tables set suspended = p where id = t;
    elsif p is null and tb.to_act = s and tb.truco = 1 and not public.tr_has_played_r1(tb, s) then
      calls := '{}';
    else raise exception 'Ahora no podés cantar envido'; end if;
    last := calls[array_length(calls, 1)];
    ne := (select count(*) from unnest(calls) x where x = 'E');
    if last = 'F' or (last = 'R' and arg <> 'F') or (arg = 'E' and ne >= 2) then raise exception 'No se puede subir así'; end if;
    calls := calls || arg;
    update public.truco_tables set pending = jsonb_build_object('type', 'envido', 'calls', to_jsonb(calls), 'by', team, 'seat', s),
           last_action_at = now(), updated_at = now() where id = t;
    perform public.tr_log(t, public.tr_name(t, s) || ': ¡' || public.tr_call_name(arg) || '!');

  elsif action in ('quiero', 'noquiero') then
    if p is null or (p->>'by')::int = team then raise exception 'No hay nada que responder'; end if;
    perform public.tr_log(t, public.tr_name(t, s) || ': ' || case when action = 'quiero' then '¡quiero!' else 'no quiero' end);
    if (p->>'type') = 'truco' then
      lvl := (p->>'level')::int;
      if action = 'quiero' then
        update public.truco_tables set truco = lvl, truco_owner = team, pending = null, last_action_at = now(), updated_at = now() where id = t;
      else
        update public.truco_tables set truco = lvl - 1, pending = null where id = t;
        perform public.tr_end_hand(t, (p->>'by')::int, 'no quiso el ' || (array['', 'truco', 'retruco', 'vale cuatro'])[lvl]);
      end if;
    else
      calls := array(select jsonb_array_elements_text(p->'calls'));
      if action = 'quiero' then
        ended := public.tr_envido_resolve(t, calls);
      else
        pts := 0;
        if array_length(calls, 1) = 1 then pts := 1;
        else for i in 1 .. array_length(calls, 1) - 1 loop pts := pts + public.tr_call_value(calls[i]); end loop; end if;
        update public.truco_tables set envido_done = true, pending = null,
               envido_info = jsonb_build_object('team', (p->>'by')::int, 'points', pts, 'declined', true) where id = t;
        ended := public.tr_add(t, (p->>'by')::int, pts, 'envido no querido');
      end if;
      if not ended then perform public.tr_after_envido(t); end if;
    end if;

  elsif action = 'mazo' then
    if p is not null and (p->>'type') = 'envido' then raise exception 'Primero respondé el envido'; end if;
    perform public.tr_log(t, public.tr_name(t, s) || ' se va al mazo');
    if p is not null then update public.truco_tables set truco = (p->>'level')::int - 1, pending = null where id = t; end if;
    perform public.tr_end_hand(t, 1 - team, 'se fueron al mazo');
  else
    raise exception 'Acción inválida';
  end if;
end $$;

-- ---------- bots ----------
create or replace function public.tr_bot_move(t uuid, s int) returns void language plpgsql as $$
declare tb public.truco_tables; team int := s % 2; hand int[]; my_dealt int[]; env int; p jsonb; calls text[]; last text;
        best_rank int := 0; strong int; cur_best int; cur_team int; partner_wins boolean; c int; pick int; ne int; rnd numeric := random();
        won int := 0;
begin
  select * into tb from public.truco_tables where id = t;
  select tc.cards, tc.dealt into hand, my_dealt from public.truco_cards tc where tc.table_id = t and tc.seat = s;
  env := public.tr_envido(my_dealt);
  select coalesce(max(public.tr_rank(x)), 0), coalesce(sum(public.tr_rank(x)), 0) into best_rank, strong from unnest(hand) x;
  select count(*) into won from unnest(tb.round_wins) w where w = team;
  p := tb.pending;

  -- responder cantos
  if p is not null and (p->>'by')::int <> team then
    if (p->>'type') = 'envido' then
      calls := array(select jsonb_array_elements_text(p->'calls'));
      last := calls[array_length(calls, 1)];
      ne := (select count(*) from unnest(calls) x where x = 'E');
      if env >= 31 and last <> 'F' and rnd < 0.5 then
        perform public.tr_apply(t, s, 'envido', case when last = 'E' and ne < 2 and env < 32 then 'E' when last <> 'R' and env < 33 then 'R' else 'F' end);
      elsif (last = 'F' and env >= 30) or (last <> 'F' and env >= 27) or (last = 'E' and env >= 24 and rnd < 0.6) then
        perform public.tr_apply(t, s, 'quiero', null);
      else perform public.tr_apply(t, s, 'noquiero', null); end if;
    else
      if tb.round = 1 and not tb.envido_done and tb.truco = 1 and (p->>'level')::int = 2 and env >= 27 and rnd < 0.8 then
        perform public.tr_apply(t, s, 'envido', case when env >= 31 then 'R' else 'E' end);
      elsif (best_rank >= 13 or (won >= 1 and best_rank >= 10)) and (p->>'level')::int < 4 and rnd < 0.45 then
        perform public.tr_apply(t, s, 'truco', null);
      elsif best_rank >= 10 or strong >= 22 or won >= 1 and best_rank >= 7 or rnd < 0.15 then
        perform public.tr_apply(t, s, 'quiero', null);
      else perform public.tr_apply(t, s, 'noquiero', null); end if;
    end if;
    return;
  end if;
  if tb.to_act <> s then return; end if;

  -- cantar en mi turno
  if tb.round = 1 and not tb.envido_done and tb.truco = 1 and not public.tr_has_played_r1(tb, s) and (env >= 27 and rnd < 0.75 or env >= 30) then
    perform public.tr_apply(t, s, 'envido', case when env >= 32 and rnd < 0.4 then 'F' when env >= 30 then 'R' else 'E' end);
    return;
  end if;
  if tb.truco < 4 and (tb.truco_owner is null or tb.truco_owner = team)
     and ((best_rank >= 12 and rnd < 0.5) or (won >= 1 and best_rank >= 9 and rnd < 0.55) or rnd < 0.07) then
    perform public.tr_apply(t, s, 'truco', null);
    return;
  end if;

  -- jugar carta: si mi equipo va ganando la ronda tiro la más baja; si no, la más baja que gane; si no puedo, la más baja
  select max(public.tr_rank((e->>'c')::int)) into cur_best from jsonb_array_elements(tb.played) e where (e->>'r')::int = tb.round;
  select (e->>'s')::int % 2 into cur_team from jsonb_array_elements(tb.played) e
   where (e->>'r')::int = tb.round order by public.tr_rank((e->>'c')::int) desc limit 1;
  partner_wins := cur_team = team;
  if cur_best is null then
    select x into pick from unnest(hand) x order by public.tr_rank(x) desc limit 1;
    if tb.round = 1 and array_length(hand, 1) = 3 then
      select x into pick from unnest(hand) x order by public.tr_rank(x) desc offset 1 limit 1;
    end if;
  elsif partner_wins then
    select x into pick from unnest(hand) x order by public.tr_rank(x) limit 1;
  else
    select x into pick from unnest(hand) x where public.tr_rank(x) > cur_best order by public.tr_rank(x) limit 1;
    if pick is null then select x into pick from unnest(hand) x order by public.tr_rank(x) limit 1; end if;
  end if;
  perform public.tr_apply(t, s, 'play', pick::text);
end $$;

-- ---------- funciones que llama la página ----------
create or replace function public.truco_create(p_name text, p_size int, p_target int default 30, p_bots boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid; i int; names text[] := array['Bot Mate','Bot Fernet','Bot Asado','Bot Bizcocho','Bot Ponchito'];
begin
  perform public.poker_guard();
  if p_size not in (2, 4, 6) then raise exception 'Elegí 1v1, 2v2 o 3v3'; end if;
  insert into public.truco_tables (name, size, target)
    values (left(coalesce(nullif(trim(p_name), ''), 'Truco'), 40), p_size, case when p_target = 15 then 15 else 30 end) returning id into t;
  insert into public.truco_seats (table_id, seat, user_id) values (t, 0, auth.uid());
  if p_bots then
    for i in 1 .. p_size - 1 loop insert into public.truco_seats (table_id, seat, bot_name) values (t, i, names[i]); end loop;
  end if;
  return t;
end $$;

create or replace function public.truco_sit(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.truco_tables;
begin
  perform public.poker_guard();
  select * into tb from public.truco_tables where id = t for update;
  if s < 0 or s >= tb.size then raise exception 'Lugar inválido'; end if;
  if exists (select 1 from public.truco_seats where table_id = t and user_id = auth.uid()) then raise exception 'Ya estás en esta mesa'; end if;
  if exists (select 1 from public.truco_seats where table_id = t and seat = s and user_id is not null) then raise exception 'Ese lugar está ocupado'; end if;
  -- si había un bot, el humano lo reemplaza (también en medio del partido)
  delete from public.truco_seats where table_id = t and seat = s;
  insert into public.truco_seats (table_id, seat, user_id) values (t, s, auth.uid());
  update public.truco_cards set user_id = auth.uid() where table_id = t and seat = s;
  perform public.tr_log(t, public.tr_name(t, s) || ' se sienta (equipo ' || (s % 2 + 1) || ')');
  update public.truco_tables set updated_at = now() where id = t;
end $$;

create or replace function public.truco_add_bot(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.truco_tables; nm text;
begin
  perform public.poker_guard();
  select * into tb from public.truco_tables where id = t for update;
  if s < 0 or s >= tb.size or exists (select 1 from public.truco_seats where table_id = t and seat = s) then raise exception 'Lugar inválido'; end if;
  select n into nm from unnest(array['Bot Mate','Bot Fernet','Bot Asado','Bot Bizcocho','Bot Ponchito','Bot Pomarola']) n
   where n not in (select coalesce(bot_name, '') from public.truco_seats where table_id = t) limit 1;
  insert into public.truco_seats (table_id, seat, bot_name) values (t, s, coalesce(nm, 'Bot'));
  update public.truco_cards set user_id = null where table_id = t and seat = s;
  update public.truco_tables set updated_at = now() where id = t;
end $$;

-- al irse, un bot toma su lugar para no cortar el partido
create or replace function public.truco_leave(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.truco_tables; s int;
begin
  perform public.poker_guard();
  select * into tb from public.truco_tables where id = t for update;
  select seat into s from public.truco_seats where table_id = t and user_id = auth.uid();
  if s is null then return; end if;
  perform public.tr_log(t, public.tr_name(t, s) || ' se levanta');
  delete from public.truco_seats where table_id = t and seat = s;
  if tb.status in ('playing', 'handover') then
    insert into public.truco_seats (table_id, seat, bot_name) values (t, s, 'Bot Suplente ' || (s + 1));
    update public.truco_cards set user_id = null where table_id = t and seat = s;
  end if;
  update public.truco_tables set updated_at = now() where id = t;
end $$;

create or replace function public.truco_start(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.truco_tables;
begin
  perform public.poker_guard();
  select * into tb from public.truco_tables where id = t for update;
  if not exists (select 1 from public.truco_seats where table_id = t and user_id = auth.uid()) then raise exception 'Sentate para empezar'; end if;
  if tb.status not in ('waiting', 'finished') then raise exception 'El partido ya empezó'; end if;
  if (select count(*) from public.truco_seats where table_id = t) < tb.size then raise exception 'Faltan jugadores: completá con bots'; end if;
  update public.truco_tables set score = '{0,0}', winner = null, hand_no = 0, log = '{}' where id = t;
  perform public.tr_start_hand(t);
end $$;

create or replace function public.truco_act(t uuid, p_action text, p_arg text default null) returns void
language plpgsql security definer set search_path = public as $$
declare s int;
begin
  perform public.poker_guard();
  perform 1 from public.truco_tables where id = t for update;
  select seat into s from public.truco_seats where table_id = t and user_id = auth.uid();
  if s is null then raise exception 'No estás en esta mesa'; end if;
  perform public.tr_apply(t, s, p_action, p_arg);
end $$;

create or replace function public.truco_tick(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tb public.truco_tables; idle interval; p jsonb; s int; human_wait boolean;
begin
  perform public.poker_guard();
  select * into tb from public.truco_tables where id = t for update skip locked;
  if tb.id is null then return; end if;
  idle := now() - tb.last_action_at;
  if tb.status = 'handover' and idle > interval '4 seconds' then perform public.tr_start_hand(t); return; end if;
  if tb.status <> 'playing' then return; end if;
  p := tb.pending;
  if p is not null then
    -- responde el equipo cantado: primero esperan a los humanos (25 s), si no contesta un bot o se rinde
    human_wait := exists (select 1 from public.truco_seats where table_id = t and seat % 2 <> (p->>'by')::int and user_id is not null);
    if human_wait and idle < interval '25 seconds' then return; end if;
    if idle < interval '1 second' then return; end if;
    select seat into s from public.truco_seats where table_id = t and seat % 2 <> (p->>'by')::int order by (bot_name is null), seat limit 1;
    perform public.tr_bot_move(t, s);
  else
    select seat into s from public.truco_seats where table_id = t and seat = tb.to_act;
    if exists (select 1 from public.truco_seats where table_id = t and seat = tb.to_act and bot_name is not null) then
      if idle > interval '1 second' then perform public.tr_bot_move(t, tb.to_act); end if;
    elsif idle > interval '40 seconds' then
      perform public.tr_bot_move(t, tb.to_act);  -- se le acabó el tiempo: juega por él
    end if;
  end if;
end $$;

create or replace function public.truco_delete(t uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.poker_guard();
  delete from public.truco_tables where id = t and (created_by = auth.uid() or public.is_admin());
end $$;

create or replace function public.truco_remove_bot(t uuid, s int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.poker_guard();
  perform 1 from public.truco_tables where id = t for update;
  delete from public.truco_seats where table_id = t and seat = s and bot_name is not null
    and (select status from public.truco_tables where id = t) in ('waiting', 'finished');
  update public.truco_tables set updated_at = now() where id = t;
end $$;
