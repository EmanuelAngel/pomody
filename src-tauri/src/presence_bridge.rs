//! Dedicated-thread Discord Rich Presence bridge (docs/features/discord-presence/decisions.md).
//!
//! The worker thread and IPC client are created lazily on the first `set_activity` call and
//! torn down on `disconnect` (toggle off or app exit). When Discord is unavailable, retries
//! use exponential backoff (5 s -> 60 s) and only run while an activity is supposed to be
//! shown. No polling occurs while connected or cleared.

use std::sync::{
	atomic::{AtomicU8, Ordering},
	mpsc::{self, RecvTimeoutError, Sender, SyncSender},
	Mutex, OnceLock,
};
use std::thread;
use std::time::Duration;

use discord_rich_presence::{
	activity::{Activity, Assets, Timestamps},
	DiscordIpc, DiscordIpcClient,
};
use serde::{Deserialize, Serialize};

/// Public Discord Application ID for Pomody (not a secret).
const DISCORD_APP_ID: &str = "1580725267775758430";

/// Rich Presence large-image asset key uploaded in the Discord Developer Portal.
const LARGE_IMAGE_KEY: &str = "pomody-logo";
const LARGE_IMAGE_TEXT: &str = "Pomody";

const INITIAL_BACKOFF: Duration = Duration::from_secs(5);
const MAX_BACKOFF: Duration = Duration::from_secs(60);
const CONNECTED_CHECK_INTERVAL: Duration = Duration::from_secs(20);
const REPLY_TIMEOUT: Duration = Duration::from_millis(500);

const STATUS_IDLE: u8 = 0;
const STATUS_CONNECTED: u8 = 1;
const STATUS_DISCONNECTED: u8 = 2;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceActivityPayload {
	pub details: String,
	pub state: Option<String>,
	pub ends_at_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PresenceStatus {
	Idle,
	Connected,
	Disconnected,
}

impl PresenceStatus {
	fn to_u8(self) -> u8 {
		match self {
			Self::Idle => STATUS_IDLE,
			Self::Connected => STATUS_CONNECTED,
			Self::Disconnected => STATUS_DISCONNECTED,
		}
	}

	fn from_u8(value: u8) -> Self {
		match value {
			STATUS_CONNECTED => Self::Connected,
			STATUS_DISCONNECTED => Self::Disconnected,
			_ => Self::Idle,
		}
	}
}

enum WorkerCommand {
	SetActivity(PresenceActivityPayload, SyncSender<PresenceStatus>),
	ClearActivity(SyncSender<PresenceStatus>),
	Disconnect(SyncSender<()>),
}

struct WorkerHandle {
	tx: Sender<WorkerCommand>,
}

struct PresenceManager {
	worker: Mutex<Option<WorkerHandle>>,
	status: AtomicU8,
}

impl PresenceManager {
	const fn new() -> Self {
		Self {
			worker: Mutex::new(None),
			status: AtomicU8::new(STATUS_IDLE),
		}
	}

	fn current_status(&self) -> PresenceStatus {
		PresenceStatus::from_u8(self.status.load(Ordering::Relaxed))
	}

	fn set_status(&self, status: PresenceStatus) {
		self.status.store(status.to_u8(), Ordering::Relaxed);
	}

	fn ensure_worker_tx(&self) -> Option<Sender<WorkerCommand>> {
		let mut guard = self.worker.lock().ok()?;
		if let Some(handle) = guard.as_ref() {
			return Some(handle.tx.clone());
		}

		let (tx, rx) = mpsc::channel();
		thread::Builder::new()
			.name("pomody-discord-rpc".into())
			.spawn(move || run_worker(rx))
			.ok()?;

		let cloned = tx.clone();
		*guard = Some(WorkerHandle { tx });
		Some(cloned)
	}
}

static MANAGER: OnceLock<PresenceManager> = OnceLock::new();

fn manager() -> &'static PresenceManager {
	MANAGER.get_or_init(PresenceManager::new)
}

pub fn set_activity(payload: PresenceActivityPayload) -> PresenceStatus {
	if DISCORD_APP_ID.is_empty() {
		manager().set_status(PresenceStatus::Disconnected);
		return PresenceStatus::Disconnected;
	}

	let Some(tx) = manager().ensure_worker_tx() else {
		manager().set_status(PresenceStatus::Disconnected);
		return PresenceStatus::Disconnected;
	};

	let (reply_tx, reply_rx) = mpsc::sync_channel(1);
	if tx
		.send(WorkerCommand::SetActivity(payload, reply_tx))
		.is_err()
	{
		return manager().current_status();
	}

	reply_rx
		.recv_timeout(REPLY_TIMEOUT)
		.unwrap_or_else(|_| manager().current_status())
}

pub fn clear_activity() -> PresenceStatus {
	let tx = {
		let Ok(guard) = manager().worker.lock() else {
			return manager().current_status();
		};
		guard.as_ref().map(|h| h.tx.clone())
	};

	let Some(tx) = tx else {
		return manager().current_status();
	};

	let (reply_tx, reply_rx) = mpsc::sync_channel(1);
	if tx.send(WorkerCommand::ClearActivity(reply_tx)).is_err() {
		return manager().current_status();
	}

	reply_rx
		.recv_timeout(REPLY_TIMEOUT)
		.unwrap_or_else(|_| manager().current_status())
}

pub fn disconnect() {
	let handle = {
		let Ok(mut guard) = manager().worker.lock() else {
			return;
		};
		guard.take()
	};

	if let Some(handle) = handle {
		let (reply_tx, reply_rx) = mpsc::sync_channel(1);
		if handle.tx.send(WorkerCommand::Disconnect(reply_tx)).is_ok() {
			let _ = reply_rx.recv_timeout(REPLY_TIMEOUT);
		}
	}

	manager().set_status(PresenceStatus::Idle);
}

pub fn status() -> PresenceStatus {
	manager().current_status()
}

fn send_activity(client: &mut DiscordIpcClient, payload: &PresenceActivityPayload) -> bool {
	let mut activity = Activity::new()
		.details(payload.details.as_str())
		.timestamps(Timestamps::new().end(payload.ends_at_ms))
		.assets(
			Assets::new()
				.large_image(LARGE_IMAGE_KEY)
				.large_text(LARGE_IMAGE_TEXT),
		);

	if let Some(state) = payload.state.as_deref() {
		if !state.is_empty() {
			activity = activity.state(state);
		}
	}

	client.set_activity(activity).is_ok()
}

fn try_connect_and_send(
	client: &mut Option<DiscordIpcClient>,
	payload: &PresenceActivityPayload,
) -> bool {
	if let Some(existing) = client.as_mut() {
		if send_activity(existing, payload) {
			return true;
		}
		let _ = existing.close();
		*client = None;
	}

	let mut next = DiscordIpcClient::new(DISCORD_APP_ID);
	if next.connect().is_ok() && send_activity(&mut next, payload) {
		*client = Some(next);
		return true;
	}

	let _ = next.close();
	false
}

fn next_backoff(current: Duration) -> Duration {
	current.saturating_mul(2).min(MAX_BACKOFF)
}

fn run_worker(rx: mpsc::Receiver<WorkerCommand>) {
	let mut client: Option<DiscordIpcClient> = None;
	let mut desired: Option<PresenceActivityPayload> = None;
	let mut backoff = INITIAL_BACKOFF;

	loop {
		let received = if desired.is_some() {
			let wait = if client.is_some() {
				CONNECTED_CHECK_INTERVAL
			} else {
				backoff
			};
			match rx.recv_timeout(wait) {
				Ok(cmd) => Some(cmd),
				Err(RecvTimeoutError::Timeout) => None,
				Err(RecvTimeoutError::Disconnected) => break,
			}
		} else {
			match rx.recv() {
				Ok(cmd) => Some(cmd),
				Err(_) => break,
			}
		};

		match received {
			Some(WorkerCommand::SetActivity(payload, reply)) => {
				let connected = try_connect_and_send(&mut client, &payload);
				desired = Some(payload);
				let status = if connected {
					backoff = INITIAL_BACKOFF;
					PresenceStatus::Connected
				} else {
					PresenceStatus::Disconnected
				};
				manager().set_status(status);
				let _ = reply.try_send(status);
			}
			Some(WorkerCommand::ClearActivity(reply)) => {
				desired = None;
				backoff = INITIAL_BACKOFF;
				let status = if let Some(existing) = client.as_mut() {
					if existing.clear_activity().is_ok() {
						PresenceStatus::Connected
					} else {
						let _ = existing.close();
						client = None;
						PresenceStatus::Disconnected
					}
				} else {
					PresenceStatus::Disconnected
				};
				manager().set_status(status);
				let _ = reply.try_send(status);
			}
			Some(WorkerCommand::Disconnect(reply)) => {
				if let Some(mut existing) = client.take() {
					let _ = existing.clear_activity();
					let _ = existing.close();
				}
				manager().set_status(PresenceStatus::Idle);
				let _ = reply.try_send(());
				break;
			}
			None => {
				if let Some(payload) = desired.as_ref() {
					if try_connect_and_send(&mut client, payload) {
						backoff = INITIAL_BACKOFF;
						manager().set_status(PresenceStatus::Connected);
					} else {
						backoff = next_backoff(backoff);
						manager().set_status(PresenceStatus::Disconnected);
					}
				}
			}
		}
	}

	if let Some(mut existing) = client.take() {
		let _ = existing.clear_activity();
		let _ = existing.close();
	}
	manager().set_status(PresenceStatus::Idle);
}
