use rusqlite::{Connection, OptionalExtension, params};

use super::{CacheError, from_json, to_json};
use crate::api::me::Profile;

pub(crate) fn store(conn: &Connection, profile: Option<&Profile>) -> Result<(), CacheError> {
    conn.execute(
        "INSERT INTO profile (id, body) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET body = excluded.body",
        params![to_json(&profile)?],
    )?;
    Ok(())
}

pub(crate) fn read(conn: &Connection) -> Result<Option<Profile>, CacheError> {
    let body: Option<String> =
        conn.query_row("SELECT body FROM profile WHERE id = 1", [], |row| row.get(0)).optional()?;
    Ok(body.as_deref().map(from_json::<Option<Profile>>).transpose()?.flatten())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::{Cache, clear_synced_data};

    #[test]
    fn stores_replaces_and_clears_the_profile() {
        let cache = Cache::in_memory().unwrap();
        assert_eq!(cache.with(|conn| read(conn)).unwrap(), None);
        let profile = Profile { username: Some("researcher".into()), signal: Some(6.5), ..Profile::default() };
        cache.with(|conn| store(conn, Some(&profile))).unwrap();
        assert_eq!(cache.with(|conn| read(conn)).unwrap(), Some(profile));
        cache.with(|conn| store(conn, None)).unwrap();
        assert_eq!(cache.with(|conn| read(conn)).unwrap(), None);
        cache.with(|conn| store(conn, Some(&Profile::default()))).unwrap();
        cache.with(clear_synced_data).unwrap();
        assert_eq!(cache.with(|conn| read(conn)).unwrap(), None);
    }
}
