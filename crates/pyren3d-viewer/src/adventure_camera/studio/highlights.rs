//! Keep one short shot per subject across this expedition. No event log,
//! player ids, wall clock or duplicated thirty-second takes.
use super::Film;
use glam::Vec3;

pub(crate) struct Cue {
    pub feet: Vec3,
    pub heading: f32,
    pub gesture: bool,
    pub partners: usize,
}

struct Clip<T> {
    kind: u8,
    score: f32,
    film: Film<T>,
}

pub(crate) struct Highlights<T> {
    clips: Vec<Clip<T>>,
    since: f64,
}

impl<T> Default for Highlights<T> {
    fn default() -> Self {
        Self {
            clips: Vec::new(),
            since: 0.,
        }
    }
}

impl<T: Clone> Highlights<T> {
    pub fn cut(&mut self) {
        self.since = 0.;
    }

    /// Called *before* recording the next walker, when all companions for
    /// the last frame have been drawn. Only score one window every 3 s.
    pub fn consider(&mut self, film: &Film<T>, flush: bool, cue: impl Fn(&T) -> Cue) {
        let Some((end, last)) = film.frames.back() else {
            return;
        };
        let Some((start, _)) = film.frames.front() else {
            return;
        };
        let from = self.since.max(*start);
        if end - from < if flush { 1. } else { 3. } {
            return;
        }
        let first = film.frames.partition_point(|(time, _)| *time < from);
        let (first_time, first_frame) = &film.frames[first];
        if end - first_time < 1. {
            return;
        }
        self.since = *end;
        let begin = cue(first_frame);
        let finish = cue(last);
        let mut partners = 0;
        let mut action = 0.;
        let mut turn = 0_f32;
        let mut previous = *first_time;
        for (t, frame) in film.frames.range(first..) {
            let item = cue(frame);
            partners = partners.max(item.partners);
            if item.gesture {
                action += (t - previous) as f32;
            }
            previous = *t;
            let delta = (item.heading - begin.heading + 180.).rem_euclid(360.) - 180.;
            turn = turn.max(delta.abs());
        }
        let delta = finish.feet - begin.feet;
        let movement = delta.length() + turn / 24.;
        // Each window competes in only one category, so clips never overlap.
        let (kind, score) = if action > 0. {
            (0, action + partners as f32)
        } else if partners > 0 {
            (1, partners as f32 * 12. + movement)
        } else if delta.y.abs() >= 0.65 {
            (2, delta.y.abs())
        } else {
            (3, movement)
        };
        if let Some(i) = self.clips.iter().position(|c| c.kind == kind) {
            if score < self.clips[i].score {
                return;
            }
            self.clips.remove(i);
        }
        self.clips.push(Clip {
            kind,
            score,
            film: Film {
                frames: film.frames.range(first..).cloned().collect(),
                ..Film::default()
            },
        });
    }

    pub fn duration(&self) -> f32 {
        self.clips.iter().map(|c| c.film.duration()).sum()
    }

    pub fn len(&self) -> usize {
        self.clips.len()
    }

    pub fn shot(&self, mut time: f32) -> Option<(&Film<T>, f32, usize)> {
        // A slider endpoint rounded to f32 must still select the last
        // sampled pose after subtracting previous cuts.
        if time >= self.duration() {
            let film = &self.clips.last()?.film;
            return Some((film, film.duration(), self.len() - 1));
        }
        for (i, c) in self.clips.iter().enumerate() {
            if time < c.film.duration() || i + 1 == self.len() {
                return Some((&c.film, time.clamp(0., c.film.duration()), i));
            }
            time -= c.film.duration();
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_edit_survives_the_rolling_film_and_seeks_across_cuts() {
        let mut reel = Highlights::default();
        let mut film = Film::default();
        let cue = |i: &i32| Cue {
            feet: Vec3::new(
                *i as f32 / 10.,
                if (60..90).contains(i) {
                    *i as f32 / 10.
                } else {
                    0.
                },
                0.,
            ),
            heading: if i % 2 == 0 { 359. } else { 1. },
            gesture: *i < 25,
            partners: usize::from((30..60).contains(i)),
        };
        for i in 0..800 {
            film.record(0.1, Vec3::ZERO, || i);
            reel.consider(&film, false, cue);
        }
        assert_eq!(reel.len(), 4);
        assert!(reel.duration() <= 12.5);
        assert_eq!(*reel.shot(0.).unwrap().0.at(0.).unwrap(), 0);
        let (clip, t, index) = reel.shot(reel.duration()).unwrap();
        assert_eq!(index, 3);
        assert_eq!(t, clip.duration());
        assert!(*clip.at(t).unwrap() > 730);
        reel.cut();
        film = Film::default();
        for i in 0..20 {
            film.record(0.1, Vec3::ZERO, || i);
        }
        reel.consider(&film, true, cue);
        assert_eq!(reel.len(), 4);
        assert_eq!(reel.shot(3.2).unwrap().2, 1);
    }
}
