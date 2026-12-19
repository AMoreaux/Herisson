-- Cordées. Active positions are private and short lived. Authoritative
-- transfers and summit receipts outlive the session. No client table access.
begin;

create table public.adventure_party_members (
    owner_id uuid primary key references auth.users on delete cascade,
    avatar uuid unique not null,
    party uuid not null,
    ordinal integer not null,
    x double precision not null, y double precision not null,
    seen timestamptz not null,
    moving boolean not null default false,
    tied boolean not null default false,
    visible_harness boolean not null default false,
    visible_rope boolean not null default false,
    harness boolean not null default false,
    rope boolean not null default false,
    minimum integer not null default 1,
    equipped boolean not null default true,
    denied_from point,
    crossed text,
    summit text,
    arrived timestamptz,
    receipt uuid,
    gesture text, gestured timestamptz
);
create index adventure_party_members_party on public.adventure_party_members (party,ordinal);

create table public.adventure_party_offers (
    nonce uuid primary key, party uuid not null,
    sender uuid not null, recipient uuid not null,
    kind text not null check (kind in ('invite','leader','water','food','rope')),
    item text, revision bigint,
    expires timestamptz not null, accepted timestamptz, settled timestamptz,
    check (sender <> recipient)
);
create unique index adventure_party_one_owner on public.adventure_party_offers(sender)
    where kind='rope' and accepted is not null and settled is null;
create unique index adventure_party_one_carrier on public.adventure_party_offers(recipient)
    where kind='rope' and accepted is not null and settled is null;

create table public.adventure_party_summits (
    id uuid primary key default gen_random_uuid(), party uuid not null,
    summit text not null, at timestamptz not null, members uuid[] not null, owners uuid[] not null
);

-- Stable local projection from data/peaks.geojson and the game DEM.
create table public.adventure_party_peaks (
    summit bigint primary key, x double precision not null, y double precision not null,
    gate integer not null
);
alter table public.adventure_party_members enable row level security;
alter table public.adventure_party_offers enable row level security;
alter table public.adventure_party_summits enable row level security;
alter table public.adventure_party_peaks enable row level security;
revoke all on public.adventure_party_members,public.adventure_party_offers,
    public.adventure_party_summits,public.adventure_party_peaks from public,anon,authenticated;

insert into public.adventure_party_peaks(summit,x,y,gate) values
(4252339778,3414.93,-3205.28,80),(1250020206,2265.77,-2280.82,0),(255545541,2159.27,-2269.04,0),
(5003473125,3664.83,-3409.23,0),(5003473130,3330.23,-3286.82,0),(1250020531,2475.25,-2376.47,0),
(5003473129,3256.77,-3304.81,0),(7797043599,2127.95,-2234.5,0),(623866300,2072.36,-1507.22,105),
(2933054393,3239.64,-2914.57,0),(623866271,2818.13,-2538.32,0),(255545807,3916.37,-3764.38,0),
(5003473132,2951.12,-2676.29,0),(1241886631,3818.81,-3637.63,0),(1250037829,1924.04,-1866.8,0),
(10821736171,1923.87,-1946.56,0),(3208885324,1512.13,-1198.84,0),(5003473139,1798.1,-1362.92,0),
(6534813143,1663.81,-1258.61,0),(255545818,4175.21,-3948.78,0),(13269711827,2226.74,-1379.58,0),
(7797026673,3075.33,-2853.8,0),(8280351615,-7882.84,3548.98,0),(1250021817,1199.17,-916.9,0),
(5003470418,4666.57,-4731.6,0),(626949753,4554.66,-4607.85,0),(5003470419,4311.89,-4255.82,0),
(5003473141,1122.68,-764.83,0),(2294126949,-8175.14,3485.99,0),(2634949996,-7618.51,3434.89,0),
(1250023594,1103.25,-677.51,0),(1250032653,1017.98,-1323.37,0),(5003473140,1052.66,-1252.16,0),
(13269758410,4299.59,-3848.25,0),(6535636066,4708.31,-4883.68,0),(3208807850,773.32,-668.63,0),
(1060153613,-7556.94,4317.36,0),(10821759993,4386.5,-3851.13,0),(1060153574,-7715.91,4180.5,0),
(2411007271,489.31,-480.56,0),(3208807851,839.98,-704.95,0),(10821777526,4551.3,-3820.25,0),
(988137873,-5693.9,4594.08,0),(1089570448,-6970.31,4738.16,0),(6790492466,-7245.79,4740.6,0),
(1089570487,-8059.78,5260.71,0),(1250019942,-7691.24,3932.67,0),(8244330333,972.96,-784.16,0),
(8244330334,949.76,-775.49,0),(6533442804,2868.31,-3549.42,0),(13269651490,693.79,-665.52,0),
(12264527095,1800.89,-2022.54,0),(5003473135,1805.81,-2756.05,0),(5003256543,-7888.42,5132.29,0),
(1250040083,3122.97,-7327.02,0),(3429961790,2985.14,-7334.35,0),(5003473128,2609.06,-3875.35,0),
(1089570462,-8191.04,5930.11,0),(5003256542,-7854.23,5090.08,0),(10090048941,300.33,-488.78,0),
(11527504825,3230.78,-7368.56,0),(5003473127,2447.95,-3926.67,0),(13547464422,1545.82,-747.17,0),
(5003470416,5085.54,-4823.36,0),(5003256546,-8824.73,3632.96,0),(626949784,1051.67,-3179.73,0),
(10089409665,-7355.41,4778.15,0),(2294147390,-6412.12,4449.22,0),(5003473123,4694.37,-3835.8,0),
(6533447435,2510.01,-3917.12,0),(2294147403,-6506.49,4418.45,0),(5003473134,1700.21,-2813.92,0),
(6875982172,-6179.77,4469.33,0),(5003256541,-7802.66,5051.31,0),(5003473126,2443.77,-3966.89,0),
(7183756565,-7281.62,4497.54,0),(10819411215,4316.4,-4782.59,0),(626949740,2439.26,-4029.76,0),
(5003256545,-6718.84,4582.41,0),(5003256540,-7764.29,4999.99,0),(5003473133,1500.89,-2929.23,0),
(255545933,6851.42,-3391.35,0),(5003256539,-7507.74,4878.79,0),(5155428041,-4708.06,4373.57,0),
(5003256547,-9207.54,3644.51,0),(1250022624,540.72,-3263.04,0),(623866308,-68.71,-2858.91,0),
(626949741,5836.81,-3366.69,0),(1060153532,-4301.4,4314.03,0),(577182414,7038.19,-3068.31,0),
(3208824460,719.29,-1582.2,0),(6533398774,5846.73,-3206.61,0),(6533447451,1293.54,-1708.39,0),
(6540399648,4674.36,-5506.09,0),(1250035704,165.54,-3205.72,0),(11951607451,8912.55,-4802.59,0),
(1250026078,-678.54,-2924.79,0),(626949782,-1352.25,-2578.86,0),(6534890520,-556.87,-2882.35,0),
(6571856977,3905.55,-7505.09,0),(1250017055,-6171.4,3653.07,0),(626949743,3509.63,-6836.57,0),
(6571856975,3646.96,-7506.53,0),(6875922578,-3909.08,4143.07,0),(6875991479,-6148.69,3599.75,0),
(6533398769,5284.53,-3484.66,0),(6533398770,5443.59,-3543.65,0),(6534890524,-1223.61,-2670.18,0),
(4214106089,2865.44,-7746.81,0),(5155428040,-5467.12,5040.53,0),(11951607450,8698.64,-4588.19,0),
(6545247170,6938.58,-2537.1,0),(6545247169,6927.01,-2582.2,0),(6534752902,1581.73,-394.58,0),
(6540399639,3671.72,-6736.48,0),(626949727,2246.01,-4486.32,0),(6533398772,5612.4,-3488.22,0),
(6533460733,709.04,-3709.28,0),(626949744,5592.64,-2517.32,0),(1250038985,-5109.23,2712.06,0),
(256698039,7410.09,-1874.8,0),(6555880959,3115.91,-8165.16,0),(575967432,8385.44,-4464.33,0),
(6545247175,7371.48,-1940.79,0),(1250022021,5096.12,-6204.94,0),(3708330520,6956.86,-2697.84,0),
(6540399645,5208.44,-6225.6,0),(6533460736,597.21,-3959.66,0),(6545247176,7367.71,-1826.26,0),
(623866309,-768.16,-9777.47,0),(6545247174,7229.06,-2026.99,0),(3996878092,7441.17,-3076.2,0),
(6570383086,-8383.88,3878.02,0),(6871697544,-5947.24,3044.2,0),(1250032600,433.64,516.66,0),
(2296094273,-7951.63,6989.32,0),(1060153572,-2252.57,3845.8,0),(626949773,8174.64,-2892.24,0),
(6540399646,5057.01,-6130.07,0),(10889694110,-8759.72,-2821.81,0),(6545247172,7048.11,-2246.27,0),
(623866320,-4150.54,2278.38,0),(6543123300,7467.49,-4206.94,0),(6543123301,7515.7,-4249.15,0),
(6543123304,7817.17,-4385.01,0),(6543123306,7920.15,-4433.56,0),(1250032139,2310.95,-7235.04,0),
(1250023888,6399.58,-6588.74,0),(6875982148,-6280.69,4810.03,0),(626949734,4690.35,-6700.16,0),
(6543123302,7588.99,-4296.92,0),(6571856979,4440.04,-7558.97,0),(14107168022,-2394.82,3968.11,0),
(6551687776,6824.28,-6435.44,0),(6871181749,-6560.36,2199.73,0),(626949731,5796.71,-2207.5,0),
(1250029493,-6578.73,2233.83,0),(11591051845,-9026.59,-2911.57,0),(1250019461,-8381.75,-2715.06,0),
(6551687778,7110.92,-6685.38,0),(6540006785,7774.95,-3092.64,0),(6871769031,-6634.23,2330.36,0),
(6533460734,869.74,-3575.75,0),(6540399635,2568.64,-7407.22,0),(623866328,1604.12,-7095.96,0),
(6540006788,8297.46,-2774.38,0),(2295073024,-2947.1,3929.67,0),(6551687760,5826.56,-6274.92,0),
(6806692611,-5296.09,2519.54,0),(1250033126,3905.8,-8965.09,0),(11591051846,-9199.26,-2994.55,0),
(6555880961,3784.86,-8860.78,0),(6871769033,-6716.88,2444.34,0),(6533460738,218.91,-4081.75,0),
(7175374372,-2856.5,3946.22,0),(7252018231,5979.71,-2045.1,0),(6533447439,1887.55,-3676.17,0),
(6534681665,2988.5,-185.4,0),(623866330,-404.7,-8390.22,0),(6555880963,4344.85,-8789.02,0),
(7180671327,-1777.28,4567.64,0),(7252018232,6023.41,-1914.46,0),(7180671332,-1876.24,4430.56,0),
(1060153582,-1820.32,4486.21,0),(626949736,3451.09,-5589.19,0),(6540399653,3735.26,-5620.51,0),
(1060153622,1304.36,3884.13,0),(6551687781,7764.29,-6745.26,0),(1250040466,-7987.05,2215.61,0),
(6551687780,7676.23,-6742.59,0),(6551687767,6084.41,-5878.12,0),(6551687764,5915.92,-6102.4,0),
(6687122360,-8236.63,-2718.94,0),(6551687766,6025.38,-5965.1,0),(6551687771,6941.61,-6092.41,0),
(1250027511,378.13,1022.77,0),(6551687765,5985.29,-6048.19,0),(1250038397,5039.05,-1101.31,0),
(6687122361,-8469.97,-2603.75,0),(8247362916,6606.77,-151.19,0),(988137858,2687.03,3784.48,0),
(6540006793,8925.5,-2559.87,0),(988137886,-8194.07,8178.6,0),(7523879316,5306.91,954.67,0),
(1250035066,-879.74,-7344.57,0),(7180671330,-1647.16,4464.33,0),(8247375821,6622.43,-280.71,0),
(7175374378,-2396.05,3516.32,0),(7175374379,-2387.36,3604.97,0),(626949709,3139.36,173.96,0),
(6872194291,-7926.63,2393.46,0),(1250039202,-8617.47,-2352.8,0),(6540006790,8527.69,-2736.16,0),
(6551687773,7084.27,-6015.31,0),(7252018229,5267.64,-2100.64,0),(919513683,-1466.13,5059.31,0),
(10219967914,-7600.15,7856.57,0),(6534681667,3106.24,130.64,0),(6553461934,6023.41,-7417.11,0),
(7252018230,5301.83,-2120.86,0),(6546067769,-651.16,-617.42,0),(6546067772,-787.1,-553.65,0),
(1250033266,-1711.52,4903.56,0),(8247375822,6601.6,-430.57,0),(6568420750,-9345.04,5392.45,0),
(6687122371,-8656.17,-2421.79,0),(7180671325,-1771.62,4787.26,0),(10876022462,6639.64,-663.3,0),
(626949797,-9321.02,-3874.57,0),(6540390760,1291.98,-7964.43,0),(6553461936,6235.85,-7692.6,0),
(7252018227,5139.9,-1781.15,0),(7523879318,5084.72,1123.08,0),(6553461939,6512.07,-7904.44,0),
(6553461940,6593.32,-7921.88,0),(3708331245,4644.36,2343.92,0),(7252018233,6318.08,-2047.87,0),
(6540390763,217.52,-8511.08,0),(5793580254,-9324.46,-4157.73,0),(1250021298,-1269.27,-303.71,0),
(6812625714,-3502.9,2131.63,0),(1250030223,1431.53,1023.99,0),(7180620118,2837.07,3852.8,0),
(12102776415,3427.56,3536.87,0),(7175202107,-9332.99,-4237.6,0),(7252018225,5015.93,-1430.12,0),
(6540006795,9142.69,-2646.85,0),(7252018226,5069.96,-1612.41,0),(6540006791,8721.02,-2737.94,0),
(7279824607,3519.71,3462.55,0),(12390113858,4682.56,2429.9,0),(7525598349,4796.04,2109.08,0),
(6687122362,-8077.24,-2853.8,0),(6577149503,9398.25,-2676.73,0),(6543123325,8892.46,-4264.82,0),
(7273643134,-3920.47,5006.87,0),(1250022263,-106.01,-6546.97,0),(6579966960,-28.61,-6363.35,0),
(7180620116,3158.63,4097.52,0),(1250021940,-579.34,-6856.68,0),(6540390761,558.26,-8292.58,0),
(2870330979,7355.65,-8717.59,0),(5705570259,-7049.83,7748.15,0),(3708330514,3761.66,3445.34,0),
(6551687769,6738.93,-6067.08,0),(6812625716,-3474.86,2237.5,0),(7180620114,3161.42,4367.91,0),
(1250018824,-369.28,1114.53,0),(5030665314,8613.29,-370.36,0),(6545278597,8280.82,-647.52,0),
(3708331228,5699.15,569.98,0),(6871769026,-7505.69,2200.84,0),(1250030335,4388.55,-9686.93,0),
(6559442562,5802.12,-9109.17,0),(6559442560,5581.57,-9025.52,0),(6545278592,8034.2,-1083.31,0),
(7175374375,-2399.08,3242.6,0),(6559853541,5974.88,-9115.17,0),(1060153541,116.34,4111.96,0),
(6586738868,-953.94,-8635.39,0),(7175374377,-2427.21,3339.36,0),(6812625717,-3359.67,2265.49,0),
(6534716198,1272.8,760.83,0),(6539960961,2898.15,-4842.91,0),(7525695983,7819.71,-2550.98,0),
(7180620115,3162.89,4239.82,0),(623866294,-2907.42,-5631.4,0),(1250031425,-2145.82,-6257.48,0),
(6546104679,-341.16,1328.37,0),(5707709830,-4986.58,5993.54,0),(7525695984,7741.0,-2464.56,0),
(5707709834,1517.29,4480.44,0),(3996878128,9381.52,-134.41,0),(7180590437,-2752.87,4891.9,0),
(3708331249,3967.37,2756.71,0),(623508746,-4843.43,-369.14,0),(7180610341,236.13,4242.27,0),
(6812625718,-3289.32,2323.26,0),(6806692601,-5012.16,2011.33,0),(7180620119,3022.86,3926.78,0),
(7180620124,1734.15,4876.57,0),(1250018662,9040.53,-9245.14,0),(6687122367,-8188.17,-2280.93,0),
(7525598347,4846.21,1804.26,0),(7180610343,311.64,4367.13,0),(6540328986,-2955.13,-4991.88,0),
(7252018228,4678.79,-1978.11,0),(6540399656,3869.31,-6054.08,0),(7180665570,402.16,3946.56,0),
(6812625719,-3240.87,2355.69,0),(7180620126,1602.72,4715.72,0),(7180665569,640.91,3898.9,0),
(6540399658,3155.19,-6003.87,0),(5707709831,-3702.3,5416.67,0),(1250026869,-701.09,4350.13,0),
(1304111617,5397.02,1660.85,0),(7180620112,3188.64,4754.93,0),(6812625720,-3161.75,2366.25,0),
(7180653532,-641.48,4353.13,0),(6540399655,3875.13,-5985.21,0),(7180610345,424.21,4524.32,0),
(6553461932,5719.15,-6913.78,0),(6560576124,8727.09,-9357.34,0),(1060153546,5034.13,3418.56,0),
(12685917816,-6450.82,1456.78,0),(1250029844,-8231.71,-1852.58,0),(6789830564,-6512.07,1341.36,0),
(6806691271,-4876.06,3255.49,0),(6553461944,5657.82,-7866.23,0),(7252018221,4551.63,-1509.88,0),
(6553461942,5811.06,-7966.99,0),(7180620122,1306.91,5025.87,0),(7252018223,4583.93,-1556.09,0),
(6559422738,4834.73,-8479.43,0),(6687100868,-7898.75,-3293.93,0),(7364335392,-472.34,4297.7,0),
(5705570261,-7150.52,9502.42,0),(6687122364,-7603.1,-2546.87,0),(6570794552,6707.45,-5140.4,0),
(7175374374,-1847.71,3124.74,0),(5705570260,-7606.79,9272.36,0),(6573114082,185.13,-9556.18,0),
(6789830568,-5098.99,193.85,0),(6687122375,-8212.03,-1721.28,0),(6806691272,-4694.7,3272.71,0),
(6577149500,9269.36,-3096.41,0),(6789830565,-6028.25,785.71,0),(5707709835,3411.65,5134.84,0),
(6568408684,9128.5,-8075.74,0),(6812637802,-4344.52,3330.03,0),(6570877920,6852.16,-7498.2,0),
(6712462169,-8933.12,-4406.9,0),(6570877919,7044.26,-7565.85,0),(7180653529,-897.53,4076.75,0),
(6558183647,5201.8,252.61,0),(6558183645,3971.96,-301.71,0),(6558183643,3904.57,-103.31,0),
(6546067782,-924.76,504.66,0),(11837050045,8384.45,-7808.91,0),(6568451035,8465.21,-7733.26,0),
(7279778960,5626.5,3283.37,0),(6534716188,2391.54,1078.98,0),(6558183646,4949.11,338.92,0),
(7252018220,4279.59,-903.02,0),(6687122369,-7894.08,-2225.61,0),(11200234979,1938.71,5268.04,0),
(1241925735,1745.14,3206.95,0),(11546609070,3285.8,876.69,0),(6540328984,-3611.05,-4317.92,0),
(6687149856,-9256.08,-2240.5,0),(6687149858,-9398.74,-2134.19,0),(988137875,6716.06,6448.1,0),
(1241869970,-4101.42,-6890.12,0),(7279824606,6106.47,6708.38,0),(1060153576,-2949.97,7442.77,0),
(1241914262,-4919.27,-6341.68,0),(7180620111,3735.92,4942.78,0),(6712462167,-9399.48,-995.44,0),
(3708331238,5340.94,7027.31,0),(6687100866,-8027.64,-3536.87,0),(3708918164,5777.28,7000.65,0),
(6687149854,-8076.67,-1418.46,0),(3708331243,5382.5,4998.99,0),(3708330524,5531.48,5449.22,0),
(2098614304,3963.11,9298.02,0),(3708331236,5526.48,5368.79,0),(6812625779,-2761.64,2688.84,0),
(964827463,4300.58,8718.59,0),(3708918165,4505.63,8220.26,0),(3708331239,5393.0,5612.29,0),
(5707709833,2250.19,5751.37,0),(6687100865,-7609.74,-3578.53,0),(6546104632,-424.38,2062.76,0),
(6812625750,-2262.74,2159.07,0),(5707709832,-845.88,7028.86,0),(6812625777,-2350.3,2660.62,0),
(11981558618,8795.71,1931.68,0),(6712462168,-9130.72,-1571.98,0),(6812625776,-2402.86,2585.2,0),
(5693833959,-752.17,6253.37,0),(6546095292,-1833.77,739.61,0),(6546104634,-328.78,2290.15,0),
(6812625775,-2058.01,2456.78,0),(7175374380,-1086.19,2613.97,0),(6812625755,-1271.82,2385.13,0),
(6546104638,-185.38,2497.1,0),(6546104642,-110.77,2682.17,0),(12376592496,2539.94,8216.37,0),
(1250039221,-5902.31,-3022.21,0),(6546095305,-2075.96,1375.47,0),(12860756139,-7163.72,-4480.1,0),
(6540328967,-4176.44,-2709.61,0),(6547773790,-5081.28,-3483.11,0),(6687100856,-6499.85,-6397.34,0),
(6540328970,-4653.7,-3019.32,0),(6540328972,-4512.44,-3049.87,0),(6540328969,-4513.75,-2883.8,0),
(7905980939,-7457.32,-7510.42,0),(7211007155,-5879.52,-3782.15,0),(3709005275,9296.83,9562.96,0),
(6712505245,-7025.73,-5319.58,0),(6687100857,-7140.6,-5955.22,0),(6687100859,-7444.69,-5761.93,0),
(6687100858,-7344.83,-5782.7,0),(4146181650,8470.79,8599.18,0),(1250031956,8066.42,-8673.16,0),
(11203050818,2880.11,3905.79,0),(14107149051,-2000.21,5046.09,0);

-- Parse the checkpoint only on save. A 2.5 Hz position update should not
-- unpack four potentially multi-megabyte JSON payloads to count ropes.
alter table public.adventure_saves
    add column party_avatar text generated always as (payload::jsonb#>>'{avatar,id}') stored,
    add column party_harness boolean generated always as (
        (payload::jsonb#>>'{pack,stock,baudrier,slot}'='worn' and
         payload::jsonb#>>'{pack,stock,baudrier,carried}'='1') is true) stored,
    add column party_rope boolean generated always as (
        (payload::jsonb#>>'{pack,stock,corde-30,carried}'='1') is true) stored,
    add column party_ice_gear boolean generated always as (
        (payload::jsonb#>>'{pack,stock,petzl-irvis-leverlock-fil,slot}'='worn' or
         payload::jsonb#>>'{pack,stock,petzl-vasak-leverlock-fil,slot}'='worn' or
         payload::jsonb#>>'{pack,stock,simond-makalu-12-semi-auto,slot}'='worn' or
         payload::jsonb#>>'{pack,stock,simond-makalu-12-auto,slot}'='worn') is true and
        (payload::jsonb#>>'{pack,stock,petzl-gully-45-panne,slot}'='hand' or
         payload::jsonb#>>'{pack,stock,petzl-summit-evo-52,slot}'='hand') is true) stored,
    add column party_lit boolean generated always as (
        (payload::jsonb#>>'{pack,light}' in ('1','2','3') and
         ((payload::jsonb#>>'{pack,stock,frontale-compacte,slot}'='worn' and
          (payload::jsonb#>>'{pack,stock,frontale-compacte,charge}')::integer>0) or
         (payload::jsonb#>>'{pack,stock,frontale-endurance,slot}'='worn' and
          (payload::jsonb#>>'{pack,stock,frontale-endurance,charge}')::integer>0))) is true) stored,
    add column party_sequence bigint generated always as (
        coalesce((payload::jsonb#>>'{pack,transfer_seq}')::bigint,0)) stored;

-- Fence the old replica even when a user explicitly resolves a later sync
-- conflict in favour of that device. A lent rope cannot be packed twice.
create function public.adventure_transfer_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    before_pack jsonb := old.payload::jsonb->'pack';
    after_pack jsonb := new.payload::jsonb->'pack';
    loan text := before_pack->>'loan';
begin
    if new.adventure_id <> old.adventure_id then
        if loan is not null then
            raise exception 'Restitue la corde avant de changer de personnage.';
        end if;
    elsif old.party_avatar is not null and
          old.party_avatar is distinct from (new.payload::jsonb#>>'{avatar,id}') then
        raise exception 'Ce personnage ne correspond pas à la sauvegarde.';
    elsif coalesce(after_pack->>'transfer_seq','0') <> coalesce(before_pack->>'transfer_seq','0') then
        -- Only the internal transfer routine sets this per-transaction key.
        if current_setting('adventure.transfer_write',true) is distinct from new.write_id::text then
            raise exception 'Reprends la version du compte après un transfert.';
        end if;
    elsif (after_pack->>'loan') is distinct from loan or
          (loan is not null and coalesce(after_pack#>>'{stock,corde-30,carried}','-1') <>
            case loan when 'lent' then '0' else '1' end) then
        raise exception 'Portage de corde en cours.';
    end if;
    return new;
end $$;
create trigger adventure_transfer_guard before update on public.adventure_saves
    for each row execute function public.adventure_transfer_guard();
revoke all on function public.adventure_transfer_guard() from public,anon,authenticated;

-- Apply one side of an approved exchange while holding both save rows.
-- No free-form JSON patch is accepted. Food and ropes arrive in a free
-- hand. For water only the contents of the identified bottles move.
create function public.adventure_transfer_pack(
    inventory jsonb, kind text, item text, receiving boolean
) returns jsonb language plpgsql set search_path = '' as $$
declare
    stock jsonb := inventory->'stock';
    h jsonb := stock->item;
    n integer := coalesce((h->>'carried')::integer,0);
    total integer := coalesce((h->>'total')::integer,0);
    direction integer := case when receiving then 1 else -1 end;
    ml integer; capacity integer;
    hands integer;
begin
    -- A departing carrier cannot hold a loan indefinitely via a pending
    -- loadout. Cancel only that pending layout. Refilling has no target and
    -- its independent hydration timer remains intact.
    if kind='return' and inventory->>'target' is not null then
        inventory := inventory || '{"target":null,"busy":0}'::jsonb;
    end if;
    if stock is null or item is null or (kind<>'return' and inventory->>'busy' is distinct from '0')
       or inventory->>'target' is not null then
        raise exception 'Termine les gestes en cours.';
    end if;
    if kind='water' then
        capacity := case item
            when 'salomon-soft-flask-250-28' then 250
            when 'salomon-soft-flask-500-42' then 500
            when 'hydrapak-softflask-speed-500' then 500
            when 'hydrapak-contour-2l' then 2000
            when 'katadyn-befree-0-6l' then 600
            when 'katadyn-befree-1-0l' then 1000
            when 'kiprun-flasque-running-500' then 500
            when 'forclaz-mt500-2l' then 2000
            when 'forclaz-mt500-3l' then 3000
            when 'quechua-ecozen-100-800' then 800
            when 'quechua-ecozen-500-800' then 800
            else 0 end;
        ml := (h->>'water_ml')::integer + 150*direction;
        if n<>1 or capacity=0 or ml is null or ml not between 0 and capacity
            or coalesce((inventory->>'dissolved_g')::integer,0)>0 then
            raise exception 'Vérifie les flasques, le mélange et les 150 ml disponibles.';
        end if;
        h := h || jsonb_build_object('water_ml',ml);
    elsif kind='food' and item in (
        'maurten-gel-100',
        'maurten-gel-160',
        'maurten-drink-mix-160',
        'sis-go-isotonic-energy-gel-60ml',
        'overstims-gel-antioxydant',
        'baouw-puree-energetique-mangue-passion-gingembre',
        'clif-bar-chocolate-chip',
        'decathlon-energy-gel-plus-citron',
        'decathlon-energy-gel-fruits-rouges',
        'decathlon-pate-fruits-citron-45',
        'decathlon-pate-fruits-agrumes',
        'decathlon-pate-fruits-bio-fraise',
        'decathlon-pate-fruits-poire',
        'decathlon-pate-amande-banane',
        'decathlon-pate-amande-nature',
        'decathlon-iso-plus-orange',
        'decathlon-iso-plus-neutre',
        'maurten-gel-100-caf-100') then
        if n+direction not between 0 and 50000 or total+direction<0 or
            (receiving and n>0 and h->>'slot'<>'hand') then
            raise exception 'Ration indisponible ou emplacement incompatible.';
        end if;
        h := jsonb_build_object('carried',n+direction,'total',total+direction,
            'water_ml',0,'charge',0,'slot',case when n+direction=0 then 'reserve'
                when receiving then 'hand' else h->>'slot' end);
        if total+direction=0 then h := null; end if;
    elsif item='corde-30' and kind='rope' then
        if inventory->>'loan' is not null or (receiving and h is not null)
            or (not receiving and (total<>1 or n<>1)) then
            raise exception 'Corde indisponible ou déjà possédée.';
        end if;
        h := jsonb_build_object('carried',case when receiving then 1 else 0 end,
            'total',1,'water_ml',0,'charge',0,'slot',case when receiving then 'hand' else 'reserve' end);
        inventory := inventory || jsonb_build_object('loan',case when receiving then 'borrowed' else 'lent' end);
    elsif item='corde-30' and kind='return' then
        if (inventory->>'loan') is distinct from (case when receiving then 'borrowed' else 'lent' end) then
            raise exception 'Portage déjà terminé.';
        end if;
        if receiving then h := null; end if;
        inventory := inventory - 'loan';
    else
        raise exception 'Transfert non autorisé.';
    end if;
    stock := case when h is null then stock-item else stock || jsonb_build_object(item,h) end;
    -- The only two-handed articles are the pole pairs.
    select coalesce(sum(case when key in (
        'black-diamond-distance-carbon-z-120','kiprun-trail-carbone-110','kiprun-trail-carbone-120','kiprun-trail-carbone-130','kiprun-trail-aluminium-110','kiprun-trail-aluminium-120','kiprun-trail-aluminium-130'
        ) then 2 else (value->>'carried')::integer end),0) into hands
        from jsonb_each(stock) where value->>'slot'='hand';
    if hands>2 then raise exception 'Libère une main avant de recevoir le don.'; end if;
    return inventory || jsonb_build_object('stock',stock,
        'transfer_seq',coalesce((inventory->>'transfer_seq')::bigint,0)+1);
end $$;
revoke all on function public.adventure_transfer_pack(jsonb,text,text,boolean)
    from public,anon,authenticated;

create function public.adventure_exchange(
    offer public.adventure_party_offers, target text, expected bigint, returning_rope boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
    s record;
    side boolean;
    data jsonb;
    kind text := case when returning_rope then 'return' else offer.kind end;
    new_write uuid;
    donor uuid;
    recipient uuid;
begin
    -- Lock in a single order. A failure on either side rolls back both.
    for s in select saved.*,m.avatar as member from public.adventure_saves as saved
            join public.adventure_party_members m on m.owner_id=saved.owner_id
            where m.party=offer.party and m.avatar in (offer.sender,offer.recipient)
            order by saved.owner_id for update of saved,m loop
        data := s.payload::jsonb;
        side := s.member=offer.recipient;
        if side then recipient:=s.owner_id; else donor:=s.owner_id; end if;
        if s.party_avatar is distinct from s.member::text
           or (not returning_rope and s.revision is distinct from
                 (case when side then expected else offer.revision end)) then
            raise exception 'La partie a changé. Synchronise avant de réessayer.';
        end if;
        data := jsonb_set(data,'{pack}',public.adventure_transfer_pack(
            data->'pack',kind,case when side and kind='water' then target else offer.item end,side));
        new_write := gen_random_uuid();
        perform set_config('adventure.transfer_write',new_write::text,true);
        update public.adventure_saves set payload=data::text,revision=revision+1,
            write_id=new_write, updated_at=clock_timestamp() where owner_id=s.owner_id;

    end loop;
    if donor is null or recipient is null or donor=recipient then raise exception 'Un partenaire est indisponible.'; end if;
    if returning_rope then
        update public.adventure_party_offers set settled=clock_timestamp() where nonce=offer.nonce;
    end if;
end $$;
revoke all on function public.adventure_exchange(public.adventure_party_offers,text,bigint,boolean)
    from public,anon,authenticated;

-- Account deletion cascades to membership and to the save, in either
-- order. Only the surviving party still needs a receipt. Ordinary returns
-- always settle both rows in adventure_exchange before membership removal.
create function public.adventure_party_departure() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    offer public.adventure_party_offers%rowtype;
    survivor public.adventure_saves%rowtype;
    new_write uuid;
begin
    for offer in select * from public.adventure_party_offers
       where party=old.party and old.avatar in (sender,recipient) and kind='rope'
       and accepted is not null and settled is null for update loop
        select saved.* into survivor from public.adventure_saves saved
          join public.adventure_party_members m on m.owner_id=saved.owner_id
          where m.party=old.party and m.owner_id<>old.owner_id and m.avatar in (offer.sender,offer.recipient)
            and saved.party_avatar=m.avatar::text for update of saved;
        if found then
            new_write:=gen_random_uuid();
            perform set_config('adventure.transfer_write',new_write::text,true);
            update public.adventure_saves set payload=jsonb_set(survivor.payload::jsonb,'{pack}',
                public.adventure_transfer_pack(survivor.payload::jsonb->'pack','return',
                    'corde-30',survivor.party_avatar=offer.recipient::text))::text,
                revision=revision+1, write_id=new_write, updated_at=clock_timestamp()
                where owner_id=survivor.owner_id;
        end if;
        update public.adventure_party_offers set settled=clock_timestamp() where nonce=offer.nonce;
    end loop;
    delete from public.adventure_party_offers where accepted is null and old.avatar in (sender,recipient);
    update public.adventure_party_members set arrived=null,summit=null,receipt=null where party=old.party;
    return old;
end $$;
create trigger adventure_party_departure after delete on public.adventure_party_members
    for each row execute function public.adventure_party_departure();
revoke all on function public.adventure_party_departure() from public,anon,authenticated;

-- The server owns a conservative lower bound on gear and party size.
-- Sample the entire segment against the same projected glacier rings as
-- Rust. Current snow and cloud readings may tighten these obligations.
create function public.adventure_gate(a point,b point,t timestamptz,
    ice_gear boolean, lit boolean) returns table(required integer,allowed boolean) language sql
    stable set search_path = '' as $$
    with extent as (select greatest(1,least(64,ceil(a<->b)::integer)) as steps),
    path as (
      select point(a[0]+(b[0]-a[0])*i/steps,a[1]+(b[1]-a[1])*i/steps) as xy
        from extent cross join lateral generate_series(1,steps) as i
    ), hits as (
      select bool_or(xy <@ '(3176.26,-2282.82),(3156.58,-2271.71),(3145.92,-2249.49),(3145.92,-2230.61),(3157.4,-2201.73),(3129.52,-2199.51),(3104.93,-2215.06),(3097.55,-2225.05),(3097.55,-2233.94),(3108.21,-2235.05),(3117.23,-2248.38),(3122.97,-2292.82),(3098.37,-2307.26),(3093.45,-2325.03),(3098.37,-2349.47),(3091.81,-2387.24),(3093.45,-2422.79),(3082.79,-2438.34),(3062.29,-2417.23),(3031.14,-2350.58),(3013.1,-2325.03),(2970.47,-2323.92),(2913.89,-2303.93),(2880.28,-2322.81),(2843.38,-2309.48),(2829.44,-2296.15),(2822.89,-2275.04),(2806.49,-2265.05),(2784.35,-2265.05),(2759.75,-2272.82),(2738.44,-2290.6),(2722.86,-2287.26),(2721.22,-2272.82),(2735.98,-2210.61),(2754.83,-2188.4),(2774.51,-2178.4),(2800.75,-2156.18),(2785.99,-2108.41),(2773.69,-2098.42),(2776.15,-2060.65),(2770.41,-2035.1),(2774.51,-2010.66),(2785.17,-1992.88),(2799.11,-1987.33),(2814.69,-1938.45),(2819.61,-1919.57),(2813.05,-1904.02),(2799.93,-1900.68),(2793.37,-1887.35),(2792.55,-1867.36),(2771.23,-1837.36),(2717.94,-1832.92),(2653.99,-1817.37),(2635.13,-1807.37),(2617.09,-1810.7),(2593.32,-1831.81),(2565.44,-1832.92),(2544.94,-1848.47),(2529.36,-1852.92),(2500.67,-1849.58),(2488.37,-1837.36),(2451.47,-1847.36),(2367.03,-1830.7),(2358.01,-1837.36),(2342.43,-1836.25),(2276.02,-1822.92),(2244.86,-1807.37),(2155.49,-1814.04),(2114.5,-1824.03),(2081.7,-1840.7),(2050.55,-1875.13),(2021.85,-1895.13),(1984.96,-1955.12),(2036.61,-2015.1),(2035.79,-2041.76),(2088.26,-2178.4),(2170.25,-2177.29),(2266.18,-2182.84),(2333.41,-2246.16),(2392.44,-2280.6),(2463.77,-2299.48),(2536.74,-2330.59),(2590.04,-2341.7),(2623.65,-2372.8),(2595.78,-2437.23),(2602.33,-2469.44),(2636.77,-2488.33),(2683.5,-2477.22),(2730.24,-2452.78),(2787.63,-2435.01),(2849.12,-2479.44),(2880.28,-2534.99),(3001.62,-2643.85),(3046.72,-2651.63),(3095.09,-2674.95),(3151.66,-2820.48),(3243.49,-2830.47),(3282.84,-2822.7),(3308.26,-2880.46),(3311.54,-2919.34),(3396.81,-2959.33),(3459.12,-2954.89),(3494.38,-2931.56),(3516.51,-2900.46),(3537.83,-2886.02),(3531.27,-2852.69),(3547.67,-2837.14),(3500.12,-2779.37),(3410.75,-2721.61),(3361.55,-2676.06),(3359.09,-2594.97),(3310.72,-2532.76),(3341.88,-2422.79),(3357.45,-2341.7),(3347.62,-2260.6),(3313.18,-2252.83),(3286.94,-2253.94),(3248.41,-2348.36),(3242.67,-2396.13),(3232.83,-2412.79),(3220.53,-2421.68),(3209.05,-2380.58),(3208.23,-2321.7),(3198.4,-2301.7),(3176.26,-2282.82)'::polygon or
                     xy <@ '(1586.49,-1148.63),(1682.42,-1181.96),(1693.08,-1207.51),(1759.49,-1298.6),(1779.16,-1295.26),(1846.39,-1405.24),(1910.35,-1429.68),(2011.19,-1453.01),(2062.03,-1420.79),(2114.5,-1374.14),(2144.02,-1373.02),(2179.27,-1357.47),(2258.8,-1294.15),(2308.81,-1216.39),(2376.86,-1128.63),(2396.54,-1054.21),(2367.85,-1005.33),(2304.71,-1013.11),(2261.26,-1053.1),(2210.43,-1077.54),(2187.47,-1079.76),(2146.48,-1053.1),(2115.32,-1007.55),(2084.98,-946.45),(2066.13,-892.02),(2048.09,-739.83),(2030.87,-716.51),(2006.27,-706.51),(1974.3,-728.72),(1944.78,-743.17),(1912.81,-818.7),(1880.83,-856.47),(1880.83,-898.69),(1828.36,-968.67),(1833.28,-989.78),(1856.23,-992.0),(1870.17,-1014.22),(1877.55,-1050.87),(1863.61,-1079.76),(1845.58,-1100.86),(1802.12,-1113.08),(1775.88,-1098.64),(1757.85,-1083.09),(1761.13,-1034.21),(1740.63,-1014.22),(1734.89,-995.33),(1711.93,-974.23),(1684.06,-972.0),(1648.8,-1004.22),(1615.19,-1068.65),(1586.49,-1148.63)'::polygon) as glacier,
             bool_or(xy<->point(3119.69,-2879.35)<=52) as col,
             bool_or(xy<->point(3414.93,-3205.28)<=80 or
                     xy<->point(2072.36,-1507.22)<=105) as ridge
        from path
    )
    select case when glacier and extract(month from t at time zone 'Europe/Madrid') not in (8,9) then 3
                when glacier or ridge then 2 else 1 end,
           (ice_gear or not (glacier or col)) and
           (lit or not (glacier or col or ridge) or extract(hour from t at time zone 'UTC') between 4 and 21)
        from hits
$$;
revoke all on function public.adventure_gate(point,point,timestamptz,boolean,boolean) from public,anon,authenticated;

-- Recompute membership after each update, with wall time supplied only by
-- Postgres. Do not retain client-side positions in a solo checkpoint.
create function public.adventure_party(
    p_session uuid, p_avatar uuid, p_step jsonb, p_action jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    uid uuid := auth.uid();
    t timestamptz;
    pos_x double precision := (p_step->>'x')::double precision;
    pos_y double precision := (p_step->>'y')::double precision;
    op text := coalesce(p_action->>'op','ping');
    target uuid := (p_action->>'target')::uuid;
    key_id uuid := (p_action->>'nonce')::uuid;
    rev bigint := (p_action->>'revision')::bigint;
    previous_group uuid;
    terrain record;
    me public.adventure_party_members%rowtype;
    partner public.adventure_party_members%rowtype;
    offer public.adventure_party_offers%rowtype;
    peak public.adventure_party_peaks%rowtype;
    group_id uuid;
    leader uuid;
    n integer;
    ropes integer;
    minimum_size integer;
    slack double precision;
    gap double precision;
    first_absent timestamptz;
    waiting boolean;
    connected boolean;
    armed boolean;
    eligible boolean;
    passed text;
    zone text;
    at_summit text;
    receipt_id uuid;
    last_step double precision;
    expiring boolean := false;
    changed boolean := false;
    rejoined boolean := false;
    people jsonb;
    orders jsonb;
    updates jsonb;
begin
    if uid is null or not exists (
        select 1 from public.adventure_seats where owner_id=uid and session_id=p_session
            and avatar=p_avatar::text and expires_at > clock_timestamp()
    ) then raise exception 'Connexion au massif requise.' using errcode='42501'; end if;
    if pos_x is null or pos_y is null or abs(pos_x)>100000 or abs(pos_y)>100000 or
        octet_length(p_action::text)>2048 then raise exception 'Position indisponible.'; end if;
    -- The initial massif has ten seats. Serialize its short mutations rather
    -- than taking two unrelated locks for an invitation between groups.
    perform pg_advisory_xact_lock(19632,11);
    t := clock_timestamp();
    perform 1 from public.adventure_saves
       where owner_id=uid and party_avatar=p_avatar::text;
    if not found then raise exception 'Synchronise ce personnage.'; end if;

    if op not in ('invite','leader','tie','untie','food','water','rope','accept','return','leave','ping','gesture') then
        raise exception 'Action inconnue.';
    end if;
    if op='gesture' and (coalesce(p_action->>'gesture','') not in
          ('hello','nice','thanks','rope','wait','follow','slow','pause','lead','back','danger','water','food','tired','help')
          or exists(select from public.adventure_party_members where owner_id=uid and gestured>t-interval '2 seconds')) then
        raise exception 'Geste indisponible.';
    end if;
    select party into previous_group from public.adventure_party_members where owner_id=uid;
    -- Drop old countdowns before touching this player's last-seen marker.
    -- A late reply cannot restore an expired seat. Settle a loan once, even
    -- when the original owner is the first player to leave the group.
    for partner in select * from public.adventure_party_members
       where (party=previous_group and seen<=t-interval '180 seconds') or
          (owner_id=uid and (avatar<>p_avatar or op='leave')) loop
        for offer in select * from public.adventure_party_offers where kind='rope'
             and accepted is not null and settled is null
             and partner.avatar in (sender,recipient) loop
            perform public.adventure_exchange(offer,null,null,true);
        end loop;
        delete from public.adventure_party_members where owner_id=partner.owner_id;
        if partner.party=previous_group and partner.seen<=t-interval '180 seconds' then expiring:=true; end if;
    end loop;
    delete from public.adventure_party_offers where accepted is null and expires<=t;
    if op='leave' then return jsonb_build_object('members','[]'::jsonb,
        'ownSequence',(select party_sequence
              from public.adventure_saves where owner_id=uid)); end if;
    select * into me from public.adventure_party_members where owner_id=uid;
    if not found and op not in ('accept','invite') then
        return jsonb_build_object('members','[]'::jsonb,'expired',expiring,
            'ownSequence',(select party_sequence
              from public.adventure_saves where owner_id=uid));
    end if;
    if me.owner_id is not null then
        last_step := extract(epoch from t-me.seen);
        rejoined := last_step>=3.;
        if point(me.x,me.y)<->point(pos_x,pos_y) > least(60.,5.+last_step*42.) then
            raise exception 'La dernière position du groupe est trop éloignée.';
        end if;
    end if;
    if op='accept' then
        select * into offer from public.adventure_party_offers where nonce=key_id and recipient=p_avatar;
        if not found then raise exception 'Invitation expirée.'; end if;
        if offer.accepted is null then
            select * into partner from public.adventure_party_members
                where party=offer.party and avatar=offer.sender and seen>t-interval '3 seconds';
            if not found or point(partner.x,partner.y)<->point(pos_x,pos_y) > 30 then
                raise exception 'Rejoins ton partenaire sur place.';
            end if;
            if offer.kind='invite' then
                if me.owner_id is not null or
                  (select count(*) from public.adventure_party_members where party=offer.party)>=4 then
                    raise exception 'Cordée complète ou joueur déjà en groupe.';
                end if;
                me.party:=offer.party;
                changed:=true;
            elsif offer.party is distinct from me.party then
                raise exception 'Groupe modifié.';
            elsif offer.kind='leader' then
                if exists(select from public.adventure_party_members where party=me.party and
                     (moving or seen<=t-interval '3 seconds')) or
                   partner.ordinal<>(select min(ordinal) from public.adventure_party_members where party=me.party)
                then raise exception 'Le changement de premier se fait à l’arrêt.'; end if;
                update public.adventure_party_members set ordinal=partner.ordinal-1 where owner_id=uid;
            else
                if point(partner.x,partner.y)<->point(pos_x,pos_y)>5 or partner.moving or me.moving
                   or exists (select from public.adventure_party_members where party=me.party
                              and seen<=t-interval '3 seconds') then
                    raise exception 'Rapprochez-vous à moins de 5 m et arrêtez-vous.';
                end if;
                perform public.adventure_exchange(offer,p_action->>'container',rev,false);
            end if;
            update public.adventure_party_offers set accepted=t where nonce=key_id;
        end if;
    elsif op='return' then
        select * into offer from public.adventure_party_offers where nonce=key_id
            and kind='rope' and accepted is not null and party=me.party and p_avatar in (sender,recipient);
        if not found then raise exception 'Portage introuvable.'; end if;
        if offer.settled is null then perform public.adventure_exchange(offer,null,null,true); end if;
    end if;

    if me.owner_id is null then
        if op<>'invite' and not changed then raise exception 'Invitation déjà traitée.'; end if;
        group_id:=coalesce(me.party,gen_random_uuid());
        insert into public.adventure_party_members(owner_id,avatar,party,ordinal,x,y,seen)
            select uid,p_avatar,group_id,coalesce(max(ordinal),0)+1,pos_x,pos_y,t
              from public.adventure_party_members where party=group_id returning * into me;
    end if;
    group_id:=me.party;
    select avatar into leader from public.adventure_party_members where party=group_id order by ordinal limit 1;

    if op in ('invite','leader','food','water','rope') then
        if key_id is null or target is null or target=p_avatar
           or not exists(select from public.adventure_seats where avatar=target::text and expires_at>t)
           or (op in ('invite','leader') and p_avatar<>leader)
           or (op='invite' and (select count(*) from public.adventure_party_members where party=group_id)>=4)
           or (op<>'invite' and not exists(select from public.adventure_party_members
                   where avatar=target and party=group_id and seen>t-interval '3 seconds')) then
            raise exception 'Partenaire indisponible ou cordée complète.';
        end if;
        insert into public.adventure_party_offers(nonce,party,sender,recipient,kind,item,revision,expires)
            values(key_id,group_id,p_avatar,target,op,p_action->>'item',rev,t+interval '60 seconds')
            on conflict do nothing;
    end if;

    update public.adventure_party_members set
        visible_harness=(p_step->>'harness'='true') is true,
        visible_rope=(p_step->>'rope'='1') is true
        where owner_id=uid;
    -- Re-read both inventories after an exchange. An advisory pose can
    -- withdraw gear immediately, but cannot add it before a confirmed save.
    update public.adventure_party_members m set
        harness=m.visible_harness and s.party_harness,
        rope=m.visible_rope and s.party_rope
        from public.adventure_saves s where m.owner_id=s.owner_id and m.party=group_id;
    select gate.* into terrain from public.adventure_saves s cross join lateral
        public.adventure_gate(point(me.x,me.y),point(pos_x,pos_y),t,s.party_ice_gear,s.party_lit) gate
        where s.owner_id=uid;
    update public.adventure_party_members set
        x=pos_x,y=pos_y,seen=t,moving=coalesce((p_step->>'speed')::double precision>0.1,false),
        tied=case op when 'tie' then true when 'untie' then false else tied end,
        minimum=greatest(terrain.required,least(3,coalesce((p_step#>>'{gate,minimum}')::integer,1))),
        equipped=terrain.allowed and (p_step#>>'{gate,reason}') is null,
        gesture=case when op='gesture' then p_action->>'gesture' else gesture end,
        gestured=case when op='gesture' then t else gestured end
        where owner_id=uid;
    select count(*), count(*) filter(where rope), min(seen) filter(where seen<=t-interval '3 seconds'),
        bool_and(tied and harness),max(minimum),bool_and(equipped)
        into n,ropes,first_absent,armed,minimum_size,eligible
        from public.adventure_party_members where party=group_id;
    waiting:=first_absent is not null;
    slack:=30.*ropes/greatest(1,n-1);
    select max(point(x,y)<->other) into gap from (
        select x,y,lag(point(x,y)) over (order by ordinal) as other
            from public.adventure_party_members where party=group_id) links;
    connected:=n between 2 and 4 and ropes>0 and armed and not waiting and gap<=slack;
    if op='tie' and not (select harness from public.adventure_party_members where owner_id=uid)
        then raise exception 'Équipe un baudrier puis synchronise.'; end if;

    -- A missing item cannot be undone by sending a good pose once inside.
    -- Return to the last compliant point before making another attempt.
    if me.denied_from is not null and me.denied_from<->point(pos_x,pos_y)<=3 then
        update public.adventure_party_members set denied_from=null where owner_id=uid;
    elsif me.denied_from is null and point(me.x,me.y)<->point(pos_x,pos_y)>0.01 and
          (not terrain.allowed or (terrain.required>=2 and (not connected or terrain.required>n))) then
        update public.adventure_party_members set denied_from=point(me.x,me.y),crossed=null where owner_id=uid;
    end if;
    eligible:=eligible and not exists(select from public.adventure_party_members where party=group_id and denied_from is not null);
    if changed or rejoined or not connected or not eligible or minimum_size>n then
        update public.adventure_party_members set arrived=null,summit=null,receipt=null where party=group_id;
    end if;
    if connected and eligible and minimum_size<=n then
        select * into peak from public.adventure_party_peaks
          where point(x,y)<->point(pos_x,pos_y)<=greatest(25,gate)
          order by point(x,y)<->point(pos_x,pos_y) limit 1;
        passed:=me.crossed;
        if found then
            zone:='sommet:node/'||peak.summit;
            if peak.gate=0 or point(me.x,me.y)<->point(peak.x,peak.y)>peak.gate then
                passed:=zone;
            end if;
            if zone=passed and zone=p_step->>'summit' and point(pos_x,pos_y)<->point(peak.x,peak.y)<=25 then
                at_summit:=zone;
            end if;
        else passed:=null;
        end if;
        update public.adventure_party_members set
            crossed=passed, summit=at_summit,
            arrived=case when at_summit is null then null
                         when summit=at_summit then coalesce(arrived,t) else t end,
            receipt=case when summit=at_summit then receipt end
            where owner_id=uid;
        -- A failed 60 s window requires a fresh arrival. Once confirmed,
        -- replay the same receipt while the group remains in the zone.
        if at_summit is not null and (select bool_and((summit=at_summit) is true and arrived is not null)
              and max(arrived)-min(arrived)<=interval '60 seconds' and bool_and(receipt is null)
              from public.adventure_party_members where party=group_id) then
            insert into public.adventure_party_summits(party,summit,at,members,owners)
                select group_id,at_summit,t,array_agg(avatar order by ordinal),array_agg(owner_id order by ordinal)
                  from public.adventure_party_members where party=group_id returning id into receipt_id;
            update public.adventure_party_members set receipt=receipt_id where party=group_id;
        end if;
    end if;

    select jsonb_agg(jsonb_build_object('id',avatar,'x',x,'y',y,'tied',tied,'harness',harness,
        'rope',rope,'absent',seen<=t-interval '3 seconds',
        'gesture',case when gestured>t-interval '3 seconds' then gesture end,
        'gestured',gestured) order by ordinal) into people
        from public.adventure_party_members where party=group_id;
    select jsonb_agg(jsonb_build_object('nonce',nonce,'kind',kind,'sender',sender,'item',item))
        into orders from public.adventure_party_offers where recipient=p_avatar
         and party=group_id and accepted is null;
    select jsonb_agg(jsonb_build_object('nonce',nonce,'kind',kind,'at',accepted,'returned',settled))
        into updates from public.adventure_party_offers where p_avatar in (sender,recipient)
        and party=group_id and accepted is not null and kind in ('rope','water','food')
        and (accepted>t-interval '3 minutes' or settled>t-interval '3 minutes'
             or (kind='rope' and settled is null));
    select * into me from public.adventure_party_members where owner_id=uid;
    return jsonb_build_object('self',p_avatar,'party',group_id,'leader',leader,'members',people,
        'confirmed',connected,'minimum',minimum_size,'paused',waiting,
        'incomplete',not eligible or n<minimum_size,
        'retry',case when me.denied_from is not null then
            jsonb_build_array(me.denied_from[0],me.denied_from[1]) end,
        'remaining',ceil(180-extract(epoch from t-first_absent)),'rope',30*ropes,
        'offers',coalesce(orders,'[]'::jsonb),'updates',coalesce(updates,'[]'::jsonb),
        'approved',case when me.receipt is not null then me.summit end,'receipt',me.receipt,
        'expired',expiring,'gap',gap,'ownSequence',coalesce((select party_sequence
            from public.adventure_saves where owner_id=uid),0));
end $$;
revoke all on function public.adventure_party(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.adventure_party(uuid,uuid,jsonb,jsonb) to authenticated;
commit;
