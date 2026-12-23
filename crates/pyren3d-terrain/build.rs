mod voies;

fn main() {
    println!("cargo:rerun-if-changed=voies.v1.json");
    println!("cargo:rerun-if-changed=voies.ids.txt");
    println!("cargo:rerun-if-changed=voies.rs");
    let source = voies::compile(include_str!("voies.v1.json"), include_str!("voies.ids.txt"))
        .unwrap_or_else(|error| panic!("voies.v1.json: {error}"));
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    std::fs::write(out.join("voies.rs"), source).unwrap();
}
