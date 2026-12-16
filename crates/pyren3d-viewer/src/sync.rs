//! Moves tracks between the browser (IndexedDB) and the account
//! (Supabase) (US-13).
//!
//! - **Pull** after sign-in, on reload, on « Réessayer » and when the
//!   browser comes back `online`: the user's rows become `Synced` records in
//!   IndexedDB, so another computer's data appears. A record present on both
//!   sides keeps the copy with the larger `updated_at` (last write wins); a
//!   synced record that is gone from the server leaves the browser; every
//!   `pending_sync` and `sync_error` record is uploaded again. The decisions
//!   come from `pyren3d_terrain::plan_pull` (pure, unit-tested with a fake
//!   server); this module only carries them out.
//! - **Sign-out**: the synced copies are removed from IndexedDB, the rest
//!   stays as `Local`.
//!

use std::cell::{Cell, RefCell};

use pyren3d_terrain::{
    plan_pull, plan_sign_out, plan_upload, AuthFailure, LocalEntry, RemoteEntry, StoredTrack,
    SyncStatus, SyncStep,
};

use crate::account;
use crate::store::{self, SupabaseTrackStore, TrackStore};
use crate::tracks::{toast_error, toast_ok};

/// A change to a track record, for the page.
#[derive(Clone, Debug)]
pub enum TrackEvent {
    /// Add the record, or replace the one with this id.
    Upsert(StoredTrack),
    /// New status. `snapshot_ms`: the change concerns the version of the
    /// record last edited at that time, and is ignored when the page has
    /// edited it since. `server_ms`: the server's `updated_at` to adopt.
    Status {
        id: String,
        sync: SyncStatus,
        snapshot_ms: Option<f64>,
        server_ms: Option<f64>,
    },
    Remove(String),
}

thread_local! {
    static TRACK_EVENTS: RefCell<Vec<TrackEvent>> = const { RefCell::new(Vec::new()) };
}

pub fn emit_track(event: TrackEvent) {
    TRACK_EVENTS.with(|queue| queue.borrow_mut().push(event));
    account::mark_dirty();
}

pub fn take_track_events() -> Vec<TrackEvent> {
    TRACK_EVENTS.with(|queue| std::mem::take(&mut *queue.borrow_mut()))
}

// ---------------------------------------------------------------------------
// Push

/// Sends one track, then records the outcome in the browser copy.
pub async fn push_track(snapshot: StoredTrack) {
    let result = SupabaseTrackStore.push(&snapshot).await;
    finish_track(&snapshot, result).await;
}

async fn finish_track(snapshot: &StoredTrack, result: Result<f64, AuthFailure>) {
    report(&result);
    let Some(local) = store::local() else {
        return;
    };
    let Ok(Some(mut record)) = local.get(&snapshot.id).await else {
        return;
    };
    // Edited again while this upload ran: that edit has its own upload.
    if (record.updated_at_ms - snapshot.updated_at_ms).abs() > 0.5 {
        return;
    }
    let ok = result.is_ok();
    record.sync = record.sync.finish_upload(ok);
    let server_ms = result.as_ref().ok().copied();
    if let Some(ms) = server_ms {
        record.updated_at_ms = ms;
    }
    let _ = local.put(&record).await;
    emit_track(TrackEvent::Status {
        id: record.id.clone(),
        sync: record.sync,
        snapshot_ms: Some(snapshot.updated_at_ms),
        server_ms,
    });
    if let Err(failure) = result {
        toast_error(
            &snapshot.name,
            "non synchronisée",
            Some(&upload_failure_text(&failure)),
        );
    }
}

fn upload_failure_text(failure: &AuthFailure) -> String {
    if failure.network {
        "L’espace en ligne ne répond pas. L’élément reste sur cet ordinateur : utilisez « Réessayer ».".to_string()
    } else {
        format!(
            "Envoi refusé ({}). L’élément reste sur cet ordinateur : utilisez « Réessayer ».",
            failure.message
        )
    }
}

/// Records a backend answer: a network failure shows the banner, any answer
/// clears it, and a success stamps « Synchronisé il y a … ».
fn report<T>(result: &Result<T, AuthFailure>) {
    match result {
        Ok(_) => account::report_success(),
        Err(failure) => account::report_failure(failure),
    }
}

// ---------------------------------------------------------------------------
// Pull

thread_local! {
    /// A pull is running; `PULL_AGAIN` asks it to run once more when done
    /// (an `online` event during the sign-in pull, for instance).
    static PULL_BUSY: Cell<bool> = const { Cell::new(false) };
    static PULL_AGAIN: Cell<bool> = const { Cell::new(false) };
}

/// Brings the account's tracks into the browser, then pushes what
/// is waiting: every `pending_sync` and `sync_error` record (the retry after
/// sign-in, reload or the browser's `online` event) and every browser copy
/// newer than the server's. Local imports are not sent: they wait for
/// « Synchroniser (N) ». The decisions are `pyren3d_terrain::plan_pull`,
/// unit-tested against a fake server. Network failures are returned (and
/// shown by `report`).
pub async fn pull() -> Result<(), AuthFailure> {
    if PULL_BUSY.with(|busy| busy.replace(true)) {
        PULL_AGAIN.with(|again| again.set(true));
        return Ok(());
    }
    let result = loop {
        let result = pull_once().await;
        if !PULL_AGAIN.with(|again| again.replace(false)) || result.is_err() {
            break result;
        }
    };
    PULL_BUSY.with(|busy| busy.set(false));
    result
}

async fn pull_once() -> Result<(), AuthFailure> {
    let Some(tracks) = store::local() else {
        return Ok(());
    };
    if account::owner().is_none() {
        return Ok(());
    }
    let outcome = pull_tracks(&tracks).await;
    report(&outcome);
    for track in outcome? {
        push_track(track).await;
    }
    Ok(())
}

fn local_entries<'a>(
    items: impl IntoIterator<Item = (&'a str, f64, SyncStatus)>,
) -> Vec<LocalEntry> {
    items
        .into_iter()
        .map(|(id, updated_at_ms, sync)| LocalEntry {
            id: id.to_string(),
            updated_at_ms,
            sync,
        })
        .collect()
}

fn remote_entries<'a>(items: impl IntoIterator<Item = (&'a str, f64)>) -> Vec<RemoteEntry> {
    items
        .into_iter()
        .map(|(id, updated_at_ms)| RemoteEntry {
            id: id.to_string(),
            updated_at_ms,
        })
        .collect()
}

/// Carries out the plan for tracks; answers with the records to upload.
async fn pull_tracks(local: &std::rc::Rc<dyn TrackStore>) -> Result<Vec<StoredTrack>, AuthFailure> {
    let rows = SupabaseTrackStore.rows().await?;
    let server: Vec<StoredTrack> = rows
        .iter()
        .filter_map(StoredTrack::from_server_row)
        .collect();
    let mine = local.load_all().await.unwrap_or_default();
    let plan = plan_pull(
        // US-32: a re-imported ghost is never synced nor offered.
        &local_entries(
            mine.iter()
                .filter(|m| !m.ghost)
                .map(|m| (m.id.as_str(), m.updated_at_ms, m.sync)),
        ),
        &remote_entries(server.iter().map(|s| (s.id.as_str(), s.updated_at_ms))),
    );
    let mut to_push = Vec::new();
    for step in &plan.steps {
        let existing = mine.iter().find(|m| m.id == step.id());
        match step {
            SyncStep::TakeServer { id } => {
                if let Some(s) = server.iter().find(|s| &s.id == id) {
                    if local.put(s).await.is_ok() {
                        emit_track(TrackEvent::Upsert(s.clone()));
                    }
                }
            }
            SyncStep::MarkSynced { .. } | SyncStep::Push { .. } => {
                let Some(m) = existing else { continue };
                let mut m = m.clone();
                let push = matches!(step, SyncStep::Push { .. });
                m.sync = if push {
                    SyncStatus::PendingSync
                } else {
                    SyncStatus::Synced
                };
                if m.sync != existing.map_or(m.sync, |e| e.sync) && local.put(&m).await.is_err() {
                    continue;
                }
                emit_track(TrackEvent::Status {
                    id: m.id.clone(),
                    sync: m.sync,
                    snapshot_ms: None,
                    server_ms: None,
                });
                if push {
                    to_push.push(m);
                }
            }
            SyncStep::DeleteLocal { id } => {
                if local.delete(id).await.is_ok() {
                    emit_track(TrackEvent::Remove(id.clone()));
                }
            }
            SyncStep::Keep { .. } => {}
        }
    }
    Ok(to_push)
}

// « Synchroniser (N) » and « Réessayer »

/// Uploads every local import and every failed upload (only the failed ones
/// with `only_failed`), one after the other, with a progress count in the
/// panel.
pub async fn sync_locals(only_failed: bool) {
    let Some(tracks) = store::local() else {
        return;
    };
    let all_tracks = tracks.load_all().await.unwrap_or_default();
    let wanted = plan_upload(
        &local_entries(
            all_tracks
                .iter()
                .filter(|t| !t.ghost)
                .map(|t| (t.id.as_str(), t.updated_at_ms, t.sync)),
        ),
        only_failed,
    );
    let track_list: Vec<StoredTrack> = all_tracks
        .into_iter()
        .filter(|t| wanted.contains(&t.id))
        .collect();
    let total = track_list.len();
    if total == 0 {
        return;
    }
    let mut done = 0;
    let mut failed = 0;
    account::set_syncing(Some((0, total)));
    for mut track in track_list {
        track.sync = track.sync.start_upload();
        if tracks.put(&track).await.is_ok() {
            emit_track(TrackEvent::Status {
                id: track.id.clone(),
                sync: track.sync,
                snapshot_ms: None,
                server_ms: None,
            });
            push_track(track.clone()).await;
            if tracks
                .get(&track.id)
                .await
                .ok()
                .flatten()
                .is_some_and(|t| t.sync == SyncStatus::SyncError)
            {
                failed += 1;
            }
        }
        done += 1;
        account::set_syncing(Some((done, total)));
    }
    account::set_syncing(None);
    if failed == 0 {
        toast_ok(
            "Synchronisation",
            "terminée",
            Some(&format!(
                "{total} {} dans votre espace en ligne.",
                if total == 1 {
                    "élément"
                } else {
                    "éléments"
                }
            )),
        );
    }
}

/// « Réessayer » on one row.
pub async fn retry(id: &str) {
    if let Some(track_store) = store::local() {
        if let Ok(Some(mut track)) = track_store.get(id).await {
            if track.sync == SyncStatus::SyncError {
                track.sync = track.sync.start_upload();
                if track_store.put(&track).await.is_ok() {
                    emit_track(TrackEvent::Status {
                        id: track.id.clone(),
                        sync: track.sync,
                        snapshot_ms: None,
                        server_ms: None,
                    });
                    push_track(track).await;
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Sign-out

/// Removes the synced copies from this browser and keeps the rest as local
/// imports. Idempotent: it also runs when another tab signed out.
pub async fn after_sign_out() {
    if let Some(tracks) = store::local() {
        let list = tracks.load_all().await.unwrap_or_default();
        let plan = plan_sign_out(list.iter().map(|t| (t.id.as_str(), t.sync)));
        for id in plan.drop_ids {
            if tracks.delete(&id).await.is_ok() {
                emit_track(TrackEvent::Remove(id));
            }
        }
        for mut track in list.into_iter().filter(|t| plan.keep_ids.contains(&t.id)) {
            if track.sync != SyncStatus::Local {
                track.sync = SyncStatus::Local;
                if tracks.put(&track).await.is_ok() {
                    emit_track(TrackEvent::Status {
                        id: track.id.clone(),
                        sync: SyncStatus::Local,
                        snapshot_ms: None,
                        server_ms: None,
                    });
                }
            }
        }
    }
}
