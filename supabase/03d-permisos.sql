-- =========================================================
--  03d · permisos de funciones internas y tiempo real
-- =========================================================
do $$
declare f text;
begin
  foreach f in array array[
    'bj_log(uuid,text)','bj_draw(uuid)','bj_credit(uuid,int,int)','bj_next(uuid,int)','bj_finish(uuid)','bj_advance(uuid,int)',
    'bj_deal(uuid)','bj_apply(uuid,int,text)','bj_bot_move(uuid,int)','bj_leave_seat(uuid,int)','bj_name(uuid,int)',
    'tr_log(uuid,text)','tr_add(uuid,int,int,text)','tr_start_hand(uuid)','tr_end_hand(uuid,int,text)','tr_resolve_round(uuid)',
    'tr_play(uuid,int,int)','tr_envido_resolve(uuid,text[])','tr_after_envido(uuid)','tr_apply(uuid,int,text,text)',
    'tr_bot_move(uuid,int)','tr_name(uuid,int)','poker_showdown(uuid)','poker_bot_move(uuid,int)','push_on_message()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['messages','bj_tables','bj_seats','truco_tables','truco_seats','truco_cards','site_settings','wallets','roulette_log'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

select 'listo' as estado;
