-- The stock transfer counts "carried" in a hand. For a split food stack
-- that count includes other pockets. Give it only the primary quantity,
-- then put the untouched pockets back in their original order.
begin;
set local lock_timeout = '2s';

create or replace function public.adventure_transfer_pack(
    inventory jsonb, kind text, item text, receiving boolean
) returns jsonb language plpgsql set search_path = '' as $$
declare
    pockets constant text[] := array['bag','jacket','coatleft','coatright','shortleft',
        'shortright','shortback','waist','sideleft','sideright','rear'];
    original jsonb := inventory->'stock';
    current_item jsonb := original->item;
    projected jsonb := inventory;
    id text;
    holding jsonb;
    seen text[];
    part jsonb;
    qty integer;
    changed jsonb;
    extra jsonb;
    result jsonb;
begin
    if kind='water' and (
        coalesce((current_item->>'untreated')::boolean,false)
        or coalesce((current_item->>'pending_tablet')::boolean,false)
    ) then
        raise exception 'Vérifie le traitement de l’eau des deux flasques.';
    end if;

    for id, holding in select key, value from jsonb_each(original)
        where value->'extra' <> '[]'::jsonb and (value->>'slot'='hand' or key=item)
    loop
        qty := (holding->>'carried')::integer;
        if id not in ('maurten-gel-100','maurten-gel-160','maurten-gel-100-caf-100',
            'sis-go-isotonic-energy-gel-60ml','overstims-gel-antioxydant',
            'baouw-puree-energetique-mangue-passion-gingembre','clif-bar-chocolate-chip',
            'decathlon-energy-gel-plus-citron','decathlon-energy-gel-fruits-rouges',
            'decathlon-pate-fruits-citron-45','decathlon-pate-fruits-agrumes',
            'decathlon-pate-fruits-bio-fraise','decathlon-pate-fruits-poire',
            'decathlon-pate-amande-banane','decathlon-pate-amande-nature')
            or qty is null or qty not between 1 and 50000
            or ((holding->>'total')::integer >= qty) is not true
            or (id=item and receiving and qty=50000)
            or (holding->>'slot'='hand' or holding->>'slot'=any(pockets)) is not true then
            raise exception 'Répartition des rations invalide.';
        end if;
        seen := array[holding->>'slot'];
        for part in select jsonb_array_elements(holding->'extra') loop
            if jsonb_array_length(part)<>2 or (part->>0=any(pockets)) is not true
                or part->>0=any(seen) or jsonb_typeof(part->1)<>'number'
                or (part->>1)::integer not between 1 and qty-1 then
                raise exception 'Répartition des rations invalide.';
            end if;
            seen := array_append(seen,part->>0);
            qty := qty - (part->>1)::integer;
        end loop;
        projected := jsonb_set(projected,array['stock',id,'carried'],to_jsonb(qty));
    end loop;

    result := public.adventure_transfer_pack_stock(projected,kind,item,receiving);
    if projected = inventory then return result; end if;

    -- Only the exchanged article changes. A gift uses the held portion
    -- first, just like eating it in Holding::take_portion.
    changed := result->'stock'->item;
    if changed is null then
        return jsonb_set(result,'{stock}',original-item);
    end if;
    if kind='food' and current_item->'extra' <> '[]'::jsonb then
        extra := current_item->'extra';
        if (changed->>'carried')::integer=0 then
            changed := jsonb_set(changed,'{slot}',extra->0->0);
            extra := extra-0;
        end if;
        if jsonb_array_length(extra)>0 then
            changed := jsonb_set(changed,'{extra}',extra);
        end if;
        changed := jsonb_set(changed,'{carried}',to_jsonb(
            (current_item->>'carried')::integer + case when receiving then 1 else -1 end));
    end if;
    return jsonb_set(result,'{stock}',jsonb_set(original,array[item],changed));
end $$;

revoke all on function public.adventure_transfer_pack(jsonb,text,text,boolean)
    from public,anon,authenticated;
commit;
