/**
 * @orbite/core : tout ce qu'un bloc web a le droit d'utiliser. Contrat : docs/BLOCS.md.
 */
export { defineBloc, type BlocCommand, type Place, type WebBloc } from './blocs.ts'
export { useTopic, useAct, useLinkStatus, getLink, setLink } from './runtime.ts'
export type { LinkLike, LinkStatus } from './link.ts'
export { navigate, sessionHref, useRoute, type Route } from './route.ts'
export { usePhase, setFrozenPhase } from './phase.ts'
export { useSessionTitle, SessionStatus } from './session.ts'
export { quebecNow, phaseOf, greeting, formatHour, formatSpan, capitalize, PHASES, TZ, type Phase, type QuebecNow } from './time.ts'
export { Icon } from './icons.tsx'
export {
  Pane, Row, Tile, Btn, Dot, Chip, Meter, PixelCanvas, Tide, Waves, Thinking, Porthole, ConfirmButton, ActButton, EmptyState,
  type PixelDraw,
} from './ui.tsx'
export { useCanvasLoop, readTokens, drawWaves, drawTide, drawMeter, drawPorthole, px, dither, type Tokens } from './pixels.ts'
export type { AToiEntry, AToiAction, BlocStatus, HostInfo } from './types.ts'
export { askWords, dur, stateText } from './claude.ts'
export { NewSession, type NewKind } from './NewSession.tsx'
export type { LiveState, SessionSummary, TermSession } from '../../../server/src/partage/sessions.ts'
export { blocsActifs, lireSujet, signalerMicro, surMicro, trouver, type Assistant, type Champs, type Ordre } from './assistant.ts'
export { donner, offrirOutils, outil, surDon, type FichierServeur, type Outils } from './pont.ts'
