-- 23/12/2026 (revisão de segurança): funções de gatilho não precisam ser chamadas pelo app; tira a permissão de chamada direta.
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace='public'::regnamespace and p.prorettype='trigger'::regtype loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
