use super::*;
use pyren3d_terrain::{aventure_atlas::records::Reading, physio::materiel::Winter};

impl Adventure {
    pub(super) fn record_tick(&mut self, pos: [f64; 2], now: f64, group_size: u8) {
        let run = &self.physio.run;
        let Some(start) = run.origin.as_ref() else {
            return;
        };
        let altitude = run.samples.last().map_or(start.h, |p| p.h);
        let w = run.wx_now();
        let weather = w.as_ref().map(|wx| {
            let v = wx.values();
            (
                wx.wx(altitude).t_c,
                v.wind_kmh,
                v.rain_mm_h > 0.,
                v.snowfall_cm_h > 0.,
            )
        });
        let snow = run.manual_ground.map(|g| {
            matches!(g.winter, Winter::Neve | Winter::Snow)
                || w.as_ref().is_some_and(|wx| wx.wx(altitude).fresh_snow)
        });
        let origin = self
            .book
            .current
            .start
            .as_ref()
            .and_then(|id| self.atlas.get(id))
            .map(|s| (s.id.as_str(), s.name.as_str()));
        self.book.records.tick(Reading {
            trip: &self.trip_id,
            origin,
            pos,
            start: [start.x, start.y],
            clock: run.clock_s,
            now: now as u64,
            distance: run.rt.session.distance_m,
            ascent: run.rt.session.ascent_m,
            pack_g: self.pack.mass_g(),
            team: group_size.max(1),
            weather,
            snow,
            day: self.journey.ambient() >= 0.55,
        });
    }

    pub(super) fn records_view(&self) -> Value {
        let mut view = self.book.records.view();
        // A known summit has a guestbook even if nobody has posted a time.
        // Keep the positions and the names of undiscovered sites private.
        let mut peaks = Vec::new();
        let mut visited = 0_usize;
        for site in &self.atlas.sites {
            let stamped = self.journey.visited(&site.id);
            visited += usize::from(stamped);
            if site.family == "sommet" && (stamped || self.book.known.contains(&site.id)) {
                peaks.push(json!({"id":site.id,"name":site.name,"visited":stamped}));
            }
        }
        view["gps"] = json!(self.pack.gps());
        view["peaks"] = Value::Array(peaks);
        view["catalogue"] = json!(pyren3d_terrain::catalogue::bundled().revision);
        view["visited"] = json!(visited);
        view["total"] = json!(self.atlas.sites.len());
        if view["origin"].is_null() && self.physio.run.rt.session.distance_m == 0. {
            if let Some(start) = self.physio.run.origin {
                use pyren3d_terrain::aventure_atlas::records::start_line;
                view["origin"] = json!(start_line([start.x, start.y]).map(|(id, _)| id));
            }
        }
        view
    }
}
