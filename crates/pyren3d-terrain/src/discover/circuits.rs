//! Long circuits are ordered sets of anchored places, never scaled tracks.
//! A separate link ID avoids reusing the ID of a short loop to the same lake.
use super::{routes::make_route, Network, Route, RouteKind};
use crate::Difficulty;

struct Circuit {
    start: &'static str,
    id: &'static str,
    name: &'static str,
    stops: &'static [&'static str],
}

impl Network {
    pub fn circuit_routes(&self, start: usize) -> impl Iterator<Item = Route> + '_ {
        CIRCUITS
            .iter()
            .filter(move |c| c.start == self.places[start].id)
            .filter_map(move |c| self.circuit(start, c))
    }

    fn circuit(&self, start: usize, c: &Circuit) -> Option<Route> {
        let mut node = self.node_of(start)?;
        let mut legs = Vec::new();
        let mut marker = None;
        for &id in c.stops.iter().chain(std::iter::once(&c.start)) {
            let place = self.places.iter().position(|p| p.id == id)?;
            let next = self.node_of(place)?;
            let path = self.graph.shortest_path(node, next, f64::INFINITY, |i| {
                // Prefer less technical alternatives when they exist.
                if self.graph.edges[i].difficulty >= Difficulty::T5 {
                    4.0
                } else {
                    1.0
                }
            })?;
            legs.extend(path);
            if marker.is_none() && place != start {
                marker = self
                    .destinations
                    .iter()
                    .position(|d| d.place == place)
                    .map(|dest| (dest, legs.len()));
            }
            node = next;
        }
        let (dest, out) = marker?;
        let mut route = make_route(
            &self.graph,
            RouteKind::Loop,
            dest,
            &self.destinations[dest],
            legs,
            out,
        );
        route.circuit = Some(c.id);
        route.name = c.name.into();
        route.dest_name = c.name.into();
        Some(route)
    }

    pub fn route_destination_id(&self, route: &Route) -> &str {
        route
            .circuit
            .unwrap_or(&self.places[self.destinations[route.dest].place].id)
    }
}

#[rustfmt::skip]
const CIRCUITS: [Circuit; 12] = [
    Circuit {
        start: "refuge:node/11190742937", // Refuge de Maupas
        id: "tour:pyrenees/45",
        name: "Balcon de Maupas",
        stops: &[
            "sommet:7180653529", // Turonet de Gorgutes
            "lac:way/173198212", // Ibón de Coll de Toro
            "parking:way/1319030217", // Parking · près de Brecha de Alba
        ],
    },
    Circuit {
        start: "parking:node/13084626222", // Planière des allemands
        id: "tour:pyrenees/50",
        name: "Tour de la Frèche",
        stops: &[
            "parking:way/436684767", // Parking Llanos del Hospital
            "lac:way/181168954", // Ivons de l'Escaleta
            "parking:way/725249140", // Parking · près de Basa del Onso
            "parking:way/63666668", // Aparcamiento Hospital de Benasque
            "parking:way/1529665811", // Parking · près de Ibonets de Plan D'Estan
            "lac:way/333536062", // Estanh dera Poriaca
        ],
    },
    Circuit {
        start: "refuge:way/1190012180", // Refuge de Vénasque
        id: "tour:pyrenees/60",
        name: "Traversée de Vénasque",
        stops: &[
            "parking:way/1319030217", // Parking · près de Brecha de Alba
            "sommet:623866294", // Espax (Igea)
            "parking:way/1394121791", // Parking recepción
            "parking:way/436684767", // Parking Llanos del Hospital
            "lac:way/297107219", // Basetas del Portillón
            "lac:way/219456585", // Boum de Venasque
        ],
    },
    Circuit {
        start: "refuge:way/390798950", // Cabaña de Lliterola
        id: "tour:pyrenees/72",
        name: "Haute ronde de Lliterola",
        stops: &[
            "lac:way/192728276", // Ibón de Villamuerta
            "parking:way/436684767", // Parking Llanos del Hospital
            "lac:way/49157376", // Embalse de Paso Nuevo
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "col:node/12390391788", // Cuello Gordo
        ],
    },
    Circuit {
        start: "refuge:way/374407667", // Refugio de Coronas
        id: "tour:pyrenees/85",
        name: "Tour de Coronas",
        stops: &[
            "lac:way/63663212", // Ibonet de Batisielles
            "sommet:6789830568", // Tuca del Frontonet
            "refuge:way/390798950", // Cabaña de Lliterola
            "lac:way/173198212", // Ibón de Coll de Toro
            "lac:way/192728276", // Ibón de Villamuerta
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "parking:way/1553196061", // Parking El Molino
        ],
    },
    Circuit {
        start: "refuge:way/220270171", // Refugio de la Renclusa
        id: "tour:pyrenees/100",
        name: "Les Cent de la Renclusa",
        stops: &[
            "lac:way/63663212", // Ibonet de Batisielles
            "lac:way/210041073", // Estany del Mig
            "lac:way/210040995", // Estany Fe
            "sommet:623866330", // Tuca de Roques Trencades
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "parking:way/436684767", // Parking Llanos del Hospital
            "lac:way/173198212", // Ibón de Coll de Toro
        ],
    },
    Circuit {
        start: "parking:way/436684767", // Parking Llanos del Hospital
        id: "tour:pyrenees/120",
        name: "Grand tour de Llanos",
        stops: &[
            "parking:way/973342737", // Parking · près de Embalse de Paso Nuevo
            "sommet:623866330", // Tuca de Roques Trencades
            "col:node/6568182777", // Colladeta de Riueño
            "parking:node/9850380701", // Parking · près de Cabaña de Santa Ana
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "parking:way/725249140", // Parking · près de Basa del Onso
            "lac:way/181168951", // Ivon Rodó de l'Escaleta
            "lac:way/297107218", // Basetas del Portillón
            "sommet:3708331236", // Tuc Ròi
            "parking:node/13084626222", // Planière des allemands
        ],
    },
    Circuit {
        start: "refuge:way/188469292", // Refugi dera Artiga de Lin
        id: "tour:pyrenees/145",
        name: "Les Hauts d’Artiga",
        stops: &[
            "lac:way/173198210", // Estanhon des Pois
            "sommet:7180653529", // Turonet de Gorgutes
            "parking:node/13084626222", // Planière des allemands
            "sommet:3708330524", // Malh Ròi / Pic de Roye
            "refuge:way/390798950", // Cabaña de Lliterola
            "col:node/6789830569", // Collada de Dalliu
            "lac:way/121570345", // Ibón de Escarpinosa
            "lac:way/210040995", // Estany Fe
            "sommet:623866330", // Tuca de Roques Trencades
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "lac:way/173198212", // Ibón de Coll de Toro
        ],
    },
    Circuit {
        start: "parking:way/63666668", // Aparcamiento Hospital de Benasque
        id: "tour:pyrenees/170",
        name: "La Grande de Benasque",
        stops: &[
            "lac:way/181168954", // Ivons de l'Escaleta
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "parking:way/1553196061", // Parking El Molino
            "sommet:6687100857", // El Peñasco
            "sommet:623866294", // Espax (Igea)
            "sommet:623866330", // Tuca de Roques Trencades
            "sommet:4214106089", // Pico Llauset
            "lac:way/49364183", // Ibón Alto de Vallibierna
            "lac:way/192747788", // Ibón de Escarpinosa
            "sommet:6789830568", // Tuca del Frontonet
            "refuge:way/390798950", // Cabaña de Lliterola
            "lac:way/173602838", // Ibons Bllancos de Lliterola
            "parking:node/5951908688", // Parking · près de Er Estanhet
            "lac:way/333536062", // Estanh dera Poriaca
            "parking:node/13084626222", // Planière des allemands
            "parking:way/1529665811", // Parking · près de Ibonets de Plan D'Estan
            "parking:way/220278362", // Parking · près de Paso del Burro (2)
            "parking:way/436684767", // Parking Llanos del Hospital
        ],
    },
    Circuit {
        start: "refuge:way/850069362", // Abrigo de la Besurta
        id: "tour:pyrenees/205",
        name: "Odyssée de la Besurta",
        stops: &[
            "lac:way/49364183", // Ibón Alto de Vallibierna
            "refuge:way/390798950", // Cabaña de Lliterola
            "parking:way/277054728", // Parking · près de Refugi dera Artiga de Lin (2)
            "lac:way/188485342", // Baseta de Coll de Toro
            "parking:way/436684767", // Parking Llanos del Hospital
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "sommet:623866330", // Tuca de Roques Trencades
            "col:node/6568182777", // Colladeta de Riueño
            "refuge:way/569386142", // Refugi d'Angliós
            "lac:way/210041064", // Estany del' Ubaga
            "lac:way/333536062", // Estanh dera Poriaca
            "parking:node/5951908688", // Parking · près de Er Estanhet
            "parking:node/13084626222", // Planière des allemands
            "lac:way/569372318", // Lac Noir
            "refuge:node/11190742937", // Refuge de Maupas
            "lac:way/206264934", // Ibón de Gorgutes
        ],
    },
    Circuit {
        start: "refuge:way/63820853", // Hospice de France
        id: "tour:pyrenees/250",
        name: "Les Confins du Luchonnais",
        stops: &[
            "parking:way/710998555", // Aparcament gratuït
            "lac:way/173198210", // Estanhon des Pois
            "parking:way/220278362", // Parking · près de Paso del Burro (2)
            "sommet:623866330", // Tuca de Roques Trencades
            "lac:way/49364183", // Ibón Alto de Vallibierna
            "lac:way/192747788", // Ibón de Escarpinosa
            "sommet:6789830568", // Tuca del Frontonet
            "lac:way/210041027", // Ibonet de Literola
            "parking:way/1529665811", // Parking · près de Ibonets de Plan D'Estan
            "parking:node/13084626222", // Planière des allemands
            "sommet:4146181650", // Malh Pujavaquèr
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "parking:way/828457710", // Parking (5)
            "parking:way/845136660", // Parking · près de Cuello d'Ixeia (3)
            "col:node/6568182777", // Colladeta de Riueño
            "lac:way/206264934", // Ibón de Gorgutes
            "lac:way/91326495", // Lac d'Enfer
            "lac:way/569372318", // Lac Noir
        ],
    },
    Circuit {
        start: "parking:way/34983460", // Parking de l’Hospice de France
        id: "tour:pyrenees/330",
        name: "Grande ronde de la Maladeta",
        stops: &[
            "lac:way/569372318", // Lac Noir
            "parking:way/584377255", // Parking · près de Lac Noir (2)
            "refuge:node/11190742937", // Refuge de Maupas
            "lac:way/206264934", // Ibón de Gorgutes
            "lac:way/49364179", // Estany de Cap de Llauset
            "refuge:way/390374444", // Refugio Cap de Llauset
            "col:node/6789830567", // Collada del Frontonet
            "lac:way/192747788", // Ibón de Escarpinosa
            "sommet:623866294", // Espax (Igea)
            "parking:way/220278362", // Parking · près de Paso del Burro (2)
            "lac:way/181168951", // Ivon Rodó de l'Escaleta
            "refuge:way/983797423", // Cabana de Pomero
            "col:node/2715481367", // Col Inférieur de Litérole / Collado Inferior de Lliterola
            "lac:way/220275669", // Ibonet de Remuñe
            "lac:way/220275664", // Ibones de Remuñe
            "col:node/3208794087", // Collado de Paderna
            "parking:node/5951908688", // Parking · près de Er Estanhet
            "parking:node/13084626222", // Planière des allemands
            "sommet:2098614304", // Pic d'Arrès
            "parking:way/710998555", // Aparcament gratuït
            "refuge:way/569386142", // Refugi d'Angliós
            "col:node/6568182777", // Colladeta de Riueño
            "sommet:623866309", // Pico de Castanesa
            "parking:way/845136660", // Parking · près de Cuello d'Ixeia (3)
            "parking:way/729986136", // Parking · près de Cuello d'Ixeia (2)
            "lac:way/697027363", // Ibonets de Plan D'Estan
            "parking:way/1529665811", // Parking · près de Ibonets de Plan D'Estan
        ],
    },
];
