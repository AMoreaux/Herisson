//! Curated itineraries shared by the planner, gallery and race atlas.
//! Stable place IDs keep the selection independent of terrain and graph order.
use super::{generate, Limits, Network, Route, RouteKind};
use RouteKind::{Loop, OneWay, OutAndBack};

impl Network {
    pub fn is_catalogue_start(&self, start: usize) -> bool {
        SELECTION
            .iter()
            .any(|&(from, _, _)| self.places[start].id == from)
    }

    pub fn in_catalogue(&self, start: usize, route: &Route) -> bool {
        let from = self.places[start].id.as_str();
        let to = self.places[self.destinations[route.dest].place].id.as_str();
        route.distance_m >= Limits::default().min_total_m
            && SELECTION.contains(&(from, to, route.kind))
    }

    /// Keep dense indices for the map and the route preview worker.
    pub fn catalogue_routes(&self, start: usize) -> Vec<Route> {
        let mut routes = generate(
            &self.graph,
            self.node_of(start).expect("a start is anchored"),
            &self.destinations,
            &Limits::default(),
        );
        routes.retain(|route| self.in_catalogue(start, route));
        for (i, route) in routes.iter_mut().enumerate() {
            route.id = i;
        }
        routes
    }
}

// One destination per itinerary, including the four illustrated loops.
#[rustfmt::skip]
const SELECTION: [(&str, &str, RouteKind); 150] = [
    // Abrigo de la Besurta
    ("refuge:way/850069362", "lac:way/192728277", Loop), // Ibones de Villamuerta
    ("refuge:way/850069362", "lac:way/220275669", OutAndBack), // Ibonet de Remuñe
    ("refuge:way/850069362", "lac:way/181168954", Loop), // Ivons de l'Escaleta
    // Cabana de Pomero
    ("refuge:way/983797423", "sommet:1060153546", OutAndBack), // Soum de l'Escalette / Tuc dera Escaleta
    ("refuge:way/983797423", "lac:way/333536062", Loop), // Estanh dera Poriaca
    ("refuge:way/983797423", "lac:way/94198180", Loop), // Lac du Maille
    // Cabaña de Ardonés
    ("refuge:way/701745128", "sommet:1250035066", OutAndBack), // Pico de Estibafreda
    ("refuge:way/701745128", "sommet:4214106089", OutAndBack), // Pico Llauset
    ("refuge:way/701745128", "lac:way/210041070", Loop), // Ibón de Bortonés
    // Cabaña de Lliterola
    ("refuge:way/390798950", "lac:way/390784995", OutAndBack), // Ibonet de Perdiguero
    ("refuge:way/390798950", "sommet:2294126949", Loop), // Hito Occidental del Perdiguero
    ("refuge:way/390798950", "lac:way/173202555", Loop), // Ibón Chico de Perramó
    // Cabaña de Santa Ana
    ("refuge:way/192747802", "lac:way/121570345", OutAndBack), // Ibón de Escarpinosa
    ("refuge:way/192747802", "col:node/6789830563", OutAndBack), // Collada Plana Sastrosa
    ("refuge:way/192747802", "col:node/3775060657", OutAndBack), // Col de Boum / Collado de Boum
    ("refuge:way/192747802", "col:node/3632505888", Loop), // Col d'Espingo
    // Hospice de France
    ("refuge:way/63820853", "sommet:3708331238", OutAndBack), // Pic de Pouylané / Tuc de Poilanèr
    ("refuge:way/63820853", "col:node/3708330522", Loop), // Còth dera Monjòia / Pas de la Mounjoye
    ("refuge:way/63820853", "col:node/1241629461", OutAndBack), // Cap de Pala Barrada / Cap de Pale Barrade
    ("refuge:way/63820853", "col:node/3759745049", Loop), // Port Vieil / Puerto Viejo
    // Refuge de Maupas
    ("refuge:node/11190742937", "lac:way/91326506", OutAndBack), // Lac Charles
    ("refuge:node/11190742937", "sommet:14107149051", Loop), // Tusse de Pinata
    ("refuge:node/11190742937", "lac:way/27534363", OutAndBack), // Lac Saussat
    // Refuge de Vénasque
    ("refuge:way/1190012180", "refuge:way/850069362", OneWay), // Abrigo de la Besurta
    ("refuge:way/1190012180", "sommet:3708331243", Loop), // Pic de la Mounjoye / Tuc dera Monjòia
    ("refuge:way/1190012180", "lac:way/174100786", Loop), // Lac des Grauès
    // Refuge du Portillon
    ("refuge:way/326817179", "refuge:way/390798950", OneWay), // Cabaña de Lliterola
    ("refuge:way/326817179", "lac:way/220275664", OutAndBack), // Ibones de Remuñe
    ("refuge:way/326817179", "refuge:way/188485906", OneWay), // Refugi de Molières
    // Refugi d'Angliós
    ("refuge:way/569386142", "col:node/5036337432", Loop), // Collado de Anglios
    ("refuge:way/569386142", "sommet:5003470419", OutAndBack), // Punta de la Brecha de Russell
    ("refuge:way/569386142", "sommet:5003473127", Loop), // Aguja Tchihatcheff
    // Refugi de Molières
    ("refuge:way/188485906", "lac:way/181168958", OutAndBack), // Estanys de l'Escaleta
    ("refuge:way/188485906", "lac:way/173198212", Loop), // Ibón de Coll de Toro
    ("refuge:way/188485906", "col:node/899112636", Loop), // Port de Vénasque / Puerto de Benasque
    // Refugi dera Artiga de Lin
    ("refuge:way/188469292", "col:node/4146251530", OutAndBack), // Coll de Toro
    ("refuge:way/188469292", "lac:relation/14112509", OneWay), // Estanhòts de Molières
    ("refuge:way/188469292", "col:node/7279778957", Loop), // Coth de Lunfern
    ("refuge:way/188469292", "col:node/3208807852", Loop), // Collado de Alba
    // Refugio Cap de Llauset
    ("refuge:way/390374444", "refuge:way/374407667", OneWay), // Refugio de Coronas
    ("refuge:way/390374444", "sommet:255545807", Loop), // Pico de Tempestades
    ("refuge:way/390374444", "col:node/3532729010", Loop), // Collado de la Renclusa
    // Refugio de Coronas
    ("refuge:way/374407667", "col:node/12390391788", OutAndBack), // Cuello Gordo
    ("refuge:way/374407667", "lac:way/49179030", Loop), // Ibón de Cregüeña
    ("refuge:way/374407667", "col:node/3208794087", Loop), // Collado de Paderna
    // Refugio de la Renclusa
    ("refuge:way/220270171", "lac:way/192728276", Loop), // Ibón de Villamuerta
    ("refuge:way/220270171", "sommet:4252339778", Loop), // Pico Aneto
    ("refuge:way/220270171", "sommet:1250030223", Loop), // Pico de Paderna
    ("refuge:way/220270171", "lac:way/181168951", Loop), // Ivon Rodó de l'Escaleta
    // Aparcament gratuït
    ("parking:way/710998555", "lac:way/188485342", OutAndBack), // Baseta de Coll de Toro
    ("parking:way/710998555", "sommet:988137875", OutAndBack), // Entecada
    ("parking:way/710998555", "lac:way/333536057", Loop), // Bom de Poilanèr
    // Aparcamiento Hospital de Benasque
    ("parking:way/63666668", "lac:way/697027364", Loop), // Ibonets de Plan D'Estan
    ("parking:way/63666668", "col:node/3009370792", Loop), // Pas de l'Escalette / Pas dera Escaleta
    ("parking:way/63666668", "col:node/3208913286", Loop), // Collado de la Rimaya
    // Clot det jous
    ("parking:node/13084633111", "lac:way/333536061", OutAndBack), // Estanh de Cap deth Plan
    ("parking:node/13084633111", "sommet:3708918165", OutAndBack), // Pic de Campsaure / Tuc de Campsaure
    ("parking:node/13084633111", "col:node/3009370785", Loop), // Còth de Lunfèrn
    ("parking:node/13084633111", "sommet:919513683", OutAndBack), // Pic de Sacroux / Pico de Sacroux
    // Parking El Molino
    ("parking:way/1553196061", "lac:way/62234085", Loop), // Embalse de Estós
    ("parking:way/1553196061", "sommet:6789830568", OutAndBack), // Tuca del Frontonet
    ("parking:way/1553196061", "lac:way/49179042", Loop), // Ibonet de Cordier
    // Parking Llanos del Hospital
    ("parking:way/436684767", "sommet:6546095292", Loop), // Turonet de Alba
    ("parking:way/436684767", "sommet:1250023594", OutAndBack), // Punta Delmás
    ("parking:way/436684767", "lac:way/91326512", OutAndBack), // Lac Bleu
    ("parking:way/436684767", "lac:way/96705557", Loop), // Ibón Blanco de Literola
    // Parking de l’Hospice de France
    ("parking:way/34983460", "sommet:3708330524", OutAndBack), // Malh Ròi / Pic de Roye
    ("parking:way/34983460", "refuge:way/1190012180", Loop), // Refuge de Vénasque
    ("parking:way/34983460", "sommet:1060153622", Loop), // Pic de Sauvegarde / Pico Salvaguardia
    ("parking:way/34983460", "lac:way/206264934", Loop), // Ibón de Gorgutes
    // Parking recepción
    ("parking:way/1394121791", "lac:way/210041027", OneWay), // Ibonet de Literola
    ("parking:way/1394121791", "lac:way/210041008", OutAndBack), // Ibonet de Cregüeña
    ("parking:way/1394121791", "col:node/6789830567", OutAndBack), // Collada del Frontonet
    ("parking:way/1394121791", "col:node/6871769035", Loop), // Collada Ubaga
    // Planière des allemands
    ("parking:node/13084626222", "col:node/1355485677", OneWay), // Col de Sacroux
    ("parking:node/13084626222", "sommet:1060153541", OutAndBack), // Pic de la Montagnette / Pico de la Montañeta
    ("parking:node/13084626222", "col:node/3708918161", Loop), // Pas de Vilamòs
    ("parking:node/13084626222", "lac:way/91326490", Loop), // Lac Célinda
    // Uelhs deth Joeu
    ("parking:way/413264382", "lac:way/173198210", OutAndBack), // Estanhon des Pois
    ("parking:way/413264382", "sommet:8247375821", OutAndBack), // Tucas de la Escaleta
    ("parking:way/413264382", "lac:way/297107217", OutAndBack), // Basetas del Portillón
    ("parking:way/413264382", "col:node/3009240883", OutAndBack), // Portillón Superior
    // Área colocación de cadenas
    ("parking:way/976683238", "refuge:way/326817179", OneWay), // Refuge du Portillon
    ("parking:way/976683238", "sommet:10889694110", OutAndBack), // Agulla de Ixeia
    ("parking:way/976683238", "lac:way/49364181", OutAndBack), // Ibón Bajo de Vallibierna
    // Parking (2)
    ("parking:way/1331403116", "refuge:way/192747802", OneWay), // Cabaña de Santa Ana
    ("parking:way/1331403116", "col:node/6555880956", OneWay), // Cuello de Llauset
    ("parking:way/1331403116", "sommet:1241869970", OutAndBack), // Picalbo
    // Parking (5)
    ("parking:way/828457710", "sommet:6687100857", OneWay), // El Peñasco
    ("parking:way/828457710", "sommet:623866294", OutAndBack), // Espax (Igea)
    ("parking:way/828457710", "lac:way/49364182", OutAndBack), // Ibón de Llosás
    // Parking · près de Abrigo de la Besurta
    ("parking:way/1530149422", "sommet:988137858", OneWay), // Pic de la Mine / Tuca de la Mina
    ("parking:way/1530149422", "sommet:6534681665", Loop), // Tuca de la Renclusa
    ("parking:way/1530149422", "lac:way/91326469", Loop), // Lac du Port Vieil
    // Parking · près de Basa del Onso
    ("parking:way/725249140", "refuge:way/188469292", OneWay), // Refugi dera Artiga de Lin
    ("parking:way/725249140", "lac:way/219456585", Loop), // Boum de Venasque
    ("parking:way/725249140", "lac:relation/1365604", Loop), // Lac de la Montagnette
    // Parking · près de Brecha de Alba
    ("parking:way/1319030217", "sommet:2411007271", Loop), // Pico del Alba
    ("parking:way/1319030217", "sommet:6812625750", OutAndBack), // Corona de Aigües Pases
    ("parking:way/1319030217", "lac:way/173198214", Loop), // Ibón de Renclusa
    ("parking:way/1319030217", "col:node/623866275", Loop), // Collado de Coronas
    // Parking · près de Cabaña de Santa Ana
    ("parking:node/9850380701", "lac:way/63663212", Loop), // Ibonet de Batisielles
    ("parking:node/9850380701", "sommet:12685917816", OutAndBack), // Les Fites
    ("parking:node/9850380701", "sommet:623508746", Loop), // Pico de Estós o Tuca del Dalliú
    ("parking:node/9850380701", "sommet:7183756565", Loop), // Aguja Lliterola
    // Parking · près de Collado de Anglios
    ("parking:way/1072703767", "lac:way/210040995", OutAndBack), // Estany Fe
    ("parking:way/1072703767", "sommet:6571856975", Loop), // Roca Blanca
    ("parking:way/1072703767", "col:node/6540329012", OutAndBack), // Collada d'Ardonés
    // Parking · près de Cuello d'Ixeia (2)
    ("parking:way/729986136", "sommet:12860756139", OutAndBack), // Pleta Ixeia
    ("parking:way/729986136", "refuge:way/569386142", OneWay), // Refugi d'Angliós
    ("parking:way/729986136", "col:node/6540390765", OutAndBack), // Collado de Sierra Negra
    // Parking · près de Cuello d'Ixeia (3)
    ("parking:way/845136660", "refuge:way/701745128", OneWay), // Cabaña de Ardonés
    ("parking:way/845136660", "sommet:623866330", Loop), // Tuca de Roques Trencades
    ("parking:way/845136660", "col:node/3208807794", OutAndBack), // Collado Inferior de Alba
    // Parking · près de Embalse de Paso Nuevo
    ("parking:way/973342737", "col:node/12209143794", OneWay), // Port de la Glère / Puerto de la Glera
    ("parking:way/973342737", "col:node/9198277511", OutAndBack), // Cuello d'Ixeia
    ("parking:way/973342737", "col:node/3208826166", Loop), // Collado de Cregüeña
    ("parking:way/973342737", "col:node/6806621431", OutAndBack), // Collada Perdigueret
    // Parking · près de Er Estanhet
    ("parking:node/5951908688", "refuge:way/63820853", OneWay), // Hospice de France
    ("parking:node/5951908688", "lac:way/233537789", OneWay), // Ibones de la Solana de Gorgutes
    ("parking:node/5951908688", "lac:way/155211134", OutAndBack), // Étangs de le Fréche
    // Parking · près de Ibonets de Plan D'Estan
    ("parking:way/1529665811", "sommet:6812625755", OutAndBack), // Corona de Remuñe
    ("parking:way/1529665811", "sommet:1060153572", OutAndBack), // Mail Pintrat / Mall Pintrat
    ("parking:way/1529665811", "col:node/11837050046", OutAndBack), // Colladeta de Barrancs
    ("parking:way/1529665811", "lac:way/210041059", Loop), // Ibón de Salterillo
    // Parking · près de Lac Noir
    ("parking:node/13084626858", "lac:way/569372318", OutAndBack), // Lac Noir
    ("parking:node/13084626858", "sommet:1060153576", Loop), // Mont du Lys
    ("parking:node/13084626858", "col:node/1355485676", Loop), // Col de Pinata
    ("parking:node/13084626858", "col:node/1478293793", Loop), // Col Supérieur de Litérole / Collado Superior de Literola
    // Parking · près de Lac Noir (2)
    ("parking:way/584377255", "refuge:node/11190742937", OneWay), // Refuge de Maupas
    ("parking:way/584377255", "lac:way/91326532", OutAndBack), // Lac Vert
    ("parking:way/584377255", "col:node/5155430010", OutAndBack), // Col des Graués
    ("parking:way/584377255", "col:node/2132517980", OutAndBack), // Col de la Montagnette
    // Parking · près de Paso del Burro
    ("parking:way/1530149434", "col:node/6789830569", OutAndBack), // Collada de Dalliu
    ("parking:way/1530149434", "col:node/3775018319", OutAndBack), // Col des Crabioules
    ("parking:way/1530149434", "col:node/6687100873", OutAndBack), // Brecha d'Ixeia
    // Parking · près de Paso del Burro (2)
    ("parking:way/220278362", "refuge:way/220270171", OneWay), // Refugio de la Renclusa
    ("parking:way/220278362", "lac:way/696007348", Loop), // Ibonet de Paderna
    ("parking:way/220278362", "sommet:1250033266", Loop), // Pico Bonneco
    ("parking:way/220278362", "col:node/3708331229", Loop), // Puerto de la Picada / Pòrt dera Picada
    // Parking · près de Refugi dera Artiga de Lin
    ("parking:way/1214409734", "sommet:3708918164", OneWay), // Ròca dera Entecada
    ("parking:way/1214409734", "refuge:way/390374444", OneWay), // Refugio Cap de Llauset
    ("parking:way/1214409734", "sommet:1241925735", Loop), // Peña Blanca
    ("parking:way/1214409734", "sommet:3708331236", Loop), // Tuc Ròi
    // Parking · près de Refugi dera Artiga de Lin (2)
    ("parking:way/277054728", "refuge:way/983797423", OutAndBack), // Cabana de Pomero
    ("parking:way/277054728", "col:node/3708330523", Loop), // Còth des Aranesi
    ("parking:way/277054728", "col:node/3208882208", Loop), // Portillón Inferior
    // Parking · près de Refugio de Coronas
    ("parking:way/698455798", "lac:way/49157376", OneWay), // Embalse de Paso Nuevo
    ("parking:way/698455798", "col:node/6586738869", Loop), // Collada de Castanesa o dels Feixans
    ("parking:way/698455798", "lac:way/49364178", Loop), // Ibón Negro
];
