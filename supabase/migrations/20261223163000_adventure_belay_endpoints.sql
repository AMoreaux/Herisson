-- Keep the same private lookup and RPC permission checks. The foot is
-- anchor zero. The top is the last index, including on single-pitch routes.
begin;
create or replace function adventure_private.rock_anchor(anchor text)
returns point language sql immutable strict set search_path = '' as $$
    select case anchor
        when 'dalles:0' then point(2576.92,5589.85)
        when 'dalles:1' then point(2566.92,5589.85)
        when 'dalles:2' then point(2556.92,5589.85)
        when 'pilier:0' then point(-487.02,5341.02)
        when 'pilier:1' then point(-494.02,5334.02)
        when 'pilier:2' then point(-501.02,5327.02)
        when 'pilier:3' then point(-508.02,5320.02)
        when 'ecole:0' then point(2649.07,2583.86)
        when 'ecole:1' then point(2651.85,2592.42)
        when 'ecole:2' then point(2654.62,2600.98)
        when 'eperon:0' then point(6655.06,830.92)
        when 'eperon:1' then point(6650.9,819.67)
        when 'eperon:2' then point(6646.73,808.41)
        when 'eperon:3' then point(6643.95,800.91)
        when 'prairie:0' then point(3387.79,6620.73)
        when 'prairie:1' then point(3387.79,6607.73)
    end
$$;
revoke all on function adventure_private.rock_anchor(text) from public,anon,authenticated;
commit;
