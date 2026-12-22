import { StorageArea } from '../models';
import { SshManager } from './sshSupport';
import { STORAGE_COMMAND, parseStorage } from './storageParse';

// The user's storage areas on an SSH host. A batch read never raises a login: it fails fast where one is needed.
export async function getHostStorage(alias: string, batch: boolean): Promise<StorageArea[]> {
    return parseStorage(await SshManager.getInstance().runRemoteCommand(alias, STORAGE_COMMAND, { batch }));
}
