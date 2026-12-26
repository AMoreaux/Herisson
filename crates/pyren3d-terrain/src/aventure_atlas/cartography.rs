//! Map knowledge is independent of stamps, paid objectives and travelled cells.
use super::*;

pub const SHEET_RADIUS: f64 = 3000.;

pub enum Viewpoint {
    Summit,
    Forest,
    Ridge,
    Open,
}

impl Viewpoint {
    pub fn at(
        p: Point,
        summit: bool,
        forest: bool,
        height: &impl Fn(Point) -> Option<f64>,
    ) -> Self {
        if summit {
            return Self::Summit;
        }
        if forest {
            return Self::Forest;
        }
        // Check four axes independently of heading. A single steep hillside
        // or a missing flank must not count as a ridge.
        if let Some(z) = height(p) {
            let d = 50. * std::f64::consts::FRAC_1_SQRT_2;
            for [dx, dy] in [[50., 0.], [0., 50.], [d, d], [d, -d]] {
                let flank = |sign: f64| height([p[0] + sign * dx, p[1] + sign * dy]);
                if let (Some(a), Some(b)) = (flank(-1.), flank(1.)) {
                    if z - a.max(b) >= 15. {
                        return Self::Ridge;
                    }
                }
            }
        }
        Self::Open
    }

    pub fn survey_radius(self, night: bool, lamp: bool, visibility: f64) -> f64 {
        let radius: f64 = match self {
            _ if night && lamp => 80.,
            _ if night => 15.,
            Self::Forest => 100.,
            Self::Open => 300.,
            Self::Ridge => 500.,
            Self::Summit => 2000.,
        };
        radius.min(visibility.max(0.))
    }
}

pub fn visible(from: Point, to: Point, height: &impl Fn(Point) -> Option<f64>) -> bool {
    let (Some(a), Some(b)) = (height(from), height(to)) else {
        return false;
    };
    let steps = (distance(from, to) / 15.).ceil() as usize;
    (1..steps).all(|i| {
        let t = i as f64 / steps as f64;
        let p = [
            from[0] + t * (to[0] - from[0]),
            from[1] + t * (to[1] - from[1]),
        ];
        height(p).is_some_and(|h| h < a + 1.65 + t * (b - a - 0.65))
    })
}

impl Atlas {
    /// Test each crossed cell, including narrow corners between GPS vertices.
    pub fn known_line(&self, cells: &BTreeSet<u32>, line: &[Point]) -> bool {
        let known = |p| cells.contains(&self.cell(p));
        line.iter().copied().all(known)
            && line.windows(2).all(|pair| {
                let [a, b] = [pair[0], pair[1]];
                if self.cell(a) == self.cell(b) {
                    return true;
                }
                let delta = [b[0] - a[0], b[1] - a[1]];
                let mut next = [f64::INFINITY; 2];
                for i in 0..2 {
                    let x = (a[i] - self.origin[i]) / CELL_M;
                    if delta[i] != 0. {
                        let boundary = if delta[i] > 0. {
                            x.floor() + 1.
                        } else {
                            x.ceil() - 1.
                        };
                        next[i] = (boundary - x) * CELL_M / delta[i];
                    }
                }
                let mut t = 0.;
                while t < 1. {
                    let end = next[0].min(next[1]).min(1.);
                    let mid = (t + end) / 2.;
                    if !known([a[0] + mid * delta[0], a[1] + mid * delta[1]]) {
                        return false;
                    }
                    for i in 0..2 {
                        if next[i] <= end {
                            next[i] += CELL_M / delta[i].abs();
                        }
                    }
                    t = end;
                }
                true
            })
    }

    pub fn center(&self, cell: u32) -> Point {
        let w = self.cells_wide.max(1);
        [
            self.origin[0] + (f64::from(cell % w) + 0.5) * CELL_M,
            self.origin[1] + (f64::from(cell / w) + 0.5) * CELL_M,
        ]
    }

    fn around(&self, p: Point, radius: f64, mut visit: impl FnMut(u32, Point)) {
        if self.cells_wide == 0 || self.cells_high == 0 {
            return;
        }
        let lo = self.cell(p.map(|x| x - radius));
        let hi = self.cell(p.map(|x| x + radius));
        let w = self.cells_wide;
        for y in lo / w..=hi / w {
            for x in lo % w..=hi % w {
                let id = y * w + x;
                let xy = self.center(id);
                if distance(xy, p) <= radius {
                    visit(id, xy);
                }
            }
        }
    }
}

impl Book {
    /// Walkable map targets, including the live position between samples.
    /// A distant observation alone must never authorize a map click.
    pub fn explored_cells(&self, atlas: &Atlas, position: Point) -> impl Iterator<Item = u32> + '_ {
        std::iter::once(atlas.cell(position)).chain(
            std::iter::once(&self.current)
                .chain(&self.history)
                .flat_map(|t| t.cells.iter().copied()),
        )
    }

    pub fn survey(
        &mut self,
        atlas: &Atlas,
        p: Point,
        radius: f64,
        height: impl Fn(Point) -> Option<f64>,
    ) -> usize {
        let before = self.known.len();
        atlas.around(p, radius, |id, xy| {
            if !self.charted.contains(&id) && visible(p, xy, &height) {
                self.charted.insert(id);
            }
        });
        for site in &atlas.sites {
            if site.near(p) <= radius
                && !self.known.contains(&site.id)
                && visible(p, site.target(p), &height)
            {
                self.known.insert(site.id.clone());
            }
        }
        self.known.len() - before
    }

    pub fn learn_sheet(&mut self, atlas: &Atlas, center: Point) {
        self.known.extend(
            atlas
                .sites
                .iter()
                .filter(|s| s.near(center) <= SHEET_RADIUS)
                .map(|s| s.id.clone()),
        );
    }

    pub fn map_cells(&self, atlas: &Atlas, sheets: &[Point]) -> BTreeSet<u32> {
        let mut cells = self.charted.clone();
        for t in self.history.iter().chain([&self.current]) {
            cells.extend(&t.cells);
        }
        for &p in sheets {
            atlas.around(p, SHEET_RADIUS, |id, _| {
                cells.insert(id);
            });
        }
        cells
    }
}

impl Track {
    /// Follow the recorded geometry from the nearest end. Never calculate
    /// a connector across the massif or bridge a rescue gap.
    pub fn follow(&self, from: Point) -> Option<Vec<Point>> {
        let mut line: Vec<Point> = self
            .points
            .iter()
            .map(|q| [q[0] as f64 / 10., q[1] as f64 / 10.])
            .collect();
        if line.len() < 2 {
            return None;
        }
        if distance(from, *line.last()?) < distance(from, line[0]) {
            line.reverse();
        }
        if distance(from, line[0]) > 35. {
            return None;
        }
        line[0] = from;
        Some(line)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paraglider_splits_gps_without_forgetting_the_walk() {
        let mut book = Book::default();
        let uphill = vec![[0, 0, 0], [1000, 0, 60]];
        book.current.points = uphill.clone();
        book.resume_after_flight();
        let mut book: Book = serde_json::from_str(&serde_json::to_string(&book).unwrap()).unwrap();
        assert_eq!(book.current.before_flights, [uphill]);
        assert!(book.current.follow([100., 0.]).is_none());
        book.current.points = vec![[5000, 0, 61], [5100, 0, 68]];
        assert_eq!(
            book.current.follow([510., 0.]).unwrap(),
            [[510., 0.], [500., 0.]]
        );
        book.resume_after_flight();
        book.close(false, 70, None, 110., 20.);
        assert_eq!(book.history[0].before_flights.len(), 2);
    }

    #[test]
    fn known_route_checks_the_interior_and_short_corner_crossings() {
        let atlas = Atlas {
            cells_wide: 3,
            cells_high: 3,
            ..Default::default()
        };
        let known = BTreeSet::from([0, 2, 4]);
        assert!(!atlas.known_line(&known, &[[1., 1.], [201., 1.]]));
        assert!(!atlas.known_line(&known, &[[50., 50.], [150., 150.01]]));
        assert!(atlas.known_line(&known, &[[150., 150.], [50., 50.]]));
        assert!(!atlas.known_line(&known, &[[200., 20.], [80., 20.]]));
        assert!(atlas.known_line(&known, &[[50., 50.], [60., 80.]]));
    }

    #[test]
    fn ridge_hides_cells_but_a_sheet_does_not_count_as_walking() {
        let atlas = Atlas {
            cells_wide: 40,
            cells_high: 1,
            ..Default::default()
        };
        let mut book = Book::default();
        let p = [50., 50.];
        book.survey(&atlas, p, 2000., |[x, _]| {
            Some(if (190.0..210.).contains(&x) { 200. } else { 0. })
        });
        assert!(book.charted.contains(&1));
        assert!(!book.charted.contains(&3));
        assert!(book.map_cells(&atlas, &[p]).contains(&3));
        assert!(!book.map_cells(&atlas, &[p]).contains(&31));
        assert!(book.current.cells.is_empty() && book.current.arrivals.is_empty());
        book.survey(&atlas, p, 2000., |_| Some(0.));
        assert!(book.charted.contains(&20));
        assert!(!book.charted.contains(&21));
        let old: Book = serde_json::from_str(r#"{"history":[{"cells":[32]}]}"#).unwrap();
        assert_eq!(
            old.explored_cells(&atlas, p).collect::<Vec<_>>(),
            vec![0, 32]
        );
        book.current.cells.insert(12);
        assert_eq!(
            book.explored_cells(&atlas, p).collect::<Vec<_>>(),
            vec![0, 12]
        );
        assert_eq!(old.map_cells(&atlas, &[]), BTreeSet::from([32]));
    }
    #[test]
    fn fog_and_darkness_limit_the_panorama() {
        assert_eq!(Viewpoint::Summit.survey_radius(false, false, 50.), 50.);
        assert_eq!(Viewpoint::Summit.survey_radius(true, false, 8000.), 15.);
        assert_eq!(Viewpoint::Forest.survey_radius(true, true, 8000.), 80.);
        assert_eq!(Viewpoint::Ridge.survey_radius(true, true, 45.), 45.);
    }

    #[test]
    fn only_a_two_sided_drop_extends_the_open_view() {
        let range = |height: fn(Point) -> Option<f64>, summit, forest| {
            Viewpoint::at([0., 0.], summit, forest, &height).survey_radius(false, false, 8000.)
        };
        let ridge = |[x, _]: Point| Some(2000. - x.abs() * 0.3);
        assert_eq!(range(ridge, false, false), 500.);
        assert_eq!(range(ridge, false, true), 100.);
        assert_eq!(range(ridge, true, false), 2000.);
        assert_eq!(
            range(|[x, y]| Some(2000. - (x + y).abs() * 0.25), false, false),
            500.
        );
        assert_eq!(range(|[x, _]| Some(2000. - x), false, false), 300.);
        assert_eq!(
            range(|[x, _]| (x >= 0.).then_some(2000. - x), false, false),
            300.
        );
    }
    #[test]
    fn watch_only_follows_existing_points_from_either_end() {
        let track = Track {
            points: vec![[0, 0, 0], [500, 0, 10], [1000, 0, 20]],
            ..Default::default()
        };
        assert_eq!(
            track.follow([101., 0.]).unwrap(),
            vec![[101., 0.], [50., 0.], [0., 0.]]
        );
        assert_eq!(track.follow([0., 0.]).unwrap()[2], [100., 0.]);
        assert!(track.follow([50., 0.]).is_none());
    }
}
