fn main() {
    #[cfg(target_arch = "wasm32")]
    pyren3d_viewer::start_viewer();
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = selectedPeak)]
pub fn selected_peak() -> String {
    pyren3d_viewer::selected_peak()
}
