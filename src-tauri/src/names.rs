//! Copia de las tablas de nombres de los packs v2 en `app_data/names/<hash>.json`.
//!
//! Un día del historial guarda `pack.namesHash`: el SHA-256 completo (64 hex, minúsculas) de los
//! bytes de `archive/names-es.json` del pack con el que se jugó. Si el pack se actualiza, la tabla
//! nueva puede cambiar un nombre; para que los días viejos sigan mostrándose con los suyos, cada
//! tabla instalada se guarda aquí por su hash. No se borra nada: una tabla pesa decenas de KB y
//! solo se guarda una nueva cuando su contenido cambia.
//!
//! Lo que entra y lo que sale se comprueba contra el hash, así que un archivo dañado o cambiado a
//! mano nunca se sirve como si fuera la tabla de ese día.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::AppHandle;

use crate::error::{AppError, AppResult};
use crate::paths::{self, ensure_dir};

/// Tope de una tabla (las reales rondan los 100-200 KB).
pub const MAX_NAMES_BYTES: usize = 4 * 1024 * 1024;

pub fn names_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(paths::app_data_root(app)?.join("names"))
}

/// SHA-256 completo en hexadecimal minúscula.
pub fn hash_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub fn validate_hash(hash: &str) -> AppResult<()> {
    if hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        Ok(())
    } else {
        Err(AppError::msg("hash de nombres inválido (SHA-256 en hex minúscula)"))
    }
}

fn file_for(dir: &Path, hash: &str) -> AppResult<PathBuf> {
    validate_hash(hash)?;
    Ok(dir.join(format!("{hash}.json")))
}

/// ¿Es una tabla de nombres? `{ species, moves, items }` como objetos (y `fallback` opcional).
fn looks_like_names_table(text: &str) -> bool {
    let Ok(Value::Object(table)) = serde_json::from_str::<Value>(text) else {
        return false;
    };
    ["species", "moves", "items"]
        .iter()
        .all(|k| table.get(*k).is_some_and(Value::is_object))
        && table.get("fallback").map_or(true, Value::is_object)
}

/// Guarda `text` como la tabla `hash`. Devuelve `true` si escribió el archivo y `false` si ya
/// estaba. Rechaza (sin tocar el disco) un hash mal formado, un tamaño excesivo, un contenido que
/// no dé ese hash o que no sea una tabla de nombres.
pub fn save_to_dir(dir: &Path, hash: &str, text: &str) -> AppResult<bool> {
    let path = file_for(dir, hash)?;
    if text.len() > MAX_NAMES_BYTES {
        return Err(AppError::msg("tabla de nombres demasiado grande"));
    }
    if hash_hex(text.as_bytes()) != hash {
        return Err(AppError::msg("la tabla de nombres no corresponde a su hash"));
    }
    if !looks_like_names_table(text) {
        return Err(AppError::msg("la tabla de nombres no tiene species, moves e items"));
    }
    if load_from_dir(dir, hash)?.is_some() {
        return Ok(false);
    }
    ensure_dir(dir)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text)?;
    // Windows cannot rename over an existing file (a corrupt one is replaced here).
    if path.exists() {
        fs::remove_file(&path)?;
    }
    fs::rename(&tmp, &path)?;
    Ok(true)
}

/// Lee la tabla `hash`. `None` si no está o si el archivo ya no da ese hash (dañado): nunca se
/// devuelve una tabla que no sea la pedida.
pub fn load_from_dir(dir: &Path, hash: &str) -> AppResult<Option<String>> {
    let path = file_for(dir, hash)?;
    if !path.is_file() {
        return Ok(None);
    }
    let Ok(bytes) = fs::read(&path) else {
        return Ok(None);
    };
    if hash_hex(&bytes) != hash {
        return Ok(None);
    }
    Ok(String::from_utf8(bytes).ok())
}

/// Guarda la tabla de nombres que declara el pack de `pack_dir` (`archive.names` de su manifiesto).
/// Devuelve su hash si el pack es v2 y la tabla es válida; `None` si no hay nada que guardar.
/// Es de mejor esfuerzo: quien la llama ignora el error.
pub fn keep_from_pack(dir: &Path, pack_dir: &Path) -> AppResult<Option<String>> {
    let Ok(raw) = fs::read_to_string(pack_dir.join("game.manifest.json")) else {
        return Ok(None);
    };
    let Ok(manifest) = serde_json::from_str::<Value>(&raw) else {
        return Ok(None);
    };
    if manifest.get("manifestVersion").and_then(Value::as_u64).unwrap_or(1) < 2 {
        return Ok(None);
    }
    let Some(rel) = manifest.pointer("/archive/names").and_then(Value::as_str) else {
        return Ok(None);
    };
    // Solo rutas relativas dentro del pack.
    if rel.is_empty()
        || rel.starts_with('/')
        || rel.contains('\\')
        || rel.split('/').any(|p| p.is_empty() || p == "..")
    {
        return Ok(None);
    }
    let Ok(bytes) = fs::read(pack_dir.join(rel)) else {
        return Ok(None);
    };
    let Ok(text) = String::from_utf8(bytes) else {
        return Ok(None);
    };
    let hash = hash_hex(text.as_bytes());
    save_to_dir(dir, &hash, &text)?;
    Ok(Some(hash))
}

pub fn save(app: &AppHandle, hash: &str, text: &str) -> AppResult<bool> {
    save_to_dir(&names_dir(app)?, hash, text)
}

pub fn load(app: &AppHandle, hash: &str) -> AppResult<Option<String>> {
    load_from_dir(&names_dir(app)?, hash)
}

/// Guarda la tabla de nombres del pack de `pack_dir`, sin fallar nunca.
pub fn keep_from_pack_quiet(app: &AppHandle, pack_dir: &Path) {
    if let Ok(dir) = names_dir(app) {
        let _ = keep_from_pack(&dir, pack_dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    const TABLE: &str = r#"{"species":{"1":"Bulbasaur"},"moves":{"1":"Destructor"},"items":{"1":"Master Ball"}}"#;

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("hortelanos-names-{tag}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn hash_is_the_full_sha256_of_the_bytes() {
        // SHA-256("abc"), valor conocido.
        assert_eq!(
            hash_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(validate_hash(&hash_hex(b"abc")).is_ok());
        assert!(validate_hash("ABC").is_err(), "corto");
        assert!(validate_hash(&"A".repeat(64)).is_err(), "mayúsculas");
        assert!(validate_hash(&format!("../{}", "a".repeat(61))).is_err(), "ruta");
    }

    #[test]
    fn saves_by_hash_and_reads_it_back_identical() {
        let dir = temp_dir("roundtrip");
        let hash = hash_hex(TABLE.as_bytes());
        assert!(save_to_dir(&dir, &hash, TABLE).unwrap(), "primera vez escribe");
        assert!(!save_to_dir(&dir, &hash, TABLE).unwrap(), "segunda vez ya estaba");
        assert_eq!(load_from_dir(&dir, &hash).unwrap().as_deref(), Some(TABLE));
        assert!(dir.join(format!("{hash}.json")).is_file());
        assert!(!dir.join(format!("{hash}.json.tmp")).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_text_that_is_not_the_hash_or_not_a_table() {
        let dir = temp_dir("reject");
        let other = hash_hex(b"otra cosa");
        assert!(save_to_dir(&dir, &other, TABLE).is_err(), "el texto no da ese hash");
        let junk = r#"{"species":[],"moves":{},"items":{}}"#;
        assert!(save_to_dir(&dir, &hash_hex(junk.as_bytes()), junk).is_err(), "species no es objeto");
        let not_json = "no es json";
        assert!(save_to_dir(&dir, &hash_hex(not_json.as_bytes()), not_json).is_err());
        assert!(fs::read_dir(&dir).unwrap().next().is_none(), "no se escribió nada");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn never_serves_a_file_that_no_longer_matches_its_hash() {
        let dir = temp_dir("corrupt");
        let hash = hash_hex(TABLE.as_bytes());
        save_to_dir(&dir, &hash, TABLE).unwrap();
        fs::write(dir.join(format!("{hash}.json")), TABLE.replace("Destructor", "Arañazo")).unwrap();
        assert_eq!(load_from_dir(&dir, &hash).unwrap(), None);
        // Guardar de nuevo repara el archivo dañado.
        assert!(save_to_dir(&dir, &hash, TABLE).unwrap());
        assert_eq!(load_from_dir(&dir, &hash).unwrap().as_deref(), Some(TABLE));
        assert_eq!(load_from_dir(&dir, &hash_hex(b"no existe")).unwrap(), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_changed_table_keeps_the_old_one() {
        let dir = temp_dir("versions");
        let v2 = TABLE.replace("Destructor", "Arañazo");
        let (h1, h2) = (hash_hex(TABLE.as_bytes()), hash_hex(v2.as_bytes()));
        save_to_dir(&dir, &h1, TABLE).unwrap();
        save_to_dir(&dir, &h2, &v2).unwrap();
        assert_eq!(load_from_dir(&dir, &h1).unwrap().as_deref(), Some(TABLE));
        assert_eq!(load_from_dir(&dir, &h2).unwrap().as_deref(), Some(v2.as_str()));
        let _ = fs::remove_dir_all(&dir);
    }

    fn pack_with(manifest: &str, names: Option<&str>) -> PathBuf {
        let pack = temp_dir("pack");
        fs::write(pack.join("game.manifest.json"), manifest).unwrap();
        if let Some(names) = names {
            fs::create_dir_all(pack.join("archive")).unwrap();
            fs::write(pack.join("archive/names-es.json"), names).unwrap();
        }
        pack
    }

    #[test]
    fn keeps_the_names_of_a_v2_pack_but_not_of_a_v1_pack() {
        let dir = temp_dir("keep");
        let v2 = pack_with(r#"{"manifestVersion":2,"archive":{"names":"archive/names-es.json"}}"#, Some(TABLE));
        let hash = keep_from_pack(&dir, &v2).unwrap().expect("v2 guarda");
        assert_eq!(hash, hash_hex(TABLE.as_bytes()));
        assert_eq!(load_from_dir(&dir, &hash).unwrap().as_deref(), Some(TABLE));

        let v1 = pack_with(r#"{"id":"dailyred","archive":{"names":"archive/names-es.json"}}"#, Some(TABLE));
        let other = temp_dir("keep-v1");
        assert_eq!(keep_from_pack(&other, &v1).unwrap(), None, "un v1 no se guarda");
        assert!(fs::read_dir(&other).unwrap().next().is_none());

        let sin = pack_with(r#"{"manifestVersion":2}"#, None);
        assert_eq!(keep_from_pack(&other, &sin).unwrap(), None);
        let roto = pack_with(r#"{"manifestVersion":2,"archive":{"names":"archive/names-es.json"}}"#, None);
        assert_eq!(keep_from_pack(&other, &roto).unwrap(), None, "archivo que falta");
        for d in [dir, v2, v1, other, sin, roto] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn a_pack_cannot_point_outside_itself() {
        let dir = temp_dir("escape");
        let outer = temp_dir("escape-outer");
        fs::write(outer.join("names.json"), TABLE).unwrap();
        let pack = outer.join("pack");
        fs::create_dir_all(&pack).unwrap();
        for rel in ["../names.json", "/etc/passwd", "archive\\..\\x", "a//b"] {
            fs::write(
                pack.join("game.manifest.json"),
                format!(r#"{{"manifestVersion":2,"archive":{{"names":"{}"}}}}"#, rel.replace('\\', "\\\\")),
            )
            .unwrap();
            assert_eq!(keep_from_pack(&dir, &pack).unwrap(), None, "{rel}");
        }
        assert!(fs::read_dir(&dir).unwrap().next().is_none());
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&outer);
    }
}
