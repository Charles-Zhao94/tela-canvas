mod http;
mod scan;
mod sidecar;
mod store;

use sidecar::Sidecar;
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;

pub struct App {
    pub store: Mutex<store::Store>,
    pub sidecar: Sidecar,
    pub events: Mutex<Vec<serde_json::Value>>,
    pub listeners: Mutex<Vec<std::sync::mpsc::Sender<serde_json::Value>>>,
}

fn main() {
    let port = std::env::var("TELA_PORT").ok().and_then(|value| value.parse().ok()).unwrap_or(7416u16);
    let data = std::env::var("TELA_DATA").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("data"));
    let web = std::env::var("TELA_WEB").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("apps/web/dist"));
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
    let store = store::Store::load(data, &home);
    let models = if store.scan.selected_root.is_empty() { None } else { Some(store.scan.selected_root.clone()) };
    let sidecar = match Sidecar::spawn(sidecar::sidecar_path(), models.as_deref()) {
        Ok(sidecar) => sidecar,
        Err(error) => {
            eprintln!("tela-gateway: {error}");
            std::process::exit(1);
        }
    };
    eprintln!("tela-gateway: sidecar engine={} ({})", sidecar.engine, sidecar.detail);
    let app = Arc::new(App {
        store: Mutex::new(store),
        sidecar,
        events: Mutex::new(Vec::new()),
        listeners: Mutex::new(Vec::new()),
    });
    let listener = TcpListener::bind(("127.0.0.1", port)).unwrap_or_else(|error| {
        eprintln!("tela-gateway: 无法监听 127.0.0.1:{port}: {error}");
        std::process::exit(1);
    });
    eprintln!("tela-gateway http://127.0.0.1:{port}");
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        let app = app.clone();
        let web = web.clone();
        thread::spawn(move || http::handle(stream, app, &web));
    }
}
