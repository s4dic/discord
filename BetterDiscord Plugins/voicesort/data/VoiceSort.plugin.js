/**
 * @name VoiceSort
 * @author Sleek
 * @description Dans chaque dossier, affiche en haut le serveur où tu peux parler au plus de monde en vocal (non mutés, salons accessibles), sans bouger les autres. Option : faire pareil en dehors des dossiers. Affichage uniquement : ton rangement réel n'est jamais modifié.
 * @version 1.1.1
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
const CONNECT = 1n << 20n;
const MOVE_MEMBERS = 1n << 24n;

const DEFAULTS = {
    outsideFolders: false,   // aussi remonter un serveur hors dossiers
    ignoreAfk: true,         // ne pas compter les gens dans le salon AFK
    ignoreMuted: true,       // ne pas compter les gens mutés ou sourds
    ignoreUnreachable: true  // ne pas compter les salons que tu ne peux pas rejoindre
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
        this.UserStore = Webpack.getStore("UserStore");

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

    // Nombre de personnes en vocal avec qui tu pourrais parler.
    countInVoice(guildId) {
        const states = Object.values(this.VoiceStateStore.getVoiceStates?.(guildId) || {});
        const afk = this.settings.ignoreAfk ? this.GuildStore?.getGuild(guildId)?.afkChannelId : null;
        const me = this.UserStore?.getCurrentUser()?.id;

        // Occupation de chaque salon (tout le monde, muté ou pas) pour savoir s'il est plein.
        const occupancy = new Map();
        for (const s of states) {
            if (s?.channelId) occupancy.set(s.channelId, (occupancy.get(s.channelId) || 0) + 1);
        }

        const reachable = new Map();
        let n = 0;
        for (const s of states) {
            const cid = s?.channelId;
            if (!cid || cid === afk || s.userId === me) continue;
            if (this.settings.ignoreMuted && this.isMuted(s)) continue;
            if (!reachable.has(cid)) reachable.set(cid, this.canReach(cid, occupancy.get(cid), states, me));
            if (reachable.get(cid)) n++;
        }
        return n;
    }

    // Muté (par lui-même ou par le serveur), sourd, ou spectateur muet d'une scène.
    isMuted(s) {
        return !!(s.selfMute || s.mute || s.selfDeaf || s.deaf || s.suppress);
    }

    // Un salon compte si tu peux le voir et, si l'option est active, le rejoindre.
    canReach(channelId, occupants, states, me) {
        const channel = this.ChannelStore?.getChannel(channelId);
        if (!channel) return false;
        const can = perm => {
            try {
                return this.PermissionStore ? this.PermissionStore.can(perm, channel) : true;
            } catch {
                return true;
            }
        };

        if (!can(VIEW_CHANNEL)) return false;
        if (!this.settings.ignoreUnreachable) return true;
        if (!can(CONNECT)) return false;

        // Salon plein : inaccessible, sauf si tu y es déjà ou si tu peux déplacer des membres.
        const limit = channel.userLimit || 0;
        const alreadyIn = states.some(s => s.userId === me && s.channelId === channelId);
        if (limit > 0 && occupants >= limit && !alreadyIn && !can(MOVE_MEMBERS)) return false;
        return true;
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
                    id: "ignoreMuted",
                    name: "Ignorer les gens mutés",
                    note: "Ne compte pas les personnes mutées, sourdes ou spectatrices d'une scène : seulement celles avec qui tu peux parler.",
                    value: this.settings.ignoreMuted
                },
                {
                    type: "switch",
                    id: "ignoreUnreachable",
                    name: "Ignorer les salons inaccessibles",
                    note: "Ne compte pas les salons que tu ne peux pas rejoindre (pas la permission de te connecter, ou salon plein).",
                    value: this.settings.ignoreUnreachable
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
