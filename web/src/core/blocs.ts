import type { FC } from 'react'
import type { Assistant } from './assistant.ts'

/** Où la carte d'un bloc s'affiche sur la Maison. */
export type Place = 'encours' | 'serveur' | 'bas' | 'cote'

/**
 * `run` peut renvoyer (ou promettre) un texte : il s’affiche en bas de l’écran. Rien (undefined) : rien ne s'affiche,
 * la palette se ferme simplement (ex. `run: () => navigate('#/s/notes/x')`).
 */
export type BlocCommand = { label: string; run: () => unknown; hint?: string }

export type WebBloc = {
  name: string
  title: string
  icon?: string
  /** encours : dans la fenêtre « En cours » · serveur : colonne de droite · bas : en bas à gauche · cote : en bas à droite */
  place?: Place
  order?: number
  /** La carte sur la Maison. Dans « En cours », la carte est posée dans la fenêtre commune ; ailleurs, elle fait sa propre fenêtre (Pane). */
  Card?: FC
  /** La vue pleine page : #/s/<sessionKind>/<id> (ou #/t/<name> avec id = '' depuis un onglet). */
  Full?: FC<{ id: string }>
  sessionKind?: string
  /** Onglet du bas sur téléphone (< 760 px). */
  /** `plus` : quand la barre du téléphone est pleine, cet onglet va sous « Plus ». */
  tab?: { label: string; icon: string; plus?: true }
  /** Commandes de la palette ⌘K. */
  commands?: BlocCommand[]
  /**
   * Commandes qui dépendent de l'état (ex. « Ouvrir crm-dev », une par session) : relues à chaque ouverture de la
   * palette, après `commands`. Lire l'état avec getLink().peek('<sujet>') ; une erreur ici ne casse pas la palette.
   */
  dynamicCommands?: () => BlocCommand[]
  /**
   * Les sujets que lit dynamicCommands : la palette s'y abonne tant qu'elle est ouverte (ils ont donc une valeur
   * même depuis une session où rien d'autre ne les suit) et relit les commandes à chaque nouvelle valeur.
   */
  commandTopics?: string[]
  /** Le titre de la barre de session pour cet id (sinon l'id tel quel). Un Full peut aussi appeler useSessionBar. */
  sessionTitle?: (id: string) => string
  /** Une bande sous la barre du haut, sur toutes les pages (ex. les sessions ouvertes). Rend null quand elle est vide. */
  Barre?: FC
  /** Une bande au bas de toutes les pages, au-dessus des onglets du téléphone (ex. la musique qui joue). Rend null quand elle est vide. */
  Pied?: FC
  /** Un bouton dans la barre du haut, sur toutes les pages (ex. parler à Orbite). */
  Haut?: FC
  /** Ce que l'assistant peut faire et savoir avec ce bloc. */
  assistant?: Assistant
  /**
   * false : la carte est cachée au départ (l’utilisateur peut l'ajouter avec « Réarranger » ; le bloc garde son onglet, sa session et ses commandes ;
   * ex. Docker, dont l'essentiel est déjà dans « À toi » et la fenêtre Serveur).
   */
  maison?: boolean
  /** Rangement de départ sur ordinateur (l’utilisateur peut tout déplacer ensuite) : colonne 1, 2 ou 3 ; sans elle, `place` décide. */
  colonne?: 1 | 2 | 3
  /** La carte prend deux colonnes au départ. */
  large?: boolean
  /** Hauteur de départ de la carte : 1 Petit (184 px), 2 Moyen (384, sans précision), 3 Grand (584), 4 Géant (784). Le surplus défile. */
  hauteur?: 1 | 2 | 3 | 4
  /** Plein écran : sur téléphone, la vue Full cache les onglets du bas et prend tout l'écran (ex. un terminal). */
  immersive?: boolean
}

const NAME = /^[a-z][a-z0-9-]{0,30}$/

/** Toutes les commandes d'un bloc à cet instant : les fixes, puis les dynamiques (relues à chaque appel). */
export function blocCommands(b: WebBloc): BlocCommand[] {
  let dyn: BlocCommand[] = []
  try {
    const r = b.dynamicCommands?.()
    if (Array.isArray(r)) dyn = r
  } catch {
    /* un bloc qui plante ne prive pas la palette des autres */
  }
  return [...(b.commands ?? []), ...dyn]
}

export function defineBloc(b: WebBloc): WebBloc {
  if (!NAME.test(b.name)) throw new Error(`Nom de bloc invalide : « ${b.name} »`)
  if (b.Full && !b.sessionKind && !b.tab) throw new Error(`Le bloc ${b.name} a une vue Full sans sessionKind ni tab.`)
  return b
}
