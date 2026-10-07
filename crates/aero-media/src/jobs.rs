//! In-memory, single-worker background job queue.
use std::{
    collections::VecDeque,
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum JobStatus {
    Queued,
    Running(u8),
    Done,
    Failed(String),
    Cancelled,
}
type Work =
    Box<dyn FnOnce(Arc<AtomicBool>, Arc<dyn Fn(u8) + Send + Sync>) -> Result<(), String> + Send>;
struct Entry {
    id: u64,
    status: JobStatus,
    cancel: Arc<AtomicBool>,
}
struct State {
    next: u64,
    entries: Vec<Entry>,
    pending: VecDeque<(u64, Work, Arc<AtomicBool>)>,
}
struct Shared {
    state: Mutex<State>,
    ready: Condvar,
}

/// A process-local queue with exactly one worker.
#[derive(Clone)]
pub struct JobQueue {
    shared: Arc<Shared>,
}
impl Default for JobQueue {
    fn default() -> Self {
        Self::new()
    }
}
impl JobQueue {
    pub fn new() -> Self {
        let shared = Arc::new(Shared {
            state: Mutex::new(State {
                next: 1,
                entries: Vec::new(),
                pending: VecDeque::new(),
            }),
            ready: Condvar::new(),
        });
        let worker = shared.clone();
        thread::spawn(move || {
            loop {
                let (id, work, cancel) = {
                    let mut state = worker.state.lock().expect("job state poisoned");
                    while state.pending.is_empty() {
                        state = worker.ready.wait(state).expect("job state poisoned");
                    }
                    let item = state.pending.pop_front().expect("pending item");
                    if let Some(e) = state.entries.iter_mut().find(|e| e.id == item.0) {
                        e.status = JobStatus::Running(0);
                    }
                    item
                };
                let progress_shared = worker.clone();
                let progress = Arc::new(move |percent: u8| {
                    if let Ok(mut state) = progress_shared.state.lock()
                        && let Some(e) = state.entries.iter_mut().find(|e| e.id == id)
                        && matches!(e.status, JobStatus::Running(_))
                    {
                        e.status = JobStatus::Running(percent.min(100));
                    }
                });
                let result = work(cancel.clone(), progress);
                if let Ok(mut state) = worker.state.lock()
                    && let Some(e) = state.entries.iter_mut().find(|e| e.id == id)
                {
                    e.status = if cancel.load(Ordering::Acquire) {
                        JobStatus::Cancelled
                    } else {
                        match result {
                            Ok(()) => JobStatus::Done,
                            Err(message) => JobStatus::Failed(message),
                        }
                    };
                }
            }
        });
        Self { shared }
    }
    pub fn submit(
        &self,
        work: impl FnOnce(Arc<AtomicBool>, Arc<dyn Fn(u8) + Send + Sync>) -> Result<(), String>
        + Send
        + 'static,
    ) -> u64 {
        let mut state = self.shared.state.lock().expect("job state poisoned");
        let id = state.next;
        state.next += 1;
        let cancel = Arc::new(AtomicBool::new(false));
        state.entries.push(Entry {
            id,
            status: JobStatus::Queued,
            cancel: cancel.clone(),
        });
        state.pending.push_back((id, Box::new(work), cancel));
        self.shared.ready.notify_one();
        id
    }
    pub fn status(&self, id: u64) -> Option<JobStatus> {
        self.shared
            .state
            .lock()
            .ok()?
            .entries
            .iter()
            .find(|e| e.id == id)
            .map(|e| e.status.clone())
    }
    pub fn cancel(&self, id: u64) -> bool {
        let Ok(state) = self.shared.state.lock() else {
            return false;
        };
        let Some(e) = state.entries.iter().find(|e| e.id == id) else {
            return false;
        };
        if matches!(e.status, JobStatus::Queued | JobStatus::Running(_)) {
            e.cancel.store(true, Ordering::Release);
            true
        } else {
            false
        }
    }
}

/// Queue a complete media import; FFmpeg progress updates the job and cancellation kills its encoder.
pub fn submit_import(
    queue: &JobQueue,
    path: std::path::PathBuf,
    cache: std::path::PathBuf,
    encoders: Vec<String>,
) -> u64 {
    queue.submit(move |cancel, progress| {
        crate::import::import_one_cancellable(&path, &cache, &encoders, &cancel, progress.as_ref())
            .map(|_| ())
            .map_err(|error| error.to_string())
    })
}
