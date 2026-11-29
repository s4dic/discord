/**
 * @name VoiceSort
 * @author Sleek
 * @description Dans chaque dossier, affiche en haut le serveur qui a le plus de monde en vocal, sans bouger les autres. Option : faire pareil en dehors des dossiers. Affichage uniquement : ton rangement réel n'est jamais modifié.
 * @version 1.1.0
 */

/*
 * Principe : on ne touche à AUCUNE donnée Discord (pas de store patché, rien
 * de sauvegardé côté Discord). On injecte seulement une feuille CSS (propriété
 * `order`) qui remonte visuellement un seul serveur par liste.
 * Désactiver le plugin retire le CSS : l'affichage d'origine revient aussitôt.
 */

const { Webpack, DOM, UI, Data } = BdApi;

const PLUGIN = "VoiceSort";
const STYLE_ID = PLUGIN + "-order";
const ROOT_ATTR = "data-voicesort-root";
const ANCHOR_ATTR = "data-voicesort-anchor";
const VIEW_CHANNEL = 1n << 10n;

const DEFAULTS = {
    outsideFolders: false, // aussi remonter un serveur hors dossiers
    ignoreAfk: true        // ne pas compter les gens dans le salon AFK
};

const FOLDER_CONTAINER = '[id^="folder-items-"]';
const guildSel = id => `[data-list-item-id="guildsnav___${id}"]`;

module.exports = class VoiceSort {
    constructor() {
        this.settings = { ...DEFAULTS };
        this.timer = null;
        this.interval = null;
        this.lastCss = "";
        this.rootTop = null;
        this.onChange = this.onChange.bind(this);
    }

    start() {
        this.settings = { ...DEFAULTS, ...(Data.load(PLUGIN, "settings") || {}) };

        this.VoiceStateStore = Webpack.getStore("VoiceStateStore");
        this.SortedGuildStore = Webpack.getStore("SortedGuildStore");
        this.GuildStore = Webpack.getStore("GuildStore");
        this.ChannelStore = Webpack.getStore("ChannelStore");
        this.PermissionStore = Webpack.getStore("PermissionStore");

        if (!this.VoiceStateStore || !this.SortedGuildStore) {
            UI.showToast(PLUGIN + " : modules Discord introuvables, le plugin ne peut pas fonctionner.", { type: "error" });
            return;
        }

        this.VoiceStateStore.addChangeListener(this.onChange);
        this.SortedGuildStore.addChangeListener(this.onChange);
        // La barre des serveurs peut être redessinée : on revérifie les repères DOM régulièrement.
        this.interval = setInterval(() => this.markRoot(), 2000);
        this.update();
    }

    stop() {
        this.VoiceStateStore?.removeChangeListener(this.onChange);
        this.SortedGuildStore?.removeChangeListener(this.onChange);
        clearTimeout(this.timer);
        clearInterval(this.interval);
        this.timer = this.interval = null;
        this.lastCss = "";
        this.rootTop = null;
        this.clearMarks();
        DOM.removeStyle(STYLE_ID);
    }

    onChange() {
        if (this.timer) return;
        this.timer = setTimeout(() => {
            this.timer = null;
            this.update();
        }, 250);
    }

    // Nombre de personnes en vocal, en ne comptant que les salons que tu peux voir.
    countInVoice(guildId) {
        const states = this.VoiceStateStore.getVoiceStates?.(guildId) || {};
        const afk = this.settings.ignoreAfk ? this.GuildStore?.getGuild(guildId)?.afkChannelId : null;
        const visible = new Map();
        let n = 0;
        for (const s of Object.values(states)) {
            const cid = s?.channelId;
            if (!cid || cid === afk) continue;
            if (!visible.has(cid)) visible.set(cid, this.canSee(cid));
            if (visible.get(cid)) n++;
        }
        return n;
    }

    canSee(channelId) {
        const channel = this.ChannelStore?.getChannel(channelId);
        if (!channel) return false;
        try {
            return this.PermissionStore ? this.PermissionStore.can(VIEW_CHANNEL, channel) : true;
        } catch {
            return true;
        }
    }

    // Le serveur avec le plus de monde (au moins 1). À égalité, le premier dans ton ordre.
    topGuild(guildIds) {
        let best = null, bestN = 0;
        for (const id of guildIds) {
            const n = this.countInVoice(id);
            if (n > bestN) { best = id; bestN = n; }
        }
        return best;
    }

    update() {
        const entries = this.SortedGuildStore.getGuildFolders?.() || [];
        const rules = [];

        // Dans chaque dossier : seul le premier remonte, les autres gardent leur place.
        for (const f of entries) {
            if (f.folderId == null || !(f.guildIds?.length > 1)) continue;
            const top = this.topGuild(f.guildIds);
            if (top) rules.push(`${FOLDER_CONTAINER} > :has(${guildSel(top)}) { order: -1; }`);
        }
        if (rules.length) rules.unshift(`${FOLDER_CONTAINER} { display: flex !important; flex-direction: column !important; }`);

        // Hors dossiers (option) : le serveur seul le plus peuplé passe avant le premier serveur/dossier.
        this.rootTop = null;
        if (this.settings.outsideFolders) {
            const rootGuilds = entries.filter(f => f.folderId == null).flatMap(f => f.guildIds || []);
            const top = this.topGuild(rootGuilds);
            if (top) {
                this.rootTop = top;
                const r = `[${ROOT_ATTR}]`;
                rules.push(
                    `${r} { display: flex !important; flex-direction: column !important; }`,
                    // Ce qui est avant la liste (accueil, MP, séparateur) reste avant.
                    `${r} > * { order: -2; }`,
                    `${r} > [${ANCHOR_ATTR}], ${r} > [${ANCHOR_ATTR}] ~ * { order: 0; }`,
                    `${r} > :has(${guildSel(top)}) { order: -1; }`
                );
            }
        }

        this.markRoot();
        const css = rules.join("\n");
        if (css === this.lastCss) return;
        this.lastCss = css;
        DOM.removeStyle(STYLE_ID);
        if (css) DOM.addStyle(STYLE_ID, css);
    }

    // Repère dans le DOM la liste racine des serveurs et son premier serveur/dossier.
    // Ce sont seulement deux attributs d'affichage, retirés à l'arrêt.
    markRoot() {
        const el = this.rootTop && document.querySelector(guildSel(this.rootTop));
        if (!el || el.closest(FOLDER_CONTAINER)) return this.clearMarks();

        // On remonte jusqu'à l'élément dont le parent contient aussi d'autres serveurs/dossiers.
        let item = el;
        const count = n => n.querySelectorAll('[data-list-item-id^="guildsnav___"]').length;
        while (item.parentElement && count(item.parentElement) <= count(item)) item = item.parentElement;
        const root = item.parentElement;
        if (!root) return this.clearMarks();

        const anchor = [...root.children].find(c =>
            [...c.querySelectorAll('[data-list-item-id^="guildsnav___"]')]
                .some(n => /^guildsnav___\d+$/.test(n.getAttribute("data-list-item-id")))
        );

        const oldRoot = document.querySelector(`[${ROOT_ATTR}]`);
        const oldAnchor = document.querySelector(`[${ANCHOR_ATTR}]`);
        if (oldRoot === root && oldAnchor === anchor) return;
        this.clearMarks();
        root.setAttribute(ROOT_ATTR, "");
        anchor?.setAttribute(ANCHOR_ATTR, "");
    }

    clearMarks() {
        document.querySelectorAll(`[${ROOT_ATTR}]`).forEach(n => n.removeAttribute(ROOT_ATTR));
        document.querySelectorAll(`[${ANCHOR_ATTR}]`).forEach(n => n.removeAttribute(ANCHOR_ATTR));
    }

    getSettingsPanel() {
        return UI.buildSettingsPanel({
            settings: [
                {
                    type: "switch",
                    id: "outsideFolders",
                    name: "Aussi en dehors des dossiers",
                    note: "Remonte aussi en haut de la liste le serveur hors dossier qui a le plus de monde en vocal.",
                    value: this.settings.outsideFolders
                },
                {
                    type: "switch",
                    id: "ignoreAfk",
                    name: "Ignorer le salon AFK",
                    note: "Les personnes dans le salon AFK d'un serveur ne comptent pas.",
                    value: this.settings.ignoreAfk
                }
            ],
            onChange: (_, id, value) => {
                this.settings[id] = value;
                Data.save(PLUGIN, "settings", this.settings);
                this.lastCss = "";
                this.update();
            }
        });
    }
};
