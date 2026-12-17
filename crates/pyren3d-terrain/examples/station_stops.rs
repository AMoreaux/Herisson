//! Predict only the dwell time, given the moving clock on arrival.
use pyren3d_terrain::physio::pacing::stop_seconds;

fn main() {
    let rows: Vec<(f64, f64, f64, f64, bool)> = serde_json::from_reader(std::io::stdin()).unwrap();
    let predictions: Vec<_> = rows
        .into_iter()
        .map(|(distance, covered, moving, leg, major)| {
            stop_seconds(distance, covered, moving, leg, major, 0.)
        })
        .collect();
    println!("{}", serde_json::json!(predictions));
}
