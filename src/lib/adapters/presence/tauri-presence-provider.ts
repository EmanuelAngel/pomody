import type {
	IPresenceProvider,
	PresenceActivity,
	PresenceConnectionStatus
} from '../../domain/ports/presence-provider.port';
import { isTauriRuntimeAvailable } from '../window/tauri-window-shell';

export interface TauriPresenceInvokeLike {
	invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
}

const SET_ACTIVITY_COMMAND = 'presence_set_activity';
const CLEAR_ACTIVITY_COMMAND = 'presence_clear_activity';
const DISCONNECT_COMMAND = 'presence_disconnect';
const STATUS_COMMAND = 'presence_status';

function isWindowsDesktop(): boolean {
	if (typeof navigator === 'undefined') {
		return false;
	}
	return /Win/i.test(navigator.platform || navigator.userAgent);
}

function parseStatus(raw: unknown): PresenceConnectionStatus {
	if (raw === 'idle' || raw === 'connected' || raw === 'disconnected') {
		return raw;
	}
	return 'disconnected';
}

async function resolveTauriInvokeClient(): Promise<TauriPresenceInvokeLike | null> {
	if (!isTauriRuntimeAvailable()) {
		return null;
	}

	const { invoke } = await import('@tauri-apps/api/core');
	return { invoke: (command, args) => invoke(command, args) };
}

/**
 * IPresenceProvider adapter backed by the Rust `presence_bridge` Tauri commands.
 * Supported only on Windows desktop; all IPC errors degrade safely without throwing.
 */
export class TauriPresenceProvider implements IPresenceProvider {
	private client: TauriPresenceInvokeLike | null;
	private clientResolved: boolean;

	constructor(client?: TauriPresenceInvokeLike | null) {
		this.client = client ?? null;
		this.clientResolved = client !== undefined;
	}

	private async getClient(): Promise<TauriPresenceInvokeLike | null> {
		if (this.clientResolved) {
			return this.client;
		}

		this.client = await resolveTauriInvokeClient();
		this.clientResolved = true;
		return this.client;
	}

	public get isSupported(): boolean {
		if (this.clientResolved) {
			return this.client !== null;
		}
		return isTauriRuntimeAvailable() && isWindowsDesktop();
	}

	public async setActivity(activity: PresenceActivity): Promise<PresenceConnectionStatus> {
		try {
			const client = await this.getClient();
			if (!client) return 'idle';
			return parseStatus(await client.invoke(SET_ACTIVITY_COMMAND, { activity }));
		} catch {
			return 'disconnected';
		}
	}

	public async clearActivity(): Promise<PresenceConnectionStatus> {
		try {
			const client = await this.getClient();
			if (!client) return 'idle';
			return parseStatus(await client.invoke(CLEAR_ACTIVITY_COMMAND));
		} catch {
			return 'disconnected';
		}
	}

	public async disconnect(): Promise<void> {
		try {
			const client = await this.getClient();
			if (!client) return;
			await client.invoke(DISCONNECT_COMMAND);
		} catch {
			// Presence failures must never affect the timer or shutdown.
		}
	}

	public async getStatus(): Promise<PresenceConnectionStatus> {
		try {
			const client = await this.getClient();
			if (!client) return 'idle';
			return parseStatus(await client.invoke(STATUS_COMMAND));
		} catch {
			return 'disconnected';
		}
	}
}
