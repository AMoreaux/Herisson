//! Private, disposable acceleration of the authoritative decision journal.
//! Named MessagePack preserves floating point bits and optional incident fields.
//! A compressed opaque string survives the Node and Postgres JSON round trips.
use super::{Request, RouteProfile, Runner};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use serde_json::{json, Value};
use std::io::{Read, Write};

// Independent of the simulation version. Bump when changing the saved state.
// A too-large point is omitted, never truncated in place of a faithful replay.
const VERSION: u32 = 2;
const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_ENCODED: usize = 1024 * 1024;

impl Runner {
    pub(super) fn can_continue(&self, req: &Request) -> bool {
        self.entry == req.entry
            && self.run.clock_s <= req.elapsed
            && req.commands.starts_with(&self.commands)
            && req
                .commands
                .get(self.commands.len())
                .is_none_or(|d| d.at >= self.run.clock_s)
    }

    pub(super) fn checkpoint(&self) -> Option<Value> {
        let bytes = rmp_serde::to_vec_named(&(VERSION, self)).ok()?;
        if bytes.len() > MAX_BYTES {
            return None;
        }
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(&bytes).ok()?;
        let data = STANDARD.encode(encoder.finish().ok()?);
        if data.len() > MAX_ENCODED {
            return None;
        }
        Some(json!({
            "version": VERSION,
            "at": self.run.clock_s,
            "revision": self.commands.len(),
            "data": data,
        }))
    }

    pub(super) fn restore(route: &RouteProfile, req: &Request) -> Option<Self> {
        let saved = req.checkpoint.as_ref()?;
        let data = saved.get("data")?.as_str()?;
        if saved["version"] != VERSION || data.len() > MAX_ENCODED {
            return None;
        }
        let compressed = STANDARD.decode(data).ok()?;
        let mut bytes = Vec::new();
        ZlibDecoder::new(compressed.as_slice())
            .take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        if bytes.len() > MAX_BYTES {
            return None;
        }
        let (version, mut runner): (u32, Self) = rmp_serde::from_slice(&bytes).ok()?;
        if version != VERSION
            || saved["at"] != runner.run.clock_s
            || saved["revision"] != runner.commands.len()
            || !runner.can_continue(req)
        {
            return None;
        }
        // The server validated the terrain and catalogue against the race pin.
        // Never duplicate the metre profile or the weather series in storage.
        runner.run.route = Some(route.clone());
        runner.run.setup = runner.entry.setup();
        runner.run.rt.legacy_legs = !runner.entry.leg_recovery;
        runner.run.rt.legacy_arms = !runner.entry.arm_recovery;
        runner.run.rt.legacy_poles = !runner.entry.uphill_poles;
        runner.run.rt.legacy_support = true;
        if !runner.entry.drift_recovery {
            runner.run.rt.drift_rest = pyren3d_terrain::physio::model::DriftRest::Legacy;
        }
        Some(runner)
    }
}

// Both 15 s series have long, almost constant stretches. Store differences
// before compression. Subtract the float *bits* to avoid arithmetic drift.
pub(super) mod distances {
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(values: &[u32], serializer: S) -> Result<S::Ok, S::Error> {
        let mut last = 0;
        serializer.collect_seq(values.iter().map(|&m| {
            let delta = m.wrapping_sub(last);
            last = m;
            delta
        }))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u32>, D::Error> {
        let mut values = Vec::<u32>::deserialize(d)?;
        let mut m = 0u32;
        for delta in &mut values {
            m = m.wrapping_add(*delta);
            *delta = m;
        }
        Ok(values)
    }
}

pub(super) mod measurements {
    use super::super::Reading;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(rows: &[Reading], serializer: S) -> Result<S::Ok, S::Error> {
        let mut last = [0; 5];
        serializer.collect_seq(rows.iter().map(|(values, curves, endurance)| {
            let bits = values.map(f64::to_bits);
            let delta: [u64; 5] = std::array::from_fn(|i| bits[i].wrapping_sub(last[i]));
            last = bits;
            (delta, curves, endurance)
        }))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<Reading>, D::Error> {
        type Delta = ([u64; 5], [u8; 9], [u8; 3]);
        let mut last = [0u64; 5];
        let rows = Vec::<Delta>::deserialize(d)?;
        Ok(rows
            .into_iter()
            .map(|(delta, curves, endurance)| {
                last = std::array::from_fn(|i| last[i].wrapping_add(delta[i]));
                (last.map(f64::from_bits), curves, endurance)
            })
            .collect())
    }
}

#[test]
fn twelve_hours_of_regular_samples_round_trip_without_storing_repeated_absolute_values() {
    use super::{test_request, test_route};
    let route = test_route();
    let req = test_request("long", 43200);
    let mut runner = Runner::new(&route, req.entry.clone());
    runner.run.clock_s = req.elapsed;
    for n in 1..=2880 {
        runner.trace.push(n * 18);
        let metres = f64::from(n * 18);
        let cells = [
            metres + 1.,
            f64::from(15 * n),
            3000. - f64::from(n),
            128.,
            0.713,
        ];
        runner.measurements.push((cells, [65; 9], [42; 3]));
    }
    let point = runner.checkpoint().unwrap();
    let size = point["data"].as_str().unwrap().len();
    let req = Request {
        checkpoint: Some(point),
        ..req
    };
    let restored = Runner::restore(&route, &req).unwrap();
    assert_eq!(restored.trace, runner.trace);
    assert_eq!(restored.measurements, runner.measurements);
    assert!(size < 16000, "regular series used {size} bytes");
}
