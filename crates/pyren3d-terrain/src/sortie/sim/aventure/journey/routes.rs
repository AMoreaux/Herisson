//! Static catalogue shared by the map, passage checks and simulation.
pub(super) struct Route {
    pub(super) id: &'static str,
    pub(super) name: &'static str,
    pub(super) difficulty: f64,
    pub(super) anchors: &'static [[f64; 3]],
    pub(super) school: bool,
    rope_m: Option<u16>,
}

impl Route {
    pub(super) fn ice(&self) -> bool {
        self.rope_m.is_none()
    }
    pub(super) fn rope(&self) -> Option<u16> {
        self.rope_m
    }
}

include!(concat!(env!("OUT_DIR"), "/voies.rs"));
