# Les blocs d'Orbite : le contrat

Un bloc est un dossier `blocs/<nom>/`. On ajoute un bloc en ajoutant un dossier : le cœur ne connaît aucun bloc en particulier.
Le bloc `blocs/exemple/` est la preuve vivante de ce contrat (éteint par défaut ; voir « Allumer, éteindre »).

```
blocs/<nom>/
  bloc.json              # la fiche (obligatoire)
  server/index.ts        # partie serveur (facultative) : export function register(ctx)
  server/test/*.test.ts  # tests serveur, lancés par `npm test -w server`
  web/index.tsx          # partie écran (facultative) : export default defineBloc({...})
  web/test/*.test.tsx    # tests web, lancés par `npm test -w web`
```

`<nom>` : minuscules, chiffres et tirets, commence par une lettre (`/^[a-z][a-z0-9-]{0,30}$/`), identique au nom du dossier.
Le nom `core` est réservé au cœur (sujets `core:atoi`, `core:blocs`, `core:host`) : un dossier `blocs/core` passe en `error`.

## 1. La fiche : `bloc.json`

```json
{ "name": "docker", "title": "Docker", "icon": "box", "order": 20 }
```

| Champ | Type | Rôle |
|---|---|---|
| `name` | string | = nom du dossier |
| `title` | string | titre affiché (fenêtre, erreurs) |
| `icon` | string | une icône du kit : `term spark plus search check send file home back chev box note bell sun x alert clock folder image film music down up star grid list grip wide trash pen undo play restart flag agenda journal mic stop` |
| `order` | number? | tri (défaut 100), puis par nom |
| `enabled` | boolean? | `false` = éteint par défaut (la config peut l'allumer) |

### Allumer, éteindre, régler

Dans `~/.config/orbite/config.json` (hors du dépôt, jamais versionné) :

```json
{
  "allowedUsers": ["…compte Tailscale…"],
  "port": 7710,
  "blocs": {
    "exemple": { "enabled": true, "intervalle": 1000 },
    "docker": { "enabled": false }
  }
}
```

`config.blocs[<nom>]` arrive tel quel dans `ctx.blocConfig` (avec `enabled`). Un bloc éteint n'est pas chargé et sa carte disparaît.

## 2. Partie serveur : `server/index.ts`

```ts
import type { BlocContext } from '../../../server/src/types.ts'

export function register(ctx: BlocContext): void | Promise<void> {
  // …
}
```

`register` est appelé une fois au démarrage, **après** l'accès Tailscale et le WebSocket (Ruling 1).
S'il lance une erreur, le bloc passe en `error` (visible sur la Maison et dans `GET /api/blocs`), et ce qu'il avait
déjà enregistré (sujets, actions, éléments « À toi ») est retiré. Les autres blocs chargent quand même.

### Le contexte `ctx` (signatures exactes : `server/src/types.ts`)

```ts
type BlocContext = {
  name: string
  hub: {
    publish(topic: string, data: unknown): void            // n'envoie que si la donnée a changé (comparaison JSON)
    provide(prefix: string, snapshot: (topic: string) => unknown | Promise<unknown>): void
    onAction(prefix: string, action: string, fn: (data: any, topic: string, user: string) => unknown | Promise<unknown>): void
    watched(prefix: string): number                        // abonnements actifs : ne sonder que si quelqu'un regarde
  }
  app: FastifyInstance                                     // routes HTTP /api/b/<nom>/…, WebSocket /b/<nom>/…
  config: OrbiteConfig
  blocConfig: { enabled?: boolean } & Record<string, unknown>   // config.blocs[<nom>] ?? {}
  dataDir: string                                          // ~/.local/share/orbite/<nom>, déjà créé
  run(cmd: string, args: string[], opts?: { cwd?; env?; timeout?; maxBuffer?; input?; killGroup? }): Promise<{ stdout: string; stderr: string; code: number }>
  atoi: { set(key: string, item: AToiItem | null): void }
  events: EventEmitter                                     // partagé par tous les blocs
  notify(n: { title: string; body: string; href?: string; tag?: string }): void
  log(msg: string): void
  fetch: typeof fetch                                      // pour parler HTTP (ex. Immich en local) ; simulable en test
  now(): number                                            // l'horloge (Date.now) ; simulable en test
}

type AToiItem = {
  title: string                             // le problème, avec un nom que l’utilisateur reconnaît
  detail?: string                           // c'est quoi, en mots simples
  faire?: string                            // quoi faire (« À faire : … »)
  severity: 'ask' | 'fault' | 'caution'     // ask = l’utilisateur doit répondre (corail) · fault = planté (rouge) · caution = à surveiller (jaune)
  href?: string                             // lien interne, ex. '#/s/claude/claude-crm' → bouton « Ouvrir »
  actions?: Array<
    | { label: string; topic: string; action: string; data?: unknown; confirm?: string; primary?: boolean; ghost?: boolean } // envoie une action
    | { label: string; href: string; primary?: boolean; ghost?: boolean }                                                  // ouvre une page (#/…)
  >
  notify?: boolean                          // false : pas de notification du cœur (voir plus bas)
}
```

Détails qui comptent :

- **`hub.publish` / `provide` / `onAction` refusent tout sujet hors du préfixe du bloc** : les sujets sont `<nom>:…`,
  les actions utilisent le topic `<nom>` (ou `<nom>:…`). Un autre préfixe lance une erreur (le bloc passe en `error`).
- **Un préfixe s'arrête au « : »** : `provide('ex')` ou `onAction('ex', …)` couvre `ex` et `ex:…`, jamais `exemple:…`
  (les blocs `claude` et `claude-crm`, ou `docker` et `docker-logs`, ne se voient pas). `docker:` et `docker` sont équivalents.
- **Abonnés déjà branchés** : quand un nouvel abonné reçoit de `provide` une valeur différente de la dernière publiée,
  le cœur la publie aussi à tous les abonnés du sujet. Un fournisseur peut donc lire l'état en direct sans risque.
- **`provide(prefix, fn)`** : le premier message reçu après un abonnement est `fn(topic)`. Le préfixe le plus long gagne
  (`docker:` et `docker:logs:` peuvent coexister). Sans fournisseur, l'abonné reçoit la dernière valeur publiée.
- **`onAction`** : ce que `fn` renvoie part au client (`{ok:true,data}`) ; une erreur lancée part avec son message
  (`{ok:false,error}`) et s'affiche telle quelle sous le bouton. Écris les messages en français, pour l’utilisateur.
- **`run`** : `execFile`, **jamais de shell**. Les arguments sont un tableau de chaînes (sinon rejet). Un code de sortie
  non nul est renvoyé dans `code` (pas d'erreur) ; un programme introuvable, un délai dépassé (30 s par défaut,
  « délai dépassé ») ou une sortie plus grosse que `maxBuffer` (16 Mo par défaut, « sortie trop grosse »,
  `code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'`) rejettent. L'erreur garde `stdout`/`stderr` déjà reçus.
  `killGroup: true` : le programme démarre dans son propre groupe de processus ; au délai, **tout** le groupe est tué
  (ses enfants aussi : plus besoin de `timeout(1)`).
- **`atoi.set(key, item)`** : le cœur agrège les éléments de tous les blocs sous l'id `<nom>:<key>`, les trie
  (ask, fault, caution, puis le plus ancien) et publie la liste sur **`core:atoi`**. `null` retire l'élément.
  Mettre à jour un élément garde sa date de début (`since`). Un seul bouton `primary` (corail) par élément.
- **« À toi » = l’utilisateur a quelque chose à faire**. Pas de geste possible = pas d'élément. `detail` dit
  c'est quoi, `faire` dit le geste, sans jargon (code de sortie, session tmux, conteneur). Nom simple d'un programme :
  `programme()` de `server/src/partage/quoi.ts`. Deux éléments au même titre n'en font qu'un. « Cacher 7 jours » est ajouté
  par le cœur (sauf `ask` et `cachable: false`) ; un problème réglé puis revenu se remontre.
- **Boutons** : le premier est plein, les suivants discrets (`ghost`), sauf si l'action dit `ghost` elle-même.
  Une action `{ label, href }` ouvre une page d'Orbite (`#/…`, jamais une adresse extérieure) sans passer par le
  serveur, p. ex. `{ label: 'Planifier', href: '#/s/calendrier/nouvelle' }`. « Ouvrir » (le `href` de l'élément)
  s'ajoute en dernier, sauf si un bouton mène déjà à la même page.
- **Notification automatique** : à l'apparition de chaque élément **ask** ou **fault** (jamais caution), le cœur émet
  `'notify'` `{ title, body: detail, href, tag: 'atoi:<id>' }`. Un élément qui disparaît puis revient en moins de
  15 minutes (redémarrage, bloc qui republie) ne sonne pas deux fois (mémoire sur disque,
  `~/.local/share/orbite/core/atoi-vus.json`). Si ton bloc envoie déjà sa propre notification (texte plus précis),
  mets `notify: false` sur l'élément pour ne pas sonner deux fois.
- **`confirm`** sur une action : la page demande la confirmation **dans la page** avant d'agir. Obligatoire pour ce qui
  arrête, supprime ou redémarre.
- **`notify(n)`** émet `'notify'` sur `ctx.events` ; le bloc **`notifications`** l'envoie en Web Push à tous les
  appareils abonnés (une seule clé VAPID et une seule liste d'abonnements, les siennes : `/api/b/notifications/*` ;
  le cœur n'a plus de Web Push à lui). Un bloc n'envoie jamais de push lui-même : il appelle `notify`.
  Apple exige un `subject` VAPID valide (`mailto:` ou `https:`) : mets-le dans la config, **jamais dans le dépôt**,
  `"blocs": { "notifications": { "subject": "mailto:…" } }` (ou `"push": { "subject": "…" }` pour tout Orbite).
  Le défaut `https://orbite.invalid` risque d'être refusé par `web.push.apple.com`.
  `href` est ouvert au toucher (toujours une page d'Orbite). `tag` remplace une notification précédente du même tag.
- **Nettoyage** : `ctx.app.addHook('onClose', async () => clearInterval(timer))` ; mets `timer.unref()`.
- **Routes** : HTTP sous `/api/b/<nom>/…`, WebSocket (`{ websocket: true }`) sous `/b/<nom>/…`. L'accès Tailscale et le
  contrôle d'origine s'appliquent déjà à tout ; `req.orbiteUser` donne le compte. Le Service Worker ne met jamais
  `/api/*`, `/b/*` ni `/ws` en cache.
- **Sécurité** : jamais de `sudo`, jamais de chaîne de shell, aucun secret dans le dépôt (lis-les dans `blocConfig`).

### Exemple minimal (serveur)

```ts
import type { BlocContext } from '../../../server/src/types.ts'

export function register(ctx: BlocContext) {
  let n = Number(ctx.blocConfig.depart ?? 0)
  ctx.hub.provide('exemple:compteur', () => ({ n }))
  const timer = setInterval(() => ctx.hub.publish('exemple:compteur', { n: ++n }), 1000)
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))

  ctx.hub.onAction('exemple', 'reset', async () => {
    n = 0
    ctx.hub.publish('exemple:compteur', { n })
    return { n }
  })
  ctx.hub.onAction('exemple', 'signaler', async () => {
    ctx.atoi.set('demo', {
      title: 'Le compteur veut ton attention',
      severity: 'ask',
      actions: [{ label: 'Effacer', topic: 'exemple', action: 'effacer', primary: true }],
    })
    ctx.notify({ title: 'Exemple', body: 'Le compteur veut ton attention.', href: '#/' })
  })
  ctx.hub.onAction('exemple', 'effacer', async () => ctx.atoi.set('demo', null))
  ctx.app.get('/api/b/exemple/compteur', async () => ({ n }))
}
```

## 3. Le hub (protocole sur `/ws`)

Un seul WebSocket par appareil, JSON :

| Sens | Message |
|---|---|
| client → serveur | `{t:'sub', topic}` · `{t:'unsub', topic}` · `{t:'act', id, topic, action, data}` · `{t:'ping'}` |
| serveur → client | `{t:'msg', topic, data}` (le premier après `sub` = l'instantané) · `{t:'res', id, ok:true, data}` · `{t:'res', id, ok:false, error}` · `{t:'pong'}` |

Sujets du cœur : `core:atoi` (liste `AToiEntry[]` = `AToiItem & {id, bloc, since}`), `core:blocs` (état des blocs,
comme `GET /api/blocs`), `core:host` (`{name, bootAt, dev}`), `core:maison` (rangement de la Maison).

## 4. Partie écran : `web/index.tsx`

```tsx
import { defineBloc, Pane, useTopic, ActButton } from '@orbite/core'

function Card() {
  const c = useTopic<{ n: number }>('exemple:compteur')
  return (
    <Pane title="Exemple" aside="compteur en direct">
      <span className="big">{c?.n ?? '…'}</span>
      <div className="btns">
        <ActButton topic="exemple" action="signaler" primary>Me le signaler</ActButton>
        <ActButton topic="exemple" action="reset" confirm="Remettre le compteur à zéro ?" ghost>Remettre à zéro</ActButton>
      </div>
    </Pane>
  )
}

export default defineBloc({ name: 'exemple', title: 'Exemple', icon: 'spark', place: 'serveur', Card })
```

`defineBloc` (signatures : `web/src/core/blocs.ts`) :

```ts
defineBloc({
  name: string, title: string, icon?: string,
  place?: 'encours' | 'serveur' | 'bas' | 'cote',   // défaut 'bas'
  order?: number,
  Card?: React.FC,                                   // la carte sur la Maison
  Full?: React.FC<{ id: string }>,                   // la vue pleine page (exige sessionKind ou tab)
  sessionKind?: string,                              // #/s/<sessionKind>/<id> rend Full avec cet id
  tab?: { label: string; icon: string; plus?: true }, // onglet du bas sur téléphone → #/t/<name> (Full avec id '', sinon Card) ;
                                                     // plus de 4 onglets : 3 restent, les autres (d'abord ceux avec `plus`) vont sous « Plus »
  commands?: Array<{ label: string; run: () => unknown; hint?: string }>,   // palette ⌘K ; un texte renvoyé s'affiche
  dynamicCommands?: () => Array<{ label, run, hint? }>,  // palette ⌘K, relues à CHAQUE ouverture (ex. une par session)
  commandTopics?: string[],                          // sujets lus par dynamicCommands, suivis tant que la palette est ouverte
  sessionTitle?: (id: string) => string,             // titre de la barre de session (sinon l'id brut)
  immersive?: boolean,                               // téléphone : une session plein écran, sans onglets en bas (terminal)
  Barre?: React.FC,                                  // une bande sous la barre du haut, sur toutes les pages (sessions ouvertes)
  Pied?: React.FC,                                   // une bande au bas de toutes les pages (mini-lecteur de musique) ; null quand elle est vide
  Haut?: React.FC,                                   // un bouton dans la barre du haut, sur toutes les pages (assistant)
  assistant?: Assistant,                             // ce que l'assistant peut faire et savoir avec ce bloc (voir plus bas)
  maison?: boolean,                                  // false : carte cachée au départ (onglet, session, palette restent)
  colonne?: 1 | 2 | 3, large?: boolean, hauteur?: 1 | 2 | 3 | 4, // place de départ sur la Maison (l’utilisateur déplace ensuite)
})
```

- **Palette** : `run` peut renvoyer un texte (affiché en bas de l'écran) ; s'il ne renvoie rien, la palette se ferme
  simplement. Une commande qui navigue s'écrit donc `run: () => navigate('#/s/notes/x')` (`navigate` ne renvoie rien).
- **Commandes dynamiques** : `commands` est figé à la définition du bloc. Pour des commandes qui suivent l'état
  (« Ouvrir crm-dev », une par session), déclare `dynamicCommands: () => BlocCommand[]` : le cœur l'appelle à chaque
  ouverture de la palette et ajoute le résultat après `commands`. Lis l'état avec `getLink().peek('<sujet>')` et
  déclare ces sujets dans `commandTopics` : la palette s'y abonne tant qu'elle est ouverte (ils ont donc une valeur
  même depuis une session plein écran où rien d'autre ne les suit) et relit les commandes à chaque nouvelle valeur.
  Une erreur lancée par `dynamicCommands` est ignorée (la palette garde les commandes des autres blocs). Exemples : le bloc terminal offre « Ouvrir <nom> » pour chaque session tmux
  qui n'est pas à Claude, le bloc claude « Ouvrir <session> » pour chaque session Claude (celle qui attend en premier).
- **Titre et état de la barre de session** : dans `Full`, `useSessionTitle(titre)` remplace l'id dans la barre
  (p. ex. le titre d'une note) ; `<SessionStatus>…</SessionStatus>` pose une petite pastille d'état à droite du titre
  (p. ex. `<span className="pill calm">réfléchit</span>`). Les deux s'effacent quand la vue se ferme.
- **Liens vers les autres blocs** (sessions) : `sessionHref(kind, id)` avec `term` (session tmux, id = nom),
  `claude` (session Claude = nom de la session tmux), `docker` (projet Compose **ou** conteneur), `notes` (id de note),
  `permanentes`, `cinema` (`accueil`, `cat/<catégorie>`, `film/<n° TMDB>`, `serie/<n° TMDB>`), `serveur` (`charge`), `sauvegardes`, `souvenirs`, `calendrier` (`nouvelle` = formulaire de nouvelle
  tâche), `agenda` (`jour`, `semaine` ou `mois`, avec `~2026-12-22` pour une date), `journal` (`dernier`, `archives` ou la date d’un numéro). Onglets : `#/t/<nom du bloc>`.
- **Lire le sujet d'un autre bloc** à l'écran (`useTopic('docker:etat')`) est permis, en lecture seule ; le bloc peut
  être éteint (valeur `undefined`) : affiche alors simplement moins de choses.
- **CSS** : un bloc peut importer sa feuille (`import './x.css'`), avec seulement les jetons du thème (le test de
  contrat vérifie aussi les `.css` des blocs). Préfixe tes classes du nom du bloc.

Les blocs sont découverts par `import.meta.glob('blocs/*/web/index.tsx')`. Une carte n'apparaît que si le serveur dit
le bloc `ok` (sujet `core:blocs`) ; un bloc en erreur est montré en erreur ; une carte qui plante à l'affichage est
isolée (les autres restent).

### Les places sur la Maison

L’utilisateur range lui-même les blocs (déplacer, élargir, cacher) : un bloc ne donne que son **départ**. La grille
(`web/src/shell/Grille.tsx`, calculs dans `rangement.ts`) a 3 colonnes sur ordinateur, 2 sous 1100 px, 1 sous 760 px ;
chaque bloc a une **taille standard** et se pose au premier endroit libre de sa colonne. Le rangement est gardé par le serveur
(sujet et action `core:maison`, `server/src/maison.ts`), un par nombre de colonnes ; la liste des cachés est commune.

- `colonne: 1 | 2 | 3` et `large: true` (deux colonnes) dans `defineBloc` ; sans `colonne`, `bas` va à gauche, `serveur`
  et `cote` à droite.
- **Tailles standard** : 1 ou 2 colonnes de large, et 4 hauteurs : `hauteur: 1` Petit (184 px),
  `2` Moyen (384 px, sans précision), `3` Grand (584 px), `4` Géant (784 px). Un Moyen = deux Petits et l'écart : tout
  s'emboîte (`emboiter` dans `rangement.ts`, bouton « Tout emboîter »). L’utilisateur change la taille dans « Réarranger ».
  La carte remplit sa case ; ce qui dépasse défile sous la barre de titre. Vise un contenu qui tient sans défiler.
  Pour s'adapter : `.casier[data-h="1"] .ma-classe { … }` (aussi `data-w`), et `flex: 1 1 0; min-height: 0` pour une image qui remplit.
- `maison: false` : la carte est cachée au départ, l’utilisateur peut l'ajouter avec « Réarranger ».
- Un clic sur la barre de titre ouvre le bloc : le lien `action.href` de la `Pane`, sinon son onglet (`tab`).
- Deux doigts sur le trackpad = retour (`web/src/shell/trackpad.ts`) ; une vue qui veut ce geste fait `preventDefault` sur `wheel`.
- Une carte se prend par la barre de titre de sa `Pane`. Sa largeur varie (de 340 à 1000 px environ) : elle doit s'y adapter.

- `encours` : la carte est posée **dans** la fenêtre « En cours » : n'y mets pas de `Pane`, utilise `Tile` (une tuile
  par session, `needs` = corail quand elle attend l’utilisateur) et, au besoin, une `div className="running"` (grille 2 colonnes).
- `serveur`, `bas`, `cote` : la carte fait sa propre fenêtre avec `Pane`.
- Téléphone (< 760 px) : tout s'empile (À toi, En cours, serveur, bas, côté) ; onglets en bas : Maison, les blocs qui
  déclarent `tab`, Chercher. Aujourd'hui : À toi, En cours (claude, terminal, permanentes), Serveur, Prochaines 12 h
  (calendrier), Souvenirs, Notes ; onglets Maison, Sessions, Docker, Notes, Chercher. Avant d'ajouter une carte ou un
  onglet, demande-toi si la Maison en a besoin (`maison: false`).

Session pleine page (`#/s/<kind>/<id>`) : le cœur dessine la barre (« ← Maison », petite horloge, titre
(`useSessionTitle`, `sessionTitle(id)` ou l'id), pastille d'état, badge « N autres choses à toi ») ; `Full` occupe le
reste : `.sess` tient **exactement** dans l'écran (rien ne fait défiler la page). Une vue longue défile dans `.sess` ;
une vue à colonnes prend `height: 100%` et fait défiler chaque colonne (`overflow: auto; min-height: 0`).
Sur un appareil neuf, avant de savoir quels blocs sont allumés, la session affiche « Chargement… ». Échap revient à la Maison, sauf
si la touche part d'un champ ou d'un élément marqué `data-keep-esc` (ex. un terminal).
Palette : ⌘K partout ; Ctrl+K seulement hors Mac et jamais depuis un élément `data-keep-esc` (Ctrl+K reste au terminal).

### `@orbite/core` : ce qu'un bloc a le droit d'utiliser

| Export | Rôle |
|---|---|
| `defineBloc` | déclare le bloc |
| `useTopic<T>(topic)` | dernière valeur du sujet, en direct (`undefined` avant le premier message) |
| `useAct()` | `act(topic, action, data?) → Promise` (rejet avec le message d'erreur du serveur, ou « déconnecté ») |
| `useLinkStatus()` | `'online' \| 'reconnecting'` |
| `getLink()` | le lien (hors composant, ex. dans `commands`) |
| `navigate(hash)`, `sessionHref(kind, id)`, `useRoute()` | navigation par le hash |
| `usePhase()`, `setFrozenPhase(p \| null)` | moment de la journée (`aube matin midi aprem crepuscule soir nuit`) |
| `quebecNow()`, `formatHour(ms, { seconds? })`, `formatSpan(ms)`, `greeting(h)`, `capitalize`, `TZ` | heures **du Québec** (America/Toronto) ; `formatHour(ms, { seconds: true })` → « 14:05:09 » |
| `Pane` | fenêtre Mac rayée : `title`, `aside?`, `action?: {label, href? \| onClick?}`, `tone?: 'bad'`, `flush?` (téléphone : si `action`, l'`aside` se cache) |
| `Row` | ligne : `title`, `sub?`, `icon?`, `dot?`, `tone?: 'flag'\|'bad'`, `onClick?`/`href?`, `right?`, `expanded?` (aria-expanded, chevron tourné), `attrs?` (`title`, `data-*`, `aria-*`), `className?` |
| `Tile` | tuile de session : `title`, `icon?`, `meta?`, `status?`, `needs?`, `onClick?`, enfants (`<pre>`) |
| `Btn` | bouton : `primary` (corail, seulement l'action attendue), `ghost`, `danger`, `icon` |
| `ActButton` | bouton qui envoie une action (`topic`, `action`, `data?`, `confirm?`) et affiche l'erreur |
| `ConfirmButton` | confirmation dans la page : `confirm`, `onConfirm`, `yes?` (le focus va sur « Annuler », puis revient au bouton ; un Entrée répété ne confirme jamais) |
| `Dot` (`ok bad warn flag idle`), `Chip`, `EmptyState`, `Icon` | petits éléments |
| `Meter pct tone?` | jauge remplie d'eau ; `tone: 'bad'` (rouge, ex. disque presque plein) ou `'warn'` (jaune) |
| `Tide load cap onsetIndex? max? hot? label width? height?` | marée (ex. charge 24 h, ligne des 12 cœurs, bouée à « maintenant ») ; `width`/`height` en pixels du dessin (défaut 120×34 ; plus grand = plus fin) |
| `useSessionTitle(t)`, `SessionStatus` | titre et pastille d'état de la barre de session (voir plus haut) |
| `Waves`, `Thinking`, `Porthole size` | vagues, personnages qui traversent pendant que ça réfléchit (`core/traversees.ts`), horloge hublot |
| `dur(ms)`, `stateText(state, cwd?, agents?)`, `askWords(state, cwd?)` | les mots de l’état d’une session Claude (`agents` = `SessionSummary.agents`, ses sous-agents au travail) |
| `NewSession kind onClose` | formulaire « Nouveau Claude » / « Terminal » (action du bloc terminal) |
| types `SessionSummary`, `LiveState`, `TermSession` | ce que publient `claude:sessions` et `terminal:sessions` |
| `Markdown text` (de `@orbite/core/Markdown.tsx`) | le texte de Claude mis en page : tableaux, code, Mermaid, graphiques |
| `PixelCanvas draw width? height scale?`, `useCanvasLoop`, `readTokens`, `px`, `dither`, `draw*` | dessins en pixels maison |

Classes CSS utiles (déjà stylées) : `big` (grand chiffre en police pixel ; `big warn`), `btns` (rangée de boutons),
`facts` (grille clé / jauge / valeur : `k`, `v`, `v bad`), `running` (grille de tuiles), `perms` + `chip`, `rows`, `sec`,
`elev` (grand chiffre + `.u` unité + `.hint` pleine largeur, `.hint.warn`), `axis` (étiquettes sous une marée),
`pill` / `pill calm` (pastille d'état).
Kit en pixels : `canvas.tide` (classe par défaut de `Tide` : pleine largeur, 112 px ; 82 px sous 760 px) ;
`.think` (boîte pointillée « Claude réfléchit » : `<div className="think"><Thinking /><div className="tx"><b>…</b><span>…</span></div></div>`,
le canevas y prend 216×42) ; `canvas.thinkc` (classe par défaut de `Thinking` hors `.think`) ; `canvas.mini`
(petite traversée dans une tuile `.run` : 168×24, 120×18 sur téléphone, p. ex. `<Thinking className="mini" />`).

### Un bloc n'importe jamais un autre bloc (vérifié par `web/src/test/contract.test.ts`)

Ce que deux blocs utilisent va dans le cœur : `web/src/core/` pour l'écran, `server/src/partage/` pour le serveur
(`claude.ts` : volets tmux où tourne Claude ; `fichiers.ts` : noms de fichiers sûrs ; `sessions.ts` : types communs ; `ia.ts` : `claude -p` pour un travail de fond).
Pour se parler, deux blocs passent par les sujets (`useTopic`), les actions ou `ctx.events`.
Pour montrer un composant d'un autre bloc : `offrirOutils` / `outil` (`web/src/core/pont.ts` ; `undefined` si ce bloc manque).
`donner(session, fichiers)` joint des fichiers du serveur au prochain message d'une conversation Claude.

### Tâches planifiées en mots simples

Chaque tâche de la crontab a un nom et une explication dans `blocs/calendrier/server/quoi.ts`. Tu ajoutes une tâche au serveur ?
Ajoute sa ligne là, après avoir lu ce que le script fait vraiment.

### Parler à Orbite : ce qu'un bloc offre à l'assistant

Le bloc `assistant` (bouton micro en haut, ⌘J) ne connaît aucun bloc : il lit `assistant` dans chaque `defineBloc`
(types : `web/src/core/assistant.ts` ; exemples : `blocs/notes/web/ordres.ts`, `blocs/musique/web/ordres.ts`).

- `ordres` : `{ nom: 'notes_creer', quoi, champs?, confirmer?, ouvre?, faire }`. `quoi` et `champs` sont lus par Claude ;
  `faire(champs)` tourne dans la page et rend la phrase à montrer, ou lance une erreur lisible. Vérifie toujours les champs.
- `confirmer(champs)` rend une question : rien ne part avant « Oui ». Obligatoire pour ce qui envoie, arrête ou supprime.
- `contexte()` : ce que Claude doit savoir (court ; ces données partent à Claude à chaque demande). `lireSujet(topic)` lit un
  sujet une fois ; `trouver(liste, nom, dit)` retrouve un nom mal dicté.
- Nouvelle conversation Claude avec une demande : action `projets` `ouvrir` `{id, texte?}` ; par `terminal:ouvrir`, le champ `premier` (jamais gardé).
- `mots()` : des noms propres pour la dictée. `geste()` : appelé pendant le toucher (droit de jouer du son plus tard).
- `outil('Micro')` : un bouton de dictée à poser dans une boîte de texte. `surMicro(f)` : le micro s'ouvre ou se ferme.
- La dictée tourne sur le serveur (Whisper, `scripts/voix.sh` l'installe) ; le son est effacé aussitôt lu.

### Contrat de style (vérifié par `web/src/test/contract.test.ts`)

- **Aucune couleur en dur** dans un bloc (ni `#hex`, ni `rgb()`, ni `hsl()`) : seulement les jetons
  `--ground --panel --raised --line --line-2 --ink --ink-2 --ink-3 --flag --flag-ink --fault --caution --calm --deep --mid --light --foam --sky --sky-2 --night --sun --rim --rim-2 --stripe --hero`
  (et les voiles dérivés `--flag-wash --calm-wash --fault-wash`). Pas de police à soi (`--f`, `--fd`).
- **Une seule couleur d'action : `--flag` (corail)**, réservée à ce qui demande l’utilisateur. Rouge (`--fault`) = planté ;
  jaune (`--caution`) = à surveiller ; ce qui va bien reste calme.
- Animations en pixels par `PixelCanvas` / `useCanvasLoop` : 12 images/s au plus, figées si `prefers-reduced-motion`.
- Heures toujours à l'heure du Québec ; textes en français québécois, au tutoiement.

## 5. Tester un bloc

### Serveur (`blocs/<nom>/server/test/*.test.ts`)

```ts
import { afterEach, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'

let t: TestContext
afterEach(() => t?.close())

it('publie un compteur et répond aux actions', async () => {
  t = makeTestContext('exemple', {
    blocConfig: { intervalle: 10 },
    run: async (cmd, args) => ({ stdout: 'faux', stderr: '', code: 0 }),   // binaire simulé : jamais le vrai docker/tmux/crontab
  })
  await register(t.ctx)
  const c = t.client()
  c.sub('exemple:compteur')
  await tick(30)
  expect(c.value('exemple:compteur').n).toBeGreaterThan(0)
  expect(await c.act('exemple', 'reset')).toEqual({ n: 0 })
  expect(t.atoi()).toEqual([])           // éléments « À toi » du bloc
  expect(t.notices).toEqual([])          // notifications émises
  expect((await t.app.inject({ url: '/api/b/exemple/compteur' })).statusCode).toBe(200)
})
```

`makeTestContext(name, { blocConfig?, run?, config?, websocket?, fetch?, now? })` donne un vrai hub, un vrai Fastify, un
`dataDir` temporaire, un `run` qui **refuse** tout tant que tu ne le simules pas.
`websocket: true` enregistre `@fastify/websocket` comme le vrai cœur : `await t.ready` **avant** `register(t.ctx)`
(sinon tes routes `{ websocket: true }` ne sont pas branchées). `fetch` et `now` remplacent `ctx.fetch` / `ctx.now`.
Le test ne simule pas la notification automatique des éléments « À toi » (c'est le cœur) : `t.notices` ne contient que
tes `ctx.notify`. Les actions destructrices se testent toujours avec un faux
(binaire injecté par `run`, socket simulé) : jamais sur un vrai conteneur, une vraie crontab ou une session tmux de l’utilisateur.
Une session tmux de test doit avoir le préfixe `orbite-test-` et être supprimée à la fin.

### Web (`blocs/<nom>/web/test/*.test.tsx`)

```tsx
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc from '../index.tsx'

let link: FakeLink
beforeEach(() => setLink((link = new FakeLink())))
afterEach(() => { cleanup(); setLink(null) })

it('affiche le compteur et envoie reset', async () => {
  const Card = bloc.Card!
  render(<Card />)
  act(() => link.emit('exemple:compteur', { n: 3 }))      // simule le serveur
  expect(screen.getByText('3')).toBeTruthy()
  link.respond = (topic, action) => ({ n: 0 })             // réponse du faux serveur (lancer = échec)
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Me le signaler' })))
  expect(link.acts).toEqual([{ topic: 'exemple', action: 'signaler', data: undefined }])
})
```

jsdom n'a pas de canevas : les dessins en pixels ne dessinent rien en test (sans planter).

### Lancer les tests

En local (Mac) : `npm test` (server puis web), `npm run typecheck`, `npm run build`. Un `npm run build` pendant qu'Orbite
tourne est servi tout de suite (le dossier `web/dist` est relu à chaque requête ; un fichier absent est un 404, jamais
`index.html`).

Captures d'écran sans interface (Chrome) : `node scripts/capture.mjs <url> <fichier.png> [largeur] [hauteur]` attend que
la page ait reçu ses données par le WebSocket avant de prendre l'image (`chrome --headless --screenshot` la prend trop tôt).

Les tests du terminal et de Docker demandent Linux et tmux ; ils utilisent leur propre serveur tmux, jamais le tien.

Dépendances : celles du serveur d'un bloc vont dans `server/package.json` (ex. `@homebridge/node-pty-prebuilt-multiarch`
pour le terminal, binaires précompilés), celles de l'écran dans `web/package.json` (ex. `@xterm/xterm`) — Ruling 2.

## 6. Installer et mettre à jour

`./install.sh` : `npm ci`, crée `~/.config/orbite/config.json` s'il manque (`allowedUsers` = le compte Tailscale de la
machine), `npm run build`, installe et redémarre le service utilisateur `orbite`. Servir un socket Unix exige root : la
commande `sudo tailscale serve …` affichée à la fin se lance une seule fois.

Orbite n'ouvre **aucun port TCP** hors dev : il écoute sur le socket Unix `~/.local/share/orbite/orbite.sock` (0600,
seul l’utilisateur et tailscaled, qui tourne en root, peuvent s'y connecter). Ainsi un processus local d'un autre compte (p. ex.
plex ou pihole, en `network_mode: host`) ne peut pas forger l'en-tête `Tailscale-User-Login`. `ORBITE_DEV=1` seulement :
`127.0.0.1:<port>`. Pour sonder à la main sur le serveur :
`curl --unix-socket ~/.local/share/orbite/orbite.sock -H 'Tailscale-User-Login: …' http://orbite/api/blocs`.
