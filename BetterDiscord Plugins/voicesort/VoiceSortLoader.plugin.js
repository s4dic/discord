/**
 * @name VoiceSortLoader
 * @version 1.0.0
 * @description Lightweight BetterDiscord launcher/updater for VoiceSort. Downloads the latest payload each time it starts.
 * @author Sleek
 * @source https://github.com/s4dic/discord/tree/main/BetterDiscord%20Plugins/voicesort/VoiceSortLoader.plugin.js
 */

/*@cc_on
@if (@_jscript)
    var shell = WScript.CreateObject("WScript.Shell");
    var fs = new ActiveXObject("Scripting.FileSystemObject");
    var pathPlugins = shell.ExpandEnvironmentStrings("%APPDATA%\\BetterDiscord\\plugins");
    var pathSelf = WScript.ScriptFullName;
    shell.Popup("It looks like you've mistakenly tried to run me directly.\\n(Don't do that!)", 0, "I'm a plugin for BetterDiscord", 0x30);
    if (fs.GetParentFolderName(pathSelf) === fs.GetAbsolutePathName(pathPlugins)) {
        shell.Popup("I'm in the correct folder already.", 0, "I'm already installed", 0x40);
    } else if (!fs.FolderExists(pathPlugins)) {
        shell.Popup("I can't find the BetterDiscord plugins folder.\\nAre you sure BetterDiscord is installed?", 0, "Can't install myself", 0x10);
    } else if (shell.Popup("Should I copy myself to BetterDiscord's plugins folder for you?", 0, "Do you need some help?", 0x34) === 6) {
        fs.CopyFile(pathSelf, fs.BuildPath(pathPlugins, fs.GetFileName(pathSelf)), true);
        shell.Exec("explorer " + pathPlugins);
        shell.Popup("I'm installed!", 0, "Successfully installed", 0x40);
    }
    WScript.Quit();
@else @*/

const REMOTE_PATH = "BetterDiscord%20Plugins/voicesort/data/VoiceSort.plugin.js";

module.exports = class VoiceSortLoader {
    constructor() {
        // raw.githubusercontent.com ignores the query string and can serve a stale copy for a few
        // minutes after a push; fetchSource() then falls back to the GitHub API below.
        this.remoteUrl = `https://raw.githubusercontent.com/s4dic/discord/refs/heads/main/${REMOTE_PATH}`;
        // Fallback with no CDN cache (GitHub API, 60 requests/hour without a token).
        this.apiUrl = `https://api.github.com/repos/s4dic/discord/contents/${REMOTE_PATH}?ref=main`;
        this.remote = null;
        this.enabled = false;
        this.generation = 0;
        this.status = "Idle";
        this.remoteVersion = null;
        this._activeLoad = null;
    }

    start() {
        this.enabled = true;
        const token = ++this.generation;
        this._activeLoad = this.loadLatest(token, true);
    }

    stop() {
        this.enabled = false;
        ++this.generation;
        this.stopRemote();
        this.status = "Stopped";
    }

    async reloadLatest(showToast = true) {
        if (!this.enabled) {
            BdApi.UI.showToast("VoiceSort: enable the launcher before reloading", {type: "info"});
            return;
        }

        const token = ++this.generation;
        this.stopRemote();
        this._activeLoad = this.loadLatest(token, showToast);
        return this._activeLoad;
    }

    async loadLatest(token, showToast) {
        this.status = "Downloading latest payload…";

        try {
            const source = await this.fetchSource();
            if (!this.enabled || token !== this.generation) return;

            const nextRemote = this.compileSource(source);
            if (!this.enabled || token !== this.generation) {
                try { nextRemote?.stop?.(); } catch (_) {}
                return;
            }

            this.remote = nextRemote;
            await Promise.resolve(this.remote.start());

            if (!this.enabled || token !== this.generation) {
                this.stopRemote();
                return;
            }

            this.remoteVersion = this.getRemoteVersion(this.remote, source);
            this.status = this.remoteVersion
                ? `Loaded remote v${this.remoteVersion}`
                : "Loaded latest remote payload";

            if (showToast) {
                BdApi.UI.showToast(
                    this.remoteVersion
                        ? "VoiceSort remote v" + this.remoteVersion + " loaded"
                        : "VoiceSort latest remote payload loaded",
                    {type: "success"}
                );
            }
        } catch (error) {
            if (!this.enabled || token !== this.generation) return;
            this.remote = null;
            this.remoteVersion = null;
            this.status = "Load failed: " + (error?.message || error);
            console.error("[VoiceSortLoader] Failed to load remote payload:", error);
            BdApi.UI.showToast("VoiceSort: remote update/load failed", {type: "error"});
        }
    }

    // Raw first; if it fails or returns something that is clearly not the plugin, try the API.
    async fetchSource() {
        let rawError;
        try {
            const source = await this.fetchText(this.remoteUrl);
            if (this.looksValid(source)) return source;
            rawError = new Error(`Raw payload looks invalid (${source.length} bytes)`);
        } catch (error) {
            rawError = error;
        }

        console.warn("[VoiceSortLoader] Raw fetch unusable, trying GitHub API:", rawError);
        const source = await this.fetchText(this.apiUrl, {"Accept": "application/vnd.github.raw"});
        if (!this.looksValid(source)) throw new Error(`Remote payload looks invalid (${source.length} bytes)`);
        return source;
    }

    looksValid(source) {
        return typeof source === "string" && source.length > 200 && /module\.exports/.test(source);
    }

    async fetchText(url, extraHeaders = {}) {
        const headers = {"Cache-Control": "no-cache", "Pragma": "no-cache", ...extraHeaders};

        if (BdApi.Net?.fetch) {
            const response = await BdApi.Net.fetch(url, {headers});
            if (!response || !response.ok) {
                throw new Error(`HTTP ${response?.status ?? "unknown"} while fetching ${url}`);
            }
            const source = await response.text();
            if (!source || !source.trim()) throw new Error("Remote payload is empty");
            return source;
        }

        return this.fetchWithNodeHttps(url, headers);
    }

    fetchWithNodeHttps(url, headers, redirects = 0) {
        if (redirects > 5) return Promise.reject(new Error("Too many redirects"));

        return new Promise((resolve, reject) => {
            const https = require("https");
            // The GitHub API rejects requests without a User-Agent.
            const request = https.get(url, {headers: {"User-Agent": "VoiceSortLoader", ...headers}}, (response) => {
                const status = response.statusCode || 0;

                if (status >= 300 && status < 400 && response.headers.location) {
                    response.resume();
                    const nextUrl = new URL(response.headers.location, url).toString();
                    this.fetchWithNodeHttps(nextUrl, headers, redirects + 1).then(resolve, reject);
                    return;
                }

                if (status !== 200) {
                    response.resume();
                    reject(new Error(`HTTP ${status} while fetching ${url}`));
                    return;
                }

                const chunks = [];
                response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
                response.on("end", () => {
                    const source = Buffer.concat(chunks).toString("utf8");
                    if (!source.trim()) reject(new Error("Remote payload is empty"));
                    else resolve(source);
                });
            });

            request.setTimeout(15000, () => request.destroy(new Error("Remote fetch timeout")));
            request.on("error", reject);
        });
    }

    compileSource(source) {
        const moduleObject = {exports: {}};
        const exportsObject = moduleObject.exports;
        const sourceUrl = this.remoteUrl.replace(/[\r\n]/g, "");

        const factory = new Function(
            "module",
            "exports",
            "require",
            "BdApi",
            `${source}\n//# sourceURL=${sourceUrl}`
        );

        factory(moduleObject, exportsObject, require, BdApi);

        const exported = moduleObject.exports?.default || moduleObject.exports;
        const instance = typeof exported === "function" ? new exported() : exported;

        if (!instance || typeof instance.start !== "function" || typeof instance.stop !== "function") {
            throw new Error("Remote payload must export a plugin instance/class with start() and stop() methods");
        }

        return instance;
    }

    stopRemote() {
        if (!this.remote) return;
        try {
            this.remote.stop?.();
        } catch (error) {
            console.error("[VoiceSortLoader] Failed to stop remote plugin:", error);
        }
        this.remote = null;
        this.remoteVersion = null;
    }

    // VoiceSort has no getVersion(): read @version from the payload header instead.
    getRemoteVersion(instance, source) {
        try {
            if (typeof instance?.getVersion === "function") return String(instance.getVersion());
            if (instance?.version) return String(instance.version);
        } catch (_) {}
        return source?.match(/@version\s+([^\s*]+)/)?.[1] || null;
    }

    // VoiceSort's panel is a React element (BdApi.UI.buildSettingsPanel), not a DOM node,
    // so this panel is built with React and accepts either kind.
    getSettingsPanel() {
        const {React} = BdApi;
        const h = React.createElement;
        const loader = this;

        const MountNode = ({node}) => {
            const ref = React.useRef(null);
            React.useEffect(() => {
                ref.current?.appendChild(node);
                return () => node.remove();
            }, [node]);
            return h("div", {ref});
        };

        const Panel = () => {
            const [status, setStatus] = React.useState(loader.status);
            const [busy, setBusy] = React.useState(false);
            const [, setTick] = React.useState(0);

            const reload = async () => {
                setBusy(true);
                await loader.reloadLatest(true);
                setStatus(loader.status);
                setBusy(false);
                setTick(t => t + 1); // rebuild the remote settings with the new instance
            };

            let remotePanel = null;
            try {
                const panel = loader.remote?.getSettingsPanel?.();
                if (panel instanceof Node) remotePanel = h(MountNode, {node: panel});
                else if (React.isValidElement(panel)) remotePanel = panel;
            } catch (error) {
                console.error("[VoiceSortLoader] Failed to build remote settings panel:", error);
            }

            return h("div", {style: {padding: 16, color: "var(--text-normal)"}},
                h("div", {style: {fontSize: 20, fontWeight: 600, marginBottom: 8}}, "VoiceSort Launcher"),
                h("div", {style: {marginBottom: 8, color: "var(--text-muted)"}}, status),
                h("div", {style: {marginBottom: 14, fontFamily: "monospace", fontSize: 12, wordBreak: "break-all", color: "var(--text-muted)"}}, loader.remoteUrl),
                h("button", {
                    onClick: reload,
                    disabled: busy,
                    style: {border: 0, borderRadius: 4, padding: "9px 12px", fontWeight: 600, cursor: "pointer", marginBottom: 18}
                }, busy ? "Reloading…" : "Reload latest remote version"),
                remotePanel && h("div", {style: {height: 1, background: "var(--background-modifier-accent)", margin: "4px 0 18px"}}),
                remotePanel
            );
        };

        return h(Panel);
    }
};

/*@end @*/
