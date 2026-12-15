do $$
declare
  v_def text;
begin
  if has_function_privilege('authenticated','public.create_sale_draft(uuid,text,text,jsonb,uuid)','EXECUTE') then
    raise exception 'Authenticated users must not bypass the scoped POS draft RPC';
  end if;
  if not has_function_privilege('authenticated','public.create_sale_draft_pos(uuid,text,text,jsonb,uuid)','EXECUTE') then
    raise exception 'Authenticated POS users require the scoped draft RPC';
  end if;
  if has_function_privilege('anon','public.create_sale_draft_pos(uuid,text,text,jsonb,uuid)','EXECUTE') then
    raise exception 'Anonymous users must not create POS drafts';
  end if;
  select pg_get_functiondef('public.create_sale_draft_pos(uuid,text,text,jsonb,uuid)'::regprocedure) into v_def;
  if position('cashier_user_id=auth.uid()' in v_def)=0
     or position('cashier_session_id' in v_def)=0
     or position('status=''open''' in v_def)=0
     or position('public.create_sale_draft(' in v_def)=0 then
    raise exception 'Scoped POS RPC must validate caller-owned open session and delegate to canonical sales engine';
  end if;
end $$;
