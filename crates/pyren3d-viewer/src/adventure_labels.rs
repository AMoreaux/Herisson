//! Place measured map buttons in CSS pixels, preserving their geographic anchors.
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

pub(crate) fn place(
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

#[cfg(test)]
mod tests {
    use super::*;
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
