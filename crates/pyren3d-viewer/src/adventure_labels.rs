//! Place measured map buttons in CSS pixels, preserving their geographic anchors.
use pyren3d_terrain::aventure_atlas::Site;

/// Public map references. This is independent of visits and legendary rewards.
pub(crate) fn landmark(site: &Site) -> bool {
    matches!(site.family, "refuge" | "sommet")
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Tier {
    Active,
    Landmark,
    HighPeak,
    NamedPeak,
    Point,
    Named,
    Detail,
}

impl Tier {
    pub fn site(site: &Site, objective: &str) -> Self {
        match site.family {
            "refuge" => Self::Landmark,
            "sommet" if site.iconic || site.id == objective => Self::Landmark,
            "sommet" if site.altitude.is_some_and(|h| h >= 3000.) => Self::HighPeak,
            "sommet" if site.has_toponym => Self::NamedPeak,
            "sommet" => Self::Point,
            _ if site.id == objective => Self::Active,
            "col" | "lac" if site.has_toponym => Self::Named,
            _ => Self::Detail,
        }
    }

    pub fn visible(self, metres_per_pixel: f64) -> bool {
        // Match the overview's 94 CSS pixel scale bar, regardless of device DPI.
        match self {
            Self::Landmark | Self::Active | Self::HighPeak => true,
            Self::Named | Self::NamedPeak => metres_per_pixel * 94. < 500.,
            Self::Detail | Self::Point => metres_per_pixel * 94. < 200.,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    fn overlaps(self, b: Self) -> bool {
        self.x < b.x + b.w + 6.
            && b.x < self.x + self.w + 6.
            && self.y < b.y + b.h + 6.
            && b.y < self.y + self.h + 6.
    }
}

fn place(
    [x, y]: [f32; 2],
    [w, h]: [f32; 2],
    [width, height]: [f32; 2],
    used: &[Rect],
) -> Option<Rect> {
    if w <= 0. || h <= 0. || w + 12. > width || h + 12. > height {
        return None;
    }
    let center = (x - w / 2.).clamp(6., width - w - 6.);
    let mut candidates = vec![y - h - 16., y + 16.];
    for r in used {
        candidates.extend([r.y - h - 6., r.y + r.h + 6.]);
    }
    candidates
        .into_iter()
        .flat_map(|top| {
            [center, x - w - 16., x + 16.].map(|left| Rect {
                x: left,
                y: top,
                w,
                h,
            })
        })
        .filter(|r| {
            r.x >= 6.
                && r.x + w <= width - 6.
                && r.y >= 6.
                && r.y + h <= height - 6.
                && (r.y + h <= y - 12. || r.y >= y + 12.)
                && !used.iter().any(|b| r.overlaps(*b))
        })
        .min_by(|a, b| {
            let cost = |r: &Rect| (r.x + w / 2. - x).hypot(r.y + h / 2. - y);
            cost(a).total_cmp(&cost(b))
        })
}

// Put the symbol at its geographic anchor whenever possible. Move it only
// to clear a control, the edge of the screen or another symbol.
fn symbol(
    [x, y]: [f32; 2],
    [w, h]: [f32; 2],
    [width, height]: [f32; 2],
    used: &[Rect],
) -> Option<Rect> {
    if w <= 0. || h <= 0. || w + 12. > width || h + 12. > height {
        return None;
    }
    let cx = (x - w / 2.).clamp(6., width - w - 6.);
    let cy = (y - h / 2.).clamp(6., height - h - 6.);
    let candidate = |x, y| Rect { x, y, w, h };
    let free = |r: &Rect| {
        r.x >= 6.
            && r.y >= 6.
            && r.x + w <= width - 6.
            && r.y + h <= height - 6.
            && !used.iter().any(|b| r.overlaps(*b))
    };
    let center = candidate(cx, cy);
    if free(&center) {
        return Some(center);
    }
    // At massif scale whole ridges can occupy a single row and column.
    // Also try the corners of occupied boxes to keep pins near the ridge.
    let mut best = None;
    let mut distance = f32::INFINITY;
    for r in used {
        let (left, right) = (r.x - w - 6., r.x + r.w + 6.);
        let (top, bottom) = (r.y - h - 6., r.y + r.h + 6.);
        for (u, v) in [
            (left, cy),
            (right, cy),
            (cx, top),
            (cx, bottom),
            (left, top),
            (right, top),
            (left, bottom),
            (right, bottom),
        ] {
            let cost = (u - cx).powi(2) + (v - cy).powi(2);
            if cost < distance && free(&candidate(u, v)) {
                best = Some(candidate(u, v));
                distance = cost;
            }
        }
    }
    best.or_else(|| place([x, y], [w, h], [width, height], used))
}

fn caption(icon: Rect, [w, h]: [f32; 2], [width, height]: [f32; 2], used: &[Rect]) -> Option<Rect> {
    if w + 12. > width {
        return None;
    }
    let x = (icon.x + (icon.w - w) / 2.).clamp(6., width - w - 6.);
    let y = icon.y + (icon.h - h) / 2.;
    [
        (x, icon.y - h - 6.),
        (x, icon.y + icon.h + 6.),
        (icon.x - w - 6., y),
        (icon.x + icon.w + 6., y),
    ]
    .into_iter()
    .map(|(x, y)| Rect { x, y, w, h })
    .find(|r| {
        r.x >= 6.
            && r.x + w <= width - 6.
            && r.y >= 6.
            && r.y + h <= height - 6.
            && !used.iter().any(|b| r.overlaps(*b))
    })
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn draw(
    doc: &web_sys::Document,
    screen: [f32; 2],
    metres_per_pixel: f64,
    mut targets: Vec<(Tier, String, (f32, f32))>,
) {
    use wasm_bindgen::JsCast;
    let mut shown = std::collections::HashSet::new();
    // Both maps must measure the symbols at their new size on the zoom frame.
    if let Some(layer) = doc.get_element_by_id("av-visited") {
        let wide = metres_per_pixel * 94. >= 1000.;
        if wide != layer.has_attribute("data-wide") {
            if wide {
                let _ = layer.set_attribute("data-wide", "");
            } else {
                let _ = layer.remove_attribute("data-wide");
            }
        }
    }
    let mut used = obstacles(doc);
    let mut pins = Vec::new();
    targets.sort_by_key(|t| t.0);
    let mut captions = Vec::new();
    // Reserve every symbol and the active objective before filling spare
    // space with names, then secondary places.
    let main = targets.partition_point(|(tier, _, _)| *tier <= Tier::Point);
    for group in [&targets[..main], &targets[main..]] {
        for &(tier, ref id, (x, y)) in group {
            let Some(pin) = doc.get_element_by_id(id) else {
                continue;
            };
            let rect = pin.get_bounding_client_rect();
            let size = [rect.width() as f32, rect.height() as f32];
            let marker = matches!(
                tier,
                Tier::Landmark | Tier::HighPeak | Tier::NamedPeak | Tier::Point
            );
            let layout = if marker { symbol } else { place };
            let Some(r) = layout([x, y], size, screen, &used) else {
                continue;
            };
            let start = if marker {
                r.h / 2.
            } else if y < r.y {
                0.
            } else {
                r.h
            };
            let dx = x - r.x - r.w / 2.;
            let dy = y - r.y - start;
            let length = dx.hypot(dy);
            // Do not fill distant gaps with long leaders for minor places.
            if tier > Tier::HighPeak && length > 70. {
                continue;
            }
            used.push(r);
            if marker {
                captions.push((pins.len(), r));
            }
            let style = format!(
                "--pin-x:{:.1}px;--pin-y:{:.1}px;--start:{start}px;\
                     --length:{length:.1}px;--angle:{:.4}rad;visibility:visible",
                r.x,
                r.y,
                dy.atan2(dx)
            );
            shown.insert(id.as_str());
            pins.push((pin, style));
        }
        // Reserve all symbols before allowing names to take any space.
        for (index, icon) in captions.drain(..) {
            let (pin, style) = &mut pins[index];
            let Some(label) = pin.last_element_child() else {
                continue;
            };
            let rect = label.get_bounding_client_rect();
            if let Some(r) = caption(
                icon,
                [rect.width() as f32, rect.height() as f32],
                screen,
                &used,
            ) {
                used.push(r);
                style.push_str(&format!(
                    ";--label-x:{:.1}px;--label-y:{:.1}px;--label-show:visible",
                    r.x - icon.x,
                    r.y - icon.y
                ));
            }
        }
    }
    // Batch DOM writes, including removal of stale pins after zooming out.
    if let Ok(previous) = doc.query_selector_all("#av-visited button[style]") {
        for i in 0..previous.length() {
            if let Some(pin) = previous
                .item(i)
                .and_then(|n| n.dyn_into::<web_sys::Element>().ok())
            {
                if !shown.contains(pin.id().as_str()) {
                    let _ = pin.remove_attribute("style");
                }
            }
        }
    }
    for (pin, style) in pins {
        if pin.get_attribute("style").as_deref().unwrap_or_default() != style {
            let _ = pin.set_attribute("style", &style);
        }
    }
}

/// Reserve HUD space before measuring the place buttons. Hidden controls
/// have no layout box. The compass includes a return label below the dial.
#[cfg(target_arch = "wasm32")]
fn obstacles(doc: &web_sys::Document) -> Vec<Rect> {
    [
        "#rh-views",
        "#av-quick",
        "#av-compass",
        ".av-scale",
        "#credits-open",
        "#adventure-party",
        "#av-map-switch",
        "#navigation-runner",
        "#rh-mobile",
        ".rh-controls",
        ".rh-clock",
        ".rh-weather",
        "#rh-character",
        "#rh-hotbar",
        "#rh-navigation",
    ]
    .into_iter()
    .filter_map(|selector| {
        let r = doc
            .query_selector(selector)
            .ok()??
            .get_bounding_client_rect();
        (r.width() > 0. && r.height() > 0.).then(|| {
            let compass = selector == "#av-compass";
            Rect {
                x: r.x() as f32 - if compass { 38. } else { 0. },
                y: r.y() as f32,
                w: r.width() as f32 + if compass { 38. } else { 0. },
                h: r.height() as f32 + if compass { 32. } else { 0. },
            }
        })
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{
        aventure_atlas::Atlas, parse_refuges, peaks_from_geojson, AreaBounds, TileIndex,
    };

    fn atlas() -> Atlas {
        let index: TileIndex =
            serde_json::from_str(include_str!("../../pyren3d-terrain/tests/index-glo30.json"))
                .unwrap();
        let layout = index.layout();
        Atlas::build(
            &layout.projection,
            &AreaBounds::for_layout(&layout, index.bounds_wgs84),
            &peaks_from_geojson(include_str!("../../../data/peaks.geojson")).unwrap(),
            &parse_refuges(include_str!("../assets/refuges.geojson")).unwrap(),
            &[],
            |_| Some(2222.),
        )
    }

    #[test]
    fn overview_shows_all_three_thousanders_and_zoom_reveals_the_other_peaks() {
        let atlas = atlas();
        let mut high = 0;
        let mut named = 0;
        let mut points = 0;
        let mut huts = 0;
        for site in &atlas.sites {
            let tier = Tier::site(site, "");
            assert!(Tier::site(site, &site.id).visible(8.));
            if site.family == "refuge" {
                assert!(tier.visible(50.));
                huts += 1;
            } else if site.family != "sommet" {
                assert!(!landmark(site));
            } else if site.altitude.unwrap() >= 3000. {
                assert!(landmark(site));
                assert!(tier.visible(50.));
                high += 1;
            } else {
                assert!(landmark(site));
                assert!(!tier.visible(500. / 94.));
                assert_eq!(tier.visible(200. / 94.), site.has_toponym);
                assert!(tier.visible(1.));
                if site.has_toponym {
                    named += 1;
                } else {
                    points += 1;
                }
            }
        }
        assert!(huts > 0);
        assert_eq!((high, named, points), (85, 141, 202));
        assert_eq!(atlas.sites.iter().filter(|s| s.iconic).count(), 15);
        assert!(!Tier::Detail.visible(200. / 94.));
        assert!(!Tier::Named.visible(500. / 94.));
    }

    #[test]
    fn entire_massif_keeps_distinct_hit_targets_at_the_widest_zoom() {
        let atlas = atlas();
        let mut sites: Vec<_> = atlas
            .sites
            .iter()
            .filter(|s| Tier::site(s, "").visible(60.))
            .collect();
        sites.sort_by_key(|s| Tier::site(s, ""));
        for screen in [[390., 844.], [1440., 840.]] {
            let mut used = vec![Rect {
                x: 0.,
                y: 0.,
                w: screen[0],
                h: 96.,
            }];
            for site in &sites {
                let [x, y] = site.xy.map(|m| (m / 60.) as f32);
                let anchor = [screen[0] / 2. + x, screen[1] / 2. - y];
                let icon = symbol(anchor, [26., 26.], screen, &used)
                    .unwrap_or_else(|| panic!("no room for {} on {screen:?}", site.name));
                assert!(!used.iter().any(|r| icon.overlaps(*r)));
                used.push(icon);
            }
        }
    }

    #[test]
    fn clustered_icons_survive_before_names_and_avoid_the_hud() {
        for screen in [[390., 844.], [844., 390.], [1280., 720.]] {
            let center = screen.map(|x| x / 2.);
            let mut used = vec![Rect {
                x: 0.,
                y: center[1] + 24.,
                w: screen[0],
                h: center[1] - 24.,
            }];
            for _ in 0..6 {
                let icon = symbol(center, [36., 36.], screen, &used).unwrap();
                assert!(!used.iter().any(|r| icon.overlaps(*r)));
                used.push(icon);
            }
            assert!(caption(used[1], [160., 24.], screen, &used).is_none());
            assert!(caption(used[1], [160., 24.], screen, &used[..2]).is_some());
        }
    }

    #[test]
    fn refuge_clears_the_camera_controls() {
        let controls = Rect {
            x: 1004.,
            y: 72.,
            w: 260.,
            h: 40.,
        };
        let refuge = place([1027., 143.], [210., 44.], [1280., 720.], &[controls]).unwrap();
        assert!(!refuge.overlaps(controls));
    }

    #[test]
    fn lake_and_refuge() {
        for (screen, lake, hut) in [
            ([1280., 720.], [640., 360.], [725., 340.]),
            ([390., 844.], [10., 22.], [10., 22.]),
            ([390., 844.], [380., 820.], [380., 820.]),
        ] {
            let first = place(lake, [147., 44.], screen, &[]).unwrap();
            let second = place(hut, [186., 44.], screen, &[first]).unwrap();
            assert!(!first.overlaps(second));
            for r in [first, second] {
                assert!(
                    r.x >= 6.
                        && r.y >= 6.
                        && r.x + r.w <= screen[0] - 6.
                        && r.y + r.h <= screen[1] - 6.
                );
            }
        }
    }
}
