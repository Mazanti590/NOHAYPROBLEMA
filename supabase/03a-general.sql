-- =========================================================
--  03a · ajustes, chat, billetera, ruleta, cambios de póker
-- =========================================================

-- ---------- ajustes del sitio (fecha de la gala) ----------
create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.site_settings enable row level security;
drop policy if exists "settings read" on public.site_settings;
create policy "settings read" on public.site_settings for select to anon, authenticated using (true);
grant select on public.site_settings to anon, authenticated;
insert into public.site_settings (key, value) values ('gala_at', to_jsonb('2027-01-02T00:00:00-03:00'::text))
  on conflict (key) do nothing;

create or replace function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Solo el admin puede cambiar esto'; end if;
  insert into public.site_settings (key, value, updated_at) values (p_key, p_value, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

-- ---------- chat (grupo, privados y mesas) ----------
-- room: 'group' · 'dm:<uuid menor>:<uuid mayor>' · 'poker:<id>' · 'bj:<id>' · 'truco:<id>'
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  room text not null check (char_length(room) <= 120),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null default 'text' check (kind in ('text','image','audio')),
  body text not null default '' check (char_length(body) <= 1000),
  path text,
  created_at timestamptz not null default now()
);
create index if not exists messages_room_time on public.messages (room, created_at desc);

create or replace function public.chat_can(p_room text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_member() and (
    p_room = 'group'
    or p_room ~ '^(poker|bj|truco):[0-9a-f-]{36}$'
    or (p_room ~ '^dm:[0-9a-f-]{36}:[0-9a-f-]{36}$' and auth.uid()::text in (split_part(p_room, ':', 2), split_part(p_room, ':', 3)))
  )
$$;

alter table public.messages enable row level security;
drop policy if exists "messages read" on public.messages;
create policy "messages read" on public.messages for select to authenticated using (public.chat_can(room));
drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages for insert to authenticated
  with check (user_id = auth.uid() and public.chat_can(room));
drop policy if exists "messages delete" on public.messages;
create policy "messages delete" on public.messages for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());
grant select, insert, delete on public.messages to authenticated;

-- hasta dónde leyó cada uno (para los no leídos)
create table if not exists public.chat_reads (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  room text not null,
  read_at timestamptz not null default now(),
  primary key (user_id, room)
);
alter table public.chat_reads enable row level security;
drop policy if exists "reads own" on public.chat_reads;
create policy "reads own" on public.chat_reads for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.chat_reads to authenticated;

-- avisos de chat: grupo a todos, privados solo al otro
create or replace function public.push_on_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text := public.push_first_name(new.user_id); txt text; other uuid;
begin
  txt := case new.kind when 'image' then '📷 Foto' when 'audio' then '🎤 Audio' else new.body end;
  if new.room = 'group' then
    perform public.push_send('💬 ' || who || ' en el grupo', txt, '/#chat', new.user_id);
  elsif new.room like 'dm:%' then
    other := (case when split_part(new.room, ':', 2) = new.user_id::text then split_part(new.room, ':', 3) else split_part(new.room, ':', 2) end)::uuid;
    perform public.push_send('✉️ ' || who, txt, '/#chat', new.user_id, array[other]);
  end if;
  return new;
end $$;
drop trigger if exists push_on_message on public.messages;
create trigger push_on_message after insert on public.messages for each row execute function public.push_on_message();

-- ---------- billetera de fichas (ruleta y blackjack) ----------
create table if not exists public.wallets (
  user_id uuid primary key references auth.users on delete cascade,
  chips int not null default 1000 check (chips >= 0),
  updated_at timestamptz not null default now()
);
alter table public.wallets enable row level security;
drop policy if exists "wallets read" on public.wallets;
create policy "wallets read" on public.wallets for select to authenticated using (public.is_member());
grant select on public.wallets to authenticated;

create or replace function public.wallet_me() returns int
language plpgsql security definer set search_path = public as $$
declare c int;
begin
  if auth.uid() is null or not public.is_member() then raise exception 'No autorizado'; end if;
  insert into public.wallets (user_id) values (auth.uid()) on conflict do nothing;
  select chips into c from public.wallets where user_id = auth.uid();
  return c;
end $$;

create or replace function public.wallet_rebuy() returns int
language plpgsql security definer set search_path = public as $$
begin
  perform public.wallet_me();
  update public.wallets set chips = 1000, updated_at = now() where user_id = auth.uid() and chips < 50;
  return (select chips from public.wallets where user_id = auth.uid());
end $$;

-- ---------- ruleta europea ----------
create table if not exists public.roulette_log (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users on delete cascade,
  number int not null,
  bet int not null,
  payout int not null,
  created_at timestamptz not null default now()
);
alter table public.roulette_log enable row level security;
drop policy if exists "roulette read" on public.roulette_log;
create policy "roulette read" on public.roulette_log for select to authenticated using (public.is_member());
grant select on public.roulette_log to authenticated;

create or replace function public.roulette_spin(p_bets jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare chips_now int; total int := 0; n int; payout int := 0; b jsonb; t text; v int; a int; m int; win boolean;
        reds int[] := array[1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]; wins jsonb := '[]';
begin
  perform public.wallet_me();
  if jsonb_typeof(p_bets) <> 'array' or jsonb_array_length(p_bets) = 0 or jsonb_array_length(p_bets) > 60 then
    raise exception 'Apuesta inválida';
  end if;
  for b in select * from jsonb_array_elements(p_bets) loop
    a := (b->>'amount')::int;
    if a is null or a < 1 or a > 5000 then raise exception 'Monto inválido'; end if;
    total := total + a;
  end loop;
  select chips into chips_now from public.wallets where user_id = auth.uid() for update;
  if total > chips_now then raise exception 'No te alcanzan las fichas'; end if;
  n := floor(random() * 37)::int;
  for b in select * from jsonb_array_elements(p_bets) loop
    t := b->>'type'; v := coalesce((b->>'value')::int, 0); a := (b->>'amount')::int; win := false; m := 0;
    if t = 'n' then win := (n = v); m := 35;
    elsif t = 'red' then win := n = any(reds); m := 1;
    elsif t = 'black' then win := n > 0 and not (n = any(reds)); m := 1;
    elsif t = 'even' then win := n > 0 and n % 2 = 0; m := 1;
    elsif t = 'odd' then win := n % 2 = 1; m := 1;
    elsif t = 'low' then win := n between 1 and 18; m := 1;
    elsif t = 'high' then win := n between 19 and 36; m := 1;
    elsif t = 'dozen' then win := n > 0 and (n - 1) / 12 + 1 = v; m := 2;
    elsif t = 'col' then win := n > 0 and ((n - 1) % 3) + 1 = v; m := 2;
    else raise exception 'Tipo de apuesta inválido'; end if;
    if win then payout := payout + a * (m + 1); wins := wins || b; end if;
  end loop;
  update public.wallets set chips = chips - total + payout, updated_at = now() where user_id = auth.uid()
    returning chips into chips_now;
  insert into public.roulette_log (user_id, number, bet, payout) values (auth.uid(), n, total, payout);
  delete from public.roulette_log where id < (select max(id) - 300 from public.roulette_log);
  return jsonb_build_object('number', n, 'bet', total, 'payout', payout, 'chips', chips_now, 'wins', wins);
end $$;

-- ---------- póker: el pozo entero para la mejor mano ----------
create or replace function public.poker_showdown(t uuid) returns void
language plpgsql as $$
declare tb public.poker_tables; r record; best bigint; nw int; share int; rem int; total int;
        scores bigint[] := array_fill(-1::bigint, array[8]); winners jsonb := '[]'; shown jsonb := '[]'; k int; first boolean := true;
begin
  select * into tb from public.poker_tables where id = t;
  for r in select s.seat, h.cards from public.poker_seats s join public.poker_hole h on h.table_id = s.table_id and h.seat = s.seat
           where s.table_id = t and s.status in ('active','allin') loop
    scores[r.seat + 1] := public.poker_best(r.cards || tb.board);
    shown := shown || jsonb_build_object('seat', r.seat, 'cards', to_jsonb(r.cards), 'hand', public.poker_hand_name(scores[r.seat + 1]));
  end loop;
  select coalesce(sum(committed), 0) into total from public.poker_seats where table_id = t;
  select max(scores[seat + 1]) into best from public.poker_seats where table_id = t and status in ('active','allin');
  select count(*) into nw from public.poker_seats where table_id = t and status in ('active','allin') and scores[seat + 1] = best;
  share := total / nw; rem := total % nw;
  for k in select seat from public.poker_seats where table_id = t and status in ('active','allin') and scores[seat + 1] = best
           order by (seat - tb.dealer - 1 + 16) % 8 loop
    update public.poker_seats set stack = stack + share + case when first then rem else 0 end where table_id = t and seat = k;
    winners := winners || jsonb_build_object('seat', k, 'amount', share + case when first then rem else 0 end, 'hand', public.poker_hand_name(best));
    perform public.poker_log(t, public.poker_name(t, k) || ' gana ' || (share + case when first then rem else 0 end) || ' con ' || lower(public.poker_hand_name(best)));
    first := false;
  end loop;
  update public.poker_seats set bet = 0 where table_id = t;
  update public.poker_tables set pot = 0, street = 'showdown', to_act = null, current_bet = 0,
         results = jsonb_build_object('winners', winners, 'shown', shown), last_action_at = now(), updated_at = now()
   where id = t;
end $$;

-- ---------- póker: bots más agresivos ----------
create or replace function public.poker_bot_move(t uuid, s int) returns void
language plpgsql as $$
declare tb public.poker_tables; st public.poker_seats; h int[]; r1 int; r2 int; str numeric; sc bigint; cat int;
        tocall int; potnow int; target int; rnd numeric := random(); brk int[]; hit boolean;
begin
  select * into tb from public.poker_tables where id = t;
  select * into st from public.poker_seats where table_id = t and seat = s;
  select cards into h from public.poker_hole where table_id = t and seat = s;
  r1 := greatest(h[1] / 4, h[2] / 4); r2 := least(h[1] / 4, h[2] / 4);
  if tb.street = 'preflop' then
    str := 0.25 + (r1 + r2)::numeric / 24 * 0.35;
    if r1 = r2 then str := str + 0.25 + r1 * 0.012; end if;
    if h[1] % 4 = h[2] % 4 then str := str + 0.05; end if;
    if r1 - r2 between 1 and 2 then str := str + 0.04; end if;
    if r1 >= 10 then str := str + 0.06; end if;
  else
    sc := public.poker_best(h || tb.board); cat := (sc / 371293)::int;
    select array_agg(x / 4) into brk from unnest(tb.board) x;
    hit := (h[1] / 4 = any(brk)) or (h[2] / 4 = any(brk)) or r1 = r2;
    str := case
      when cat = 0 then 0.18 + r1::numeric / 12 * 0.17
      when cat = 1 and not hit then 0.3
      when cat = 1 then 0.55 + r1::numeric / 12 * 0.1
      when cat = 2 then 0.74 when cat = 3 then 0.82 else 0.93 end;
  end if;
  str := least(1, greatest(0, str + (random() - 0.5) * 0.16));
  tocall := greatest(tb.current_bet - st.bet, 0);
  potnow := tb.pot + coalesce((select sum(bet) from public.poker_seats where table_id = t), 0);
  if str > 0.9 and rnd < 0.25 then
    perform public.poker_apply(t, s, 'allin', 0);
  elsif str > 0.68 and rnd < 0.8 then
    target := tb.current_bet + greatest(tb.min_raise, (round(potnow * 0.75 / tb.bb) * tb.bb)::int);
    perform public.poker_apply(t, s, 'raise', target);
  elsif str > 0.5 and rnd < 0.35 then
    target := tb.current_bet + greatest(tb.min_raise, (round(potnow * 0.5 / tb.bb) * tb.bb)::int);
    perform public.poker_apply(t, s, 'raise', target);
  elsif tocall = 0 then
    if rnd < 0.28 then perform public.poker_apply(t, s, 'raise', tb.current_bet + greatest(tb.min_raise, (round(potnow * 0.5 / tb.bb) * tb.bb)::int));
    else perform public.poker_apply(t, s, 'check', 0); end if;
  elsif str >= tocall::numeric / (potnow + tocall) - 0.05 or tocall <= tb.bb * 2 or (str > 0.32 and rnd < 0.6) then
    perform public.poker_apply(t, s, 'call', 0);
  elsif rnd < 0.1 then
    perform public.poker_apply(t, s, 'raise', tb.current_bet + tb.min_raise);
  else
    perform public.poker_apply(t, s, 'fold', 0);
  end if;
end $$;
