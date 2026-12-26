//! « Heure du jour » (US-18) in the frame loop: the mode asked for, the real
//! sun once per minute, the shadow-map quality guard, and `pyren3dSunInfo`.
//! Reads the camera; never moves it.

use std::cell::RefCell;

use pyren3d_terrain::{
    format_hour_minute, format_hours, lighting, sun_label, utc_to_madrid, FrameGovernor, SunMode,
    DEFAULT_SUN_MODE,
};

use super::App;
use crate::lighting as ui;
use crate::shadow::ShadowQuality;

struct LightingState {
    mode: SunMode,
    /// Minute (since the epoch) of the light last computed; the real sun
    /// moves about 0.25° a minute, so the shadow map follows once a minute.
    minute: Option<i64>,
    /// Lowers the shadow map once « Détail du relief » has nothing left to give.
    governor: FrameGovernor,
    frame_no: u64,
    /// Instant of the Trail replay sun last applied (decision 25).
    trail_sun: Option<f64>,
}

thread_local! {
    static STATE: RefCell<LightingState> = RefCell::new(LightingState {
        mode: DEFAULT_SUN_MODE,
        minute: None,
        governor: FrameGovernor::new(),
        frame_no: 0,
        trail_sun: None,
    });
}

impl App {
    /// Keep the clock and the rules for visibility independent of the display.
    pub(super) fn sun_light(&self) -> pyren3d_terrain::Lighting {
        self.gpu
            .as_ref()
            .map(|g| g.lighting)
            .or(self.weather.base_light)
            .unwrap_or_else(|| lighting(DEFAULT_SUN_MODE, js_sys::Date::now(), 42.6, 0.6))
    }

    /// Once per frame, before drawing.
    pub(super) fn lighting_frame(&mut self, frame_ms: f64) {
        let real_now = js_sys::Date::now();
        let request = ui::take_request().filter(|_| self.trail.adventure.is_none());
        if request.is_some() {
            self.dawn_offset_ms = None;
        }
        let now = if self.trail.adventure.is_some() {
            pyren3d_terrain::aventure::climate::game_time(real_now / 1000.) * 1000.
        } else {
            real_now + self.dawn_offset_ms.unwrap_or_default()
        };
        let minute = (now / 60_000.0).floor() as i64;
        let adventure = self.trail.adventure.as_ref();
        let wake = adventure.and_then(|a| a.wake.or(a.departure.and(a.morning)));
        let camp_ms = adventure
            .and_then(|a| a.evening)
            .map(|s| s.scene_ms())
            .or_else(|| wake.map(|w| w.scene_ms()))
            .or_else(|| {
                let (_, seconds) = self.tent_view()?;
                let [x, _, z] = self.trail.feet;
                let (lon, lat) = self.layout.projection.to_wgs84(x, z);
                let rise = crate::personal_camp::sunrise(now, lat, lon)?;
                Some(crate::adventure_clock::CampWake::tent_ms(rise, seconds))
            });
        let lat = self.layout.projection.center_lat_deg;
        let lon = self.layout.projection.center_lon_deg;
        let trail_sun = self
            .race
            .as_ref()
            .map(|race| (race.at / 60000.).floor() * 60000.)
            .or_else(|| camp_ms.map(|ms| (ms / 10000.).floor() * 10000.))
            .or_else(|| {
                self.dawn
                    .as_ref()
                    .map(|d| (d.scene_ms() / 5000.).floor() * 5000.)
            })
            .or_else(|| {
                self.trail
                    .adventure
                    .as_ref()
                    .map(|_| minute as f64 * 60_000.)
            })
            .or(self.trail.sun)
            .or_else(|| {
                self.seat
                    .as_ref()
                    .map(|s| (s.time_ms / 10000.).floor() * 10000.)
            });
        let (changed, mode, slow) = STATE.with(|state| {
            let mut state = state.borrow_mut();
            state.frame_no += 1;
            let mut changed = false;
            // US-22: the Rejeu lights the scene at the track's time; leaving
            // it restores the mode chosen in the pill (never changed).
            if state.trail_sun != trail_sun {
                state.trail_sun = trail_sun;
                changed = true;
            }
            if let Some(mode) = request {
                state.mode = mode;
                changed = true;
            }
            if state.minute != Some(minute) {
                state.minute = Some(minute);
                changed = true;
            }
            // The relief guard acts first; this one only once it is at its lowest.
            let slow = if self.relief.level == 0
                && self
                    .gpu
                    .as_ref()
                    .is_some_and(|gpu| gpu.shadow.quality != ShadowQuality::Off)
            {
                state.governor.push(frame_ms)
            } else {
                state.governor.reset();
                false
            };
            let mode = if self.trail.adventure.is_some() || self.dawn_offset_ms.is_some() {
                SunMode::RealTime
            } else {
                state.mode
            };
            (changed, mode, slow)
        });
        // Preserve the full scene clock for smooth sidereal motion between
        // the quantized updates of the terrain shadow map.
        let sky_ms = if let Some(race) = &self.race {
            race.at
        } else if let Some(ms) = camp_ms {
            ms
        } else if let Some(d) = &self.dawn {
            d.scene_ms()
        } else if self.trail.adventure.is_some() {
            now
        } else {
            self.trail
                .sun
                .or_else(|| self.seat.as_ref().map(|s| s.time_ms))
                .unwrap_or_else(|| self.scene_unix_ms())
        };
        let eye = self.camera.position;
        let (sky_lon, sky_lat) = self.layout.projection.to_wgs84(eye.x.into(), eye.z.into());
        if let Some(gpu) = &mut self.gpu {
            gpu.sky_rotation = crate::celestial::sky_rotation(sky_ms, sky_lat, sky_lon);
            let meteor_time = self.dawn.as_ref().and_then(|d| match d.story {
                crate::parenthese::Story::Tale(crate::parenthese::Tale::Ember)
                    if (55. ..129.).contains(&d.seconds()) =>
                {
                    Some(d.seconds() + 98.)
                }
                crate::parenthese::Story::Stars => Some(d.seconds()),
                crate::parenthese::Story::Crossing => d.crossing_meteors(),
                crate::parenthese::Story::Firefly if (110. ..132.).contains(&d.seconds()) => {
                    Some(d.seconds() + 52.)
                }
                _ => None,
            });
            gpu.meteor = if let Some(seconds) = meteor_time {
                if super::app_map::reduced_motion() {
                    [[0.; 4]; 2]
                } else {
                    crate::meteors::story(seconds, self.camera.heading_deg, self.camera.pitch_deg)
                }
            } else if self.trail.adventure.is_some() && super::app_map::reduced_motion() {
                [[0.; 4]; 2]
            } else if self.trail.adventure.is_some()
                && self.dawn.is_none()
                && pyren3d_terrain::aventure::climate::meteor_shower(sky_ms / 1000.)
            {
                crate::meteors::shower(real_now, sky_ms, gpu.sky_rotation)
            } else {
                crate::meteors::meteor(real_now, sky_ms, gpu.sky_rotation)
            };
            gpu.moon = crate::celestial::moon(sky_ms, sky_lat, sky_lon, eye.y.into());
            if changed {
                // Preserve the shadow cache between lighting updates.
                gpu.moon_shadow = gpu.moon.disc[..3].try_into().unwrap();
            }
            if slow {
                let lower = gpu.shadow.quality.lower();
                web_sys::console::warn_1(
                    &format!("Ombres abaissées à {lower:?} : images trop lentes").into(),
                );
                gpu.set_shadow_quality(lower);
            }
        }
        if changed {
            let mut base = match trail_sun {
                Some(at) => lighting(SunMode::RealTime, at, lat, lon),
                None => lighting(mode, now, lat, lon),
            };
            // Keep the first light warm until it clears the local ridge.
            // Only the palette is relative to the skyline, never the sun vector.
            if let Some(wake) = wake {
                let el = base.elevation_deg;
                let palette = pyren3d_terrain::realtime_palette(
                    (el - wake.elevation).max(el.min(0.)),
                    base.azimuth_deg,
                );
                base = pyren3d_terrain::light_for(base.azimuth_deg, el, palette);
            }
            // US-30: the weather dims and greys it; the hour stays master.
            if let Some(a) = self
                .trail
                .adventure
                .as_ref()
                .filter(|_| self.dawn.is_none() && base.elevation_deg < 0.)
            {
                let fill =
                    (a.journey.ambient() as f32 * 0.11 + 0.07) * (-base.elevation_deg / 6.).min(1.);
                for (channel, tint) in base.ambient.iter_mut().zip([0.72, 0.84, 1.0]) {
                    *channel += fill * tint;
                }
            }
            self.weather.base_light = Some(base);
            if let Some(gpu) = &mut self.gpu {
                gpu.lighting =
                    pyren3d_terrain::weather::apply_to_lighting(&base, &self.weather.render);
            }
            let local = utc_to_madrid(now);
            let hour = mode.slider_hour(now);
            ui::paint(
                mode,
                &sun_label(mode, now),
                &format_hour_minute(local.hour, local.minute),
                hour,
                &format_hours(hour),
            );
        }
        if changed || STATE.with(|s| s.borrow().frame_no & 15 == 0) {
            self.publish_sun_info(mode, now);
        }
    }

    /// US-32: the scene time (US-18), Unix ms: now in « temps réel »; today
    /// at the slider's hour (Europe/Paris = Europe/Madrid rules) with the
    /// hour slider or a preset.
    pub(super) fn scene_unix_ms(&self) -> f64 {
        if let Some(d) = &self.dawn {
            return d.scene_ms();
        }
        let now = js_sys::Date::now();
        if self.trail.adventure.is_some() {
            return pyren3d_terrain::aventure::climate::game_time(now / 1000.) * 1000.;
        }
        if let Some(offset) = self.dawn_offset_ms {
            return now + offset;
        }
        match STATE.with(|s| s.borrow().mode) {
            mode @ (SunMode::Hour(_) | SunMode::Preset(_)) => {
                let h = mode.slider_hour(now);
                let c = pyren3d_terrain::fantome::tz::paris_civil((now / 1_000.0) as i64);
                let minutes = (f64::from(h) * 60.0).round() as u32;
                pyren3d_terrain::fantome::tz::paris_to_utc(
                    c.y,
                    c.mo,
                    c.d,
                    minutes / 60,
                    minutes % 60,
                ) as f64
                    * 1_000.0
            }
            _ => now,
        }
    }

    fn publish_sun_info(&self, mode: SunMode, now: f64) {
        let local = utc_to_madrid(now);
        let Some(gpu) = &self.gpu else { return };
        let light = &gpu.lighting;
        let shadow = &gpu.shadow;
        let [x, y, z, _] = gpu.moon.disc;
        let moon = serde_json::json!({
            "azimuth": x.atan2(z).to_degrees().rem_euclid(360.),
            "elevation": y.asin().to_degrees(),
            "illuminated": gpu.moon.light[3],
        });
        ui::publish_info(format!(
            "{{\"moon\":{moon},\"mode\":\"{}\",\"label\":{},\"localTime\":\"{:04}-{:02}-{:02} {:02}:{:02}\",\"azimuth\":{:.2},\"elevation\":{:.2},\"shadowMap\":{{\"enabled\":{},\"active\":{},\"size\":{}}},\"shadowRecomputes\":{},\"detail\":{},\"gpuClass\":\"{:?}\"}}",
            mode.key(),
            serde_json::Value::String(sun_label(mode, now)),
            local.year,
            local.month,
            local.day,
            local.hour,
            local.minute,
            light.azimuth_deg,
            light.elevation_deg,
            shadow.quality != ShadowQuality::Off,
            shadow.ready(),
            shadow.quality.size(),
            shadow.recomputes,
            shadow.quality != ShadowQuality::Off,
            gpu.gpu_class,
        ));
    }
}
