import * as vscode from 'vscode';
import { errMsg } from './logger';
import { HostStorage, HostsState, HostsMessage } from './models';
import { Plane } from './plane';
import { enabled } from './features';
import { Handlers, WebviewProvider, confirmModal } from './webviewProvider';
import { SshManager } from './modules/sshSupport';
import { getHostStorage } from './modules/storageSupport';
import { SshConfigEntry, assertValidHost } from './modules/sshCommandParser';
import { USER_SSH_CONFIG_PATH, addHostToConfigFile, cyberShuttleHosts, deleteHostFromConfigFile, editHostInConfigFile } from './modules/sshHostsStore';

// Webview provider for the Compute Hosts view: reads user + read-only system SSH config, writes user SSH hosts to ~/.ssh/config.
export class SshHostProvider extends WebviewProvider<HostsMessage> {
    // Each SSH host's last storage reading, for this window's life; not persisted.
    private readonly storage = new Map<string, HostStorage>();

    constructor(extensionUri: vscode.Uri, private readonly plane: Pick<Plane, 'clusterConfigs'>) { super(extensionUri); }

    public static readonly viewType = 'csbridge.hostsView';
    protected readonly viewKind = 'hosts' as const;
    protected readonly handlers: Handlers<HostsMessage> = {
        deleteSshHost: ({ alias }) => void this.deleteSshHost(alias),
        openTerminal: ({ alias }) => SshManager.getInstance().openTerminal(alias),
        editSshHost: ({ alias }) => void vscode.commands.executeCommand('csbridge.editHost', alias),
        checkStorage: ({ alias }) => void this.readStorage(alias, false),
    };

    override resolveWebviewView(webviewView: vscode.WebviewView): void {
        super.resolveWebviewView(webviewView);
        this.refreshStorage();
    }

    protected override pushState(): void {
        if (!this.view) { return; }
        const state: HostsState = { sshHosts: SshManager.getInstance().getMergedHosts(), storage: Object.fromEntries(this.storage) };
        this.view.webview.postMessage({ command: 'state', state });
    }

    // Title-bar action: re-read so hosts added externally (e.g. via Remote-SSH) appear without a window reload.
    public async refreshSshHosts(): Promise<void> {
        this.pushState();
        const configs = enabled('cybershuttle') ? await this.plane.clusterConfigs().catch((err) => { this.logger.warn(`Listing CyberShuttle hosts failed: ${errMsg(err)}`); return []; }) : [];
        SshManager.getInstance().cyberShuttleHosts = cyberShuttleHosts(configs);
        this.pushState();
        this.refreshStorage();
    }

    // Re-reads storage on the SSH hosts this window already has a shell to, and on those read before. The view never
    // connects on its own: a host without a shell keeps its last reading until the user checks it.
    private refreshStorage(): void {
        const ssh = SshManager.getInstance();
        for (const { alias, source } of ssh.getMergedHosts()) {
            if (source !== 'cybershuttle' && ssh.hasShell(alias)) { void this.readStorage(alias, true); }
        }
    }

    // batch: a background read keeps the last reading on failure; a user's Check Storage shows the error.
    private async readStorage(alias: string, batch: boolean): Promise<void> {
        const last = this.storage.get(alias);
        if (last?.phase === 'loading') { return; }
        if (!batch || last?.phase !== 'ready') { this.storage.set(alias, { phase: 'loading' }); this.pushState(); }
        try {
            this.storage.set(alias, { phase: 'ready', areas: await getHostStorage(alias, batch), at: Date.now() });
        }
        catch (err) {
            this.logger.warn(`Reading storage on ${alias} failed: ${errMsg(err)}`);
            if (!batch) { this.storage.set(alias, { phase: 'error', message: errMsg(err) }); }
            else if (last) { this.storage.set(alias, last); }
            else { this.storage.delete(alias); }
        }
        this.pushState();
    }

    public saveSshHost(entry: SshConfigEntry, alias?: string): void {
        assertValidHost(entry);
        if (alias) { editHostInConfigFile(USER_SSH_CONFIG_PATH, alias, entry); }
        else { addHostToConfigFile(USER_SSH_CONFIG_PATH, entry); }
        this.pushState();
        void vscode.window.showInformationMessage(`${alias ? 'Updated' : 'Added'} compute host ${entry.Host}.`);
    }

    private async deleteSshHost(alias: string): Promise<void> {
        // Delete controls render only on user-config rows (system is read-only), so the target is always ~/.ssh/config.
        if (!await confirmModal(`Delete compute host '${alias}'?`, 'Delete', 'This deletes it from ~/.ssh/config.')) { return; }
        try {
            deleteHostFromConfigFile(USER_SSH_CONFIG_PATH, alias);
            this.storage.delete(alias);
        }
        catch (err) {
            this.logger.error(`Failed to delete SSH host ${alias}`, err);
            vscode.window.showErrorMessage(`Failed to delete compute host ${alias}: ${errMsg(err)}`);
        }
        this.pushState();
    }
}
