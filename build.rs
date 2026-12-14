fn main() {
    // Si la carpeta del frontend existe, copia automáticamente el shim antes de compilar
    let shim_src = std::path::Path::new("frontend-shim/tauri-api-shim.js");
    let target_dir = std::path::Path::new("../../src/renderer");
    if target_dir.exists() && shim_src.exists() {
        let _ = std::fs::copy(shim_src, target_dir.join("tauri-api-shim.js"));
    }
    tauri_build::build();
}
