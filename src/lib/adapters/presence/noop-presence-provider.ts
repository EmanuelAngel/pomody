import type {
	IPresenceProvider,
	PresenceConnectionStatus
} from '../../domain/ports/presence-provider.port';

/**
 * IPresenceProvider adapter for Web and unsupported platforms.
 *
 * Browsers cannot open local Discord IPC pipes, so every call is a silent no-op and the
 * Settings UI gates on `isSupported` to stay hidden.
 */
export class NoopPresenceProvider implements IPresenceProvider {
	public readonly isSupported = false;

	public async setActivity(): Promise<PresenceConnectionStatus> {
		return 'idle';
	}

	public async clearActivity(): Promise<PresenceConnectionStatus> {
		return 'idle';
	}

	public async disconnect(): Promise<void> {}

	public async getStatus(): Promise<PresenceConnectionStatus> {
		return 'idle';
	}
}
