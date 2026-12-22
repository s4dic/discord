/**
 * @name VoiceSort
 * @author Sleek
 * @description Dans chaque dossier, affiche en haut le serveur où tu peux parler au plus de monde en vocal (non mutés, salons accessibles), sans bouger les autres. Option : faire pareil en dehors des dossiers. Affichage uniquement : ton rangement réel n'est jamais modifié.
 * @version 1.1.2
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
    sortAll: true,           // trier tous les serveurs avec du monde (sinon : seulement le premier)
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
        // Les gros serveurs chargent permissions/salons après coup : on réécoute ces stores
        // et on recalcule régulièrement (peu coûteux), sinon un comptage à 0 resterait figé.
        this.extraStores = [this.PermissionStore, this.ChannelStore, this.GuildStore].filter(Boolean);
        this.extraStores.forEach(st => st.addChangeListener(this.onChange));
        this.interval = setInterval(() => this.update(), 3000);
        window.VoiceSortDebug = () => this.debug();
        this.update();
    }

    stop() {
        this.VoiceStateStore?.removeChangeListener(this.onChange);
        this.SortedGuildStore?.removeChangeListener(this.onChange);
        this.extraStores?.forEach(st => st.removeChangeListener(this.onChange));
        this.extraStores = null;
        delete window.VoiceSortDebug;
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
        }, 400);
    }

    // États vocaux d'un serveur ; repli sur getAllVoiceStates() si getVoiceStates est vide/absent.
    voiceStatesOf(guildId) {
        let map = null;
        try { map = this.VoiceStateStore.getVoiceStates?.(guildId); } catch {}
        if (!map || !Object.keys(map).length) {
            try { map = this.VoiceStateStore.getAllVoiceStates?.()?.[guildId]; } catch {}
        }
        return Object.values(map || {});
    }

    // Nombre de personnes en vocal avec qui tu pourrais parler.
    countInVoice(guildId) {
        return this.voiceStats(guildId).n;
    }

    // n = gens avec qui tu peux parler ; total = tous les connectés (mutés ou non, hors AFK), sert de départage.
    voiceStats(guildId) {
        const states = this.voiceStatesOf(guildId);
        const afk = this.settings.ignoreAfk ? this.GuildStore?.getGuild(guildId)?.afkChannelId : null;
        const me = this.UserStore?.getCurrentUser()?.id;

        // Occupation de chaque salon (tout le monde, muté ou pas) pour savoir s'il est plein.
        const occupancy = new Map();
        for (const s of states) {
            if (s?.channelId) occupancy.set(s.channelId, (occupancy.get(s.channelId) || 0) + 1);
        }

        const reachable = new Map();
        let n = 0, total = 0, speak = 0;
        for (const s of states) {
            const cid = s?.channelId;
            if (!cid || cid === afk || s.userId === me) continue;
            total++;
            const muted = this.isMuted(s);
            if (this.settings.ignoreMuted && muted) continue;
            if (!reachable.has(cid)) reachable.set(cid, this.canReach(cid, occupancy.get(cid), states, me));
            if (reachable.get(cid)) { n++; if (!muted) speak++; }
        }
        return { n, total, speak };
    }

    // Muté (par lui-même ou par le serveur), sourd, ou spectateur muet d'une scène.
    isMuted(s) {
        return !!(s.selfMute || s.mute || s.selfDeaf || s.deaf || s.suppress);
    }

    // Un salon compte si tu peux le voir et, si l'option est active, le rejoindre.
    canReach(channelId, occupants, states, me) {
        const channel = this.ChannelStore?.getChannel(channelId);
        // Salon pas encore chargé (gros serveur) : on le compte plutôt que d'écarter tout le serveur.
        if (!channel) return true;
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

    // Serveurs avec au moins 1 personne, du plus peuplé au moins peuplé (égalité : ton ordre).
    // Mode « seulement le premier » : liste réduite au plus peuplé.
    rankedGuilds(guildIds) {
        const ranked = guildIds
            .map((id, i) => ({ id, i, ...this.voiceStats(id) }))
            .filter(g => g.n > 0)
            // Plus de démutés joignables d'abord, puis plus de gens comptés ; à égalité, plus de monde connecté ; puis ton ordre.
            .sort((a, b) => b.speak - a.speak || b.n - a.n || b.total - a.total || a.i - b.i)
            .map(g => g.id);
        return this.settings.sortAll ? ranked : ranked.slice(0, 1);
    }

    // Règles CSS : le 1er du classement reçoit l'ordre le plus bas, le dernier -1.
    orderRules(prefix, ranked) {
        return ranked.map((id, i) => `${prefix} > :has(${guildSel(id)}) { order: ${i - ranked.length}; }`);
    }

    update() {
        const entries = this.SortedGuildStore.getGuildFolders?.() || [];
        const rules = [];

        // Dans chaque dossier : seul le premier remonte, les autres gardent leur place.
        for (const f of entries) {
            if (f.folderId == null || !(f.guildIds?.length > 1)) continue;
            rules.push(...this.orderRules(FOLDER_CONTAINER, this.rankedGuilds(f.guildIds)));
        }
        if (rules.length) rules.unshift(`${FOLDER_CONTAINER} { display: flex !important; flex-direction: column !important; }`);

        // Hors dossiers (option) : le serveur seul le plus peuplé passe avant le premier serveur/dossier.
        this.rootTop = null;
        if (this.settings.outsideFolders) {
            const rootGuilds = entries.filter(f => f.folderId == null).flatMap(f => f.guildIds || []);
            const ranked = this.rankedGuilds(rootGuilds);
            if (ranked.length) {
                this.rootTop = ranked[0];
                const r = `[${ROOT_ATTR}]`;
                rules.push(
                    `${r} { display: flex !important; flex-direction: column !important; }`,
                    // Ce qui est avant la liste (accueil, MP, séparateur) reste avant.
                    `${r} > * { order: -1000; }`,
                    `${r} > [${ANCHOR_ATTR}], ${r} > [${ANCHOR_ATTR}] ~ * { order: 0; }`,
                    ...this.orderRules(r, ranked)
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

    // Console Discord (Ctrl+Maj+I) : VoiceSortDebug() affiche le comptage par serveur et par dossier.
    debug() {
        const entries = this.SortedGuildStore.getGuildFolders?.() || [];
        const rows = [];
        for (const f of entries) {
            for (const id of f.guildIds || []) {
                const states = this.voiceStatesOf(id);
                rows.push({
                    dossier: f.folderId ?? "(racine)",
                    serveur: this.GuildStore?.getGuild(id)?.name || id,
                    membres: this.GuildStore?.getGuild(id)?.memberCount,
                    etatsVocaux: states.length,
                    compte: this.countInVoice(id),
                    dansDOM: !!document.querySelector(guildSel(id))
                });
            }
        }
        console.table(rows);
        console.log("[VoiceSort] CSS :", this.lastCss);
        return rows;
    }

    getSettingsPanel() {
        return UI.buildSettingsPanel({
            settings: [
                {
                    type: "switch",
                    id: "sortAll",
                    name: "Trier tous les serveurs avec du monde",
                    note: "Classe tous les serveurs ayant du monde en vocal, du plus peuplé au moins peuplé. Désactivé : seul le plus peuplé remonte.",
                    value: this.settings.sortAll
                },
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
