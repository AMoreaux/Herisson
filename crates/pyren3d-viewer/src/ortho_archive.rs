//! Byte ranges of unmodified WMTS JPEGs in immutable, west-to-east rows.
//! The index and the viewer ship together so old clients keep their own URLs.

use pyren3d_terrain::{FetchHealth, WmtsKey};
use serde::Deserialize;

const CDN: &str = "https://d32bwtbv445ml9.cloudfront.net/public";

pub fn mirrored_zoom(key: WmtsKey) -> bool {
    (13..=18).contains(&key.z)
}

/// An outage of the WMTS-only overview must not suspend the hosted imagery.
#[derive(Default)]
pub struct PhotoHealth {
    overview: FetchHealth,
    photos: FetchHealth,
}

impl PhotoHealth {
    pub fn can_fetch(&self, key: WmtsKey, now_ms: f64) -> bool {
        let health = if mirrored_zoom(key) {
            &self.photos
        } else {
            &self.overview
        };
        health.can_fetch(key, now_ms)
    }

    pub fn for_key(&mut self, key: WmtsKey) -> &mut FetchHealth {
        if mirrored_zoom(key) {
            &mut self.photos
        } else {
            &mut self.overview
        }
    }

    pub fn paused(&self, now_ms: f64) -> bool {
        self.photos.paused(now_ms) || self.overview.paused(now_ms)
    }

    pub fn failed(&self) -> usize {
        self.photos.failed() + self.overview.failed()
    }

    pub fn given_up(&self) -> usize {
        self.photos.given_up() + self.overview.given_up()
    }
}

#[derive(Default, Deserialize)]
pub struct Archive(Vec<Row>);

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
pub enum Source {
    #[serde(rename = "es")]
    Pnoa,
    #[serde(rename = "fr")]
    French,
}

#[derive(Deserialize)]
struct Row {
    source: Source,
    z: u8,
    row: u32,
    col: u32,
    sha256: String,
    sizes: Vec<u32>,
}

pub struct Photo {
    pub url: String,
    pub start: u32,
    pub size: u32,
}

impl Photo {
    pub fn range(&self) -> String {
        format!("bytes={}-{}", self.start, self.start + self.size - 1)
    }
}

pub enum Entry {
    Photo(Photo),
    /// A confirmed "No data found" response from IGN France.
    NoPhoto,
    /// Another area or a satellite overview. Use the original service.
    Outside,
}

impl Archive {
    pub fn lookup(&self, source: Source, key: WmtsKey) -> Entry {
        let Ok(i) = self
            .0
            .binary_search_by_key(&(source, key.z, key.row), |r| (r.source, r.z, r.row))
        else {
            return Entry::Outside;
        };
        self.0[i].lookup(key.col)
    }
}

impl Row {
    fn lookup(&self, col: u32) -> Entry {
        let Some(i) = col.checked_sub(self.col) else {
            return Entry::Outside;
        };
        let i = i as usize;
        let Some(&size) = self.sizes.get(i) else {
            return Entry::Outside;
        };
        if size == 0 && self.source == Source::French {
            return Entry::NoPhoto;
        }
        let start = self.sizes[..i].iter().map(|&s| u64::from(s)).sum::<u64>();
        if size == 0
            || start + u64::from(size) > u64::from(u32::MAX)
            || self.sha256.len() != 64
            || !self.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Entry::Outside;
        }
        let country = match self.source {
            Source::Pnoa => "es",
            Source::French => "fr",
        };
        Entry::Photo(Photo {
            url: format!(
                "{CDN}/{}/assets/ortho/{country}/{}/{}.bin",
                self.sha256, self.z, self.row
            ),
            start: start as u32,
            size,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_overviews_do_not_suspend_the_mirror() {
        let mut health = PhotoHealth::default();
        for col in 2050..2058 {
            let key = WmtsKey::new(12, col, 1510);
            health.for_key(key).record_failure(key, 1.);
        }
        assert!(health.paused(2.));
        assert_eq!(health.failed(), 8);
        assert_eq!(health.given_up(), 0);
        assert!(!health.can_fetch(WmtsKey::new(12, 2058, 1510), 2.));
        assert!(health.can_fetch(WmtsKey::new(18, 131550, 96690), 2.));
    }

    #[test]
    fn ranges_are_inclusive_and_skip_no_data() {
        let row = Row {
            source: Source::French,
            z: 16,
            row: 24160,
            col: 32863,
            sha256: "b".repeat(64),
            sizes: vec![5012, 0, 2374],
        };
        let Entry::Photo(first) = row.lookup(32863) else {
            panic!("missing first image")
        };
        assert_eq!(first.range(), "bytes=0-5011");
        assert!(matches!(row.lookup(32864), Entry::NoPhoto));
        let Entry::Photo(last) = row.lookup(32865) else {
            panic!("missing last image")
        };
        assert_eq!(last.range(), "bytes=5012-7385");
        assert_eq!(
            last.url,
            format!("{CDN}/{}/assets/ortho/fr/16/24160.bin", row.sha256)
        );
        assert!(matches!(row.lookup(32862), Entry::Outside));
        assert!(matches!(row.lookup(32866), Entry::Outside));
    }

    #[test]
    fn archive_rows_are_ordered_complete_and_addressable() {
        let archive: Archive =
            serde_json::from_slice(&std::fs::read("assets/ortho-index.json").unwrap()).unwrap();
        let mut previous = None;
        for row in &archive.0 {
            let key = (row.source, row.z, row.row);
            assert!(previous.is_none_or(|p| p < key));
            previous = Some(key);
            assert!(!row.sizes.is_empty());
            if row.source == Source::Pnoa {
                assert!(!row.sizes.contains(&0));
            }
            if row.sizes.iter().all(|&s| s == 0) {
                assert!(row.sha256.is_empty());
            } else {
                assert_eq!(row.sha256.len(), 64);
                assert!(row.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            }
            assert!(row.sizes.iter().map(|&s| u64::from(s)).sum::<u64>() < u64::from(u32::MAX));
        }
        for source in [Source::Pnoa, Source::French] {
            for z in 13..=18 {
                let mut rows = archive.0.iter().filter(|r| r.source == source && r.z == z);
                let first = rows.next().unwrap();
                for (offset, row) in rows.enumerate() {
                    assert_eq!(row.row, first.row + 1 + offset as u32);
                    assert_eq!(row.col, first.col);
                    assert_eq!(row.sizes.len(), first.sizes.len());
                }
            }
            assert!(matches!(
                archive.lookup(source, WmtsKey::new(12, 2056, 1510)),
                Entry::Outside
            ));
        }
        let Entry::Photo(aneto) = archive.lookup(Source::Pnoa, WmtsKey::new(18, 131550, 96690))
        else {
            panic!("missing Aneto")
        };
        assert!(aneto.url.ends_with("/assets/ortho/es/18/96690.bin"));
        assert!(matches!(
            archive.lookup(Source::French, WmtsKey::new(18, 131550, 96690)),
            Entry::Outside
        ));
        assert!(matches!(
            archive.lookup(Source::French, WmtsKey::new(16, 32883, 24154)),
            Entry::Photo(_)
        ));
    }
}
