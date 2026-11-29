# voicesort

Plugin [BetterDiscord](https://betterdiscord.app) qui affiche en haut de chaque dossier le serveur où il y a le plus de monde en vocal. En option, il fait de même pour les serveurs rangés hors dossiers.

Si tu ranges tes serveurs par thème (Jeux vidéo, Communautés, Amis…), tu vois tout de suite où ça parle, sans ouvrir chaque serveur.

## À quoi ça sert

- Dans chaque dossier, le serveur avec le plus de personnes connectées en vocal passe **en premier**.
- **Les autres serveurs ne bougent pas.** Ils restent dans l'ordre que tu as choisi.
- Le tri se met à jour **en direct** quand quelqu'un rejoint ou quitte un vocal.
- Option : faire la même chose pour les serveurs qui ne sont dans aucun dossier.

## Ton rangement ne change pas

Le plugin change **seulement l'affichage**. Il ne modifie ni tes dossiers ni l'ordre enregistré de tes serveurs, et il n'envoie rien à Discord.

Quand tu désactives le plugin, tu retrouves ton rangement d'origine, tout de suite et à l'identique.

## Installation

1. Installe [BetterDiscord](https://betterdiscord.app) si ce n'est pas déjà fait.
2. Télécharge [`VoiceSort.plugin.js`](VoiceSort.plugin.js).
3. Mets le fichier dans ton dossier de plugins :
   - **Windows** : `%appdata%\BetterDiscord\plugins`
   - **macOS** : `~/Library/Application Support/BetterDiscord/plugins`
   - **Linux** : `~/.config/BetterDiscord/plugins`
4. Dans Discord, active-le dans **Paramètres → BetterDiscord → Plugins**.

## Réglages

Clique sur l'engrenage du plugin pour les ouvrir.

| Réglage | Par défaut | Effet |
|---|---|---|
| Aussi en dehors des dossiers | Désactivé | Le serveur hors dossier qui a le plus de monde en vocal passe en tête de la liste, juste sous l'accueil et les messages privés. |
| Ignorer le salon AFK | Activé | Les personnes dans le salon AFK d'un serveur ne comptent pas. |

## Comment les personnes sont comptées

- Seules les personnes **connectées à un salon vocal** comptent. Le nombre total de membres du serveur n'entre pas en jeu.
- Seuls les salons vocaux **que tu peux voir** sont pris en compte. Les salons privés auxquels tu n'as pas accès sont ignorés.
- Un serveur où personne n'est en vocal ne remonte jamais.
- À nombre égal, c'est le serveur placé le plus haut dans ton ordre qui passe en premier.

## Limites connues

- **Glisser-déposer :** si tu déplaces un serveur pendant que le plugin est actif, il se place par rapport à ton ordre réel, pas par rapport à ce que tu vois. Pour réorganiser tes dossiers, désactive le plugin le temps de le faire.
- **Navigation au clavier :** les raccourcis (Ctrl+Alt+↑/↓) suivent ton ordre réel.
- **Très gros serveurs :** Discord n'envoie pas toujours tous les états vocaux. Le nombre de personnes peut alors être un peu sous-estimé.
- **Mises à jour de Discord :** si Discord change la structure de sa barre de serveurs, le tri peut cesser de s'afficher. Tes dossiers restent intacts dans tous les cas.
## Auteur
Sleek
