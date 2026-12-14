// Ajustes persistentes en JSON (reemplaza electron-store).
// Guarda en %APPDATA%/SwiftTube/settings.json.

use serde_json::{Map, Value};
use std::path::PathBuf;
use std::sync::Mutex;

pub struct Settings {
    inner: Mutex<Map<String, Value>>,
}

fn file_path() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("SwiftTube").join("settings.json")
}

impl Settings {
    pub fn load() -> Self {
        let map = std::fs::read_to_string(file_path())
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        Settings {
            inner: Mutex::new(map),
        }
    }

    pub fn get_all(&self) -> Value {
        Value::Object(self.inner.lock().unwrap().clone())
    }

    pub fn get(&self, key: &str) -> Value {
        self.inner
            .lock()
            .unwrap()
            .get(key)
            .cloned()
            .unwrap_or(Value::Null)
    }

    pub fn set(&self, key: &str, val: Value) {
        {
            let mut m = self.inner.lock().unwrap();
            m.insert(key.to_string(), val);
        }
        self.save();
    }

    /// Fusiona un objeto completo de ajustes (como hace tu cfg.set("settings", obj)).
    #[allow(dead_code)]
    pub fn set_object(&self, obj: Map<String, Value>) {
        {
            let mut m = self.inner.lock().unwrap();
            for (k, v) in obj {
                m.insert(k, v);
            }
        }
        self.save();
    }

    fn save(&self) {
        let path = file_path();
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(s) = serde_json::to_string_pretty(&*self.inner.lock().unwrap()) {
            let _ = std::fs::write(path, s);
        }
    }
}
