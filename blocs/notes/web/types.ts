/** Ce que publie la partie serveur (voir blocs/notes/server/index.ts). */
export type NoteMeta = { epingle: boolean; session?: string; conteneur?: string; projet?: string }
export type Note = NoteMeta & { id: string; texte: string; titre: string; version: string; modifie: number }
export type NoteResume = NoteMeta & { id: string; titre: string; extrait: string; modifie: number }
export type Trouve = { id: string; titre: string; extrait: string }

/** Même règle que le serveur : nom de session tmux ou de conteneur Docker. */
export const LIEN = /^[\p{L}\p{N}_.@-]{1,64}$/u
