fn main() {
    #[cfg(target_arch = "wasm32")]
    pyren3d_viewer::start_athlete();
}
