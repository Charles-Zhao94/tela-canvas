fn main() {
    let mut build = cc::Build::new();
    build.file("src/glue.c");
    if build.get_compiler().is_like_msvc() {
        build.flag("/std:c11").flag("/utf-8");
    } else {
        build.flag("-std=c11");
        println!("cargo:rustc-link-lib=dl");
    }
    build.compile("tela_glue");
    println!("cargo:rerun-if-changed=src/glue.c");
}
