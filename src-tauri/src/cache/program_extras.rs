//! Local copies of the on-demand program resources (bounty table, updates, policy versions and
//! custom fields), one JSON body per program and kind.

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde::de::DeserializeOwned;

use super::{CacheError, from_json, to_json};

/// Which on-demand resource a row holds; also names its `sync_state` entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ExtraKind {
    BountyTable,
    Updates,
    PolicyVersions,
    CustomFields,
}

impl ExtraKind {
    fn key(self) -> &'static str {
        match self {
            Self::BountyTable => "bounty_table",
            Self::Updates => "updates",
            Self::PolicyVersions => "policy_versions",
            Self::CustomFields => "custom_fields",
        }
    }

    pub(crate) fn resource(self, handle: &str) -> String {
        format!("program-{}:{handle}", self.key())
    }
}

pub(crate) fn store<T: Serialize>(
    conn: &Connection,
    handle: &str,
    kind: ExtraKind,
    value: &T,
) -> Result<(), CacheError> {
    conn.execute(
        "INSERT INTO program_extras (program_handle, kind, body) VALUES (?1, ?2, ?3)
         ON CONFLICT(program_handle, kind) DO UPDATE SET body = excluded.body",
        params![handle, kind.key(), to_json(value)?],
    )?;
    Ok(())
}

/// The stored value, or `None` when this resource was never fetched for the program.
pub(crate) fn read<T: DeserializeOwned>(
    conn: &Connection,
    handle: &str,
    kind: ExtraKind,
) -> Result<Option<T>, CacheError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT body FROM program_extras WHERE program_handle = ?1 AND kind = ?2",
            params![handle, kind.key()],
            |row| row.get(0),
        )
        .optional()?;
    raw.as_deref().map(from_json).transpose()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::Cache;

    #[test]
    fn stores_one_body_per_program_and_kind() {
        let cache = Cache::in_memory().unwrap();
        cache
            .with(|conn| {
                store(conn, "acme", ExtraKind::Updates, &vec!["a"])?;
                store(conn, "acme", ExtraKind::Updates, &vec!["b", "c"])?;
                store(conn, "globex", ExtraKind::Updates, &vec!["z"])?;
                assert_eq!(read::<Vec<String>>(conn, "acme", ExtraKind::Updates)?.unwrap(), ["b", "c"]);
                assert_eq!(read::<Vec<String>>(conn, "globex", ExtraKind::Updates)?.unwrap(), ["z"]);
                assert!(read::<Vec<String>>(conn, "acme", ExtraKind::BountyTable)?.is_none());
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn clearing_synced_data_drops_program_extras() {
        let cache = Cache::in_memory().unwrap();
        cache.with(|conn| store(conn, "acme", ExtraKind::PolicyVersions, &Vec::<String>::new())).unwrap();
        cache.with(crate::cache::clear_synced_data).unwrap();
        assert!(cache.with(|conn| read::<Vec<String>>(conn, "acme", ExtraKind::PolicyVersions)).unwrap().is_none());
    }
}
