//! Dedicated planner worker. No browser state, rendering or network access.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn estimate(job: &str) -> Option<String> {
    let request: pyren3d_terrain::discover::routes::preview::Preview =
        serde_json::from_str(job).ok()?;
    serde_json::to_string(&request.run()).ok()
}

fn main() {}
