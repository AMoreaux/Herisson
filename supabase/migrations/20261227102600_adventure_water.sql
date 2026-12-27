-- Keep ordinary and verified inventory transfers behind the same private
-- function. A pending tablet is valid only on an empty bottle. Re-check
-- both ends inside the existing exchange transaction, including old clients.
begin;

alter function public.adventure_transfer_pack(jsonb,text,text,boolean)
    rename to adventure_transfer_pack_stock;

create function public.adventure_transfer_pack(
    inventory jsonb, kind text, item text, receiving boolean
) returns jsonb language plpgsql set search_path = '' as $$
declare
    bottle jsonb := inventory->'stock'->item;
begin
    if kind='water' and (
        coalesce((bottle->>'untreated')::boolean,false)
        or coalesce((bottle->>'pending_tablet')::boolean,false)
    ) then
        raise exception 'Vérifie le traitement de l’eau des deux flasques.';
    end if;
    return public.adventure_transfer_pack_stock(inventory,kind,item,receiving);
end $$;

revoke all on function public.adventure_transfer_pack(jsonb,text,text,boolean)
    from public,anon,authenticated;
revoke all on function public.adventure_transfer_pack_stock(jsonb,text,text,boolean)
    from public,anon,authenticated;

commit;
