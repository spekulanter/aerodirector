//! Looks through the footage in the background, a few videos at a time, and
//! remembers what it found.

use crate::{Studio, file_fingerprint};
use aero_analysis::{AnalysisReport, Ffmpeg, FrameRate, cached_report_with};
use aero_api::MediaDescriptor;
use aero_core::ids::MediaId;
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    path::PathBuf,
    sync::{
        Arc, Condvar, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// Videos looked at side by side. Each one already uses several cores.
const WORKERS: usize = 4;

struct Task {
    key: String,
    video: PathBuf,
    srt: Option<PathBuf>,
    rate: FrameRate,
    frames: u64,
    store: PathBuf,
}

#[derive(Default)]
struct State {
    done: BTreeMap<String, Result<Arc<AnalysisReport>, String>>,
    waiting: VecDeque<Task>,
    /// Waiting or being looked at.
    open: BTreeSet<String>,
    workers: usize,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
    stop: AtomicBool,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        // A worker that panicked leaves complete entries behind.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Background work that ends with the studio.
#[derive(Default)]
pub(crate) struct Desk(Arc<Shared>);

impl Drop for Desk {
    fn drop(&mut self) {
        self.0.stop.store(true, Ordering::Release);
    }
}

/// What is known about the footage so far.
#[derive(Clone, Debug, Default)]
pub struct Footage {
    pub reports: Vec<(MediaId, Arc<AnalysisReport>)>,
    /// Still being looked at.
    pub pending: Vec<MediaId>,
    /// Could not be read.
    pub failed: Vec<(MediaId, String)>,
}

/// The video that is looked at and shown: the small copy when there is one.
pub(crate) fn working_video(media: &MediaDescriptor) -> PathBuf {
    media
        .proxy_path
        .clone()
        .filter(|p| p.is_file())
        .unwrap_or_else(|| media.original_path.clone())
}

pub(crate) fn picture_rate(media: &MediaDescriptor) -> Option<FrameRate> {
    FrameRate::new(
        u32::try_from(media.frame_rate.num).ok()?,
        u32::try_from(media.frame_rate.den).ok()?,
    )
}

impl Studio {
    /// Start looking at whatever is new in `media`, in this order.
    pub fn look_through(&self, media: &[MediaDescriptor]) {
        let mut state = self.footage.0.lock();
        for video in media {
            let file = working_video(video);
            let key = file_fingerprint(&file);
            if state.done.contains_key(&key) || state.open.contains(&key) {
                continue;
            }
            let Some(rate) = picture_rate(video) else {
                state
                    .done
                    .insert(key, Err("its frame rate is unknown".into()));
                continue;
            };
            let store = self
                .places
                .cache
                .join("analysis")
                .join(&key)
                .with_extension("json");
            state.open.insert(key.clone());
            state.waiting.push_back(Task {
                key,
                video: file,
                srt: video.srt_path.clone(),
                rate,
                frames: video.frame_count,
                store,
            });
        }
        while state.workers < WORKERS && state.workers < state.waiting.len() {
            state.workers += 1;
            let shared = self.footage.0.clone();
            let ffmpeg = self.places.ffmpeg.clone();
            thread::spawn(move || work(&shared, &ffmpeg));
        }
    }

    /// What is known about `media`, waiting up to `wait` for the rest.
    pub fn footage(&self, media: &[MediaDescriptor], wait: Duration) -> Footage {
        self.look_through(media);
        let keys: Vec<(MediaId, String)> = media
            .iter()
            .map(|m| (m.id, file_fingerprint(&working_video(m))))
            .collect();
        let until = Instant::now() + wait;
        let mut state = self.footage.0.lock();
        while keys.iter().any(|(_, key)| !state.done.contains_key(key)) {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            state = self
                .footage
                .0
                .changed
                .wait_timeout(state, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
        let mut found = Footage::default();
        for (id, key) in keys {
            match state.done.get(&key) {
                Some(Ok(report)) => found.reports.push((id, report.clone())),
                Some(Err(why)) => found.failed.push((id, why.clone())),
                None => found.pending.push(id),
            }
        }
        found
    }
}

fn work(shared: &Shared, ffmpeg: &std::path::Path) {
    loop {
        let task = {
            let mut state = shared.lock();
            match state.waiting.pop_front() {
                Some(task) if !shared.stop.load(Ordering::Acquire) => task,
                _ => {
                    state.workers -= 1;
                    return;
                }
            }
        };
        let report = cached_report_with(
            &task.store,
            &task.video,
            task.srt.as_deref(),
            task.rate,
            task.frames,
            Ffmpeg {
                program: ffmpeg,
                cancel: Some(&shared.stop),
            },
        );
        let mut state = shared.lock();
        state.open.remove(&task.key);
        state.done.insert(
            task.key,
            // The cause may name a file; the person sees only that it failed.
            report
                .map(Arc::new)
                .map_err(|_| "the video could not be read".to_string()),
        );
        shared.changed.notify_all();
    }
}
