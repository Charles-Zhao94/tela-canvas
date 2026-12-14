fn main() {
    cc::Build::new()
        .file("src/glue.c")
        .flag("-std=c11")
        .compile("tela_glue");
    println!("cargo:rerun-if-changed=src/glue.c");
    println!("cargo:rustc-link-lib=dl");
}
