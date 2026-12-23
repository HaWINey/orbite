import { useEffect, useState } from 'react'
import { Btn, ConfirmButton, EmptyState, Pane, Row, TZ, defineBloc, formatHour, getLink, navigate, sessionHref, useAct, useTopic } from '@orbite/core'
import { activer, desactiver, estInstallee, estIOS, etatAppareil, type EtatAppareil } from './appareil.ts'

type Appareil = { id: string; label: string; since: number; lastOk?: number; lastError?: string }
type Envoi = { title: string; body: string; at: number; sent: number; removed: number; failed: number; skipped?: boolean }
type Etat = { appareils: Appareil[]; journal: Envoi[] }

const TOPIC = 'notifications:etat'
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`
const jourFmt = new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, day: 'numeric', month: 'short' })
/** L'heure du Québec ; la date en plus si ce n'est pas aujourd'hui. */
const quand = (ms: number) => {
  const jour = jourFmt.format(new Date(ms))
  return jour === jourFmt.format(new Date()) ? formatHour(ms) : `${jour}, ${formatHour(ms)}`
}
const depuis = (ms: number) => {
  const jour = jourFmt.format(new Date(ms))
  return jour === jourFmt.format(new Date()) ? `depuis ${formatHour(ms)}` : `depuis le ${jour}`
}

const note = { margin: 0, color: 'var(--ink-3)', fontSize: 12, lineHeight: 1.5 } as const
const stack = { display: 'flex', flexDirection: 'column', gap: 10 } as const

/** L'explication pour l'iPhone : sans l'app installée, Safari ne reçoit aucune notification. */
function AideIPhone({ forte }: { forte?: boolean }) {
  return (
    <p style={{ ...note, ...(forte ? { color: 'var(--ink-2)', fontSize: 13 } : {}) }}>
      Sur iPhone (iOS 16.4 ou plus), installe d’abord Orbite sur l’écran d’accueil : dans Safari, touche Partager, puis
      « Sur l’écran d’accueil ». Ouvre ensuite Orbite depuis son icône et reviens ici.
    </p>
  )
}

function useAppareil() {
  const [etat, setEtat] = useState<EtatAppareil | null>(null)
  useEffect(() => {
    let live = true
    etatAppareil()
      .then((e) => live && setEtat(e))
      .catch(() => live && setEtat({ kind: 'inactif' }))
    return () => {
      live = false
    }
  }, [])
  return [etat, setEtat] as const
}

/** Réglages de cet appareil : activer, tester, désactiver. */
function CetAppareil({ etat: serveur }: { etat: Etat | undefined }) {
  const [etat, setEtat] = useAppareil()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const act = useAct()

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true)
    setMsg(null)
    try {
      const text = await fn()
      if (text) setMsg({ text })
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), bad: true })
    } finally {
      setBusy(false)
    }
  }

  // Abonné dans le navigateur, mais oublié par le serveur (appareil retiré, abonnement expiré) : à réactiver.
  const connu = etat?.kind === 'actif' && (!serveur || serveur.appareils.some((a) => a.id === etat.id))
  const moi = etat?.kind === 'actif' ? serveur?.appareils.find((a) => a.id === etat.id) : undefined

  let body
  if (!etat) body = <EmptyState icon="clock">Je regarde cet appareil…</EmptyState>
  else if (etat.kind === 'incompatible') {
    body =
      etat.ios && !etat.installee ? (
        <>
          <Row icon="bell" title="Installe d’abord l’app sur l’écran d’accueil" sub="Safari seul ne reçoit pas de notifications" />
          <AideIPhone forte />
        </>
      ) : (
        <>
          <Row icon="bell" title="Ce navigateur ne reçoit pas de notifications" sub={etat.ios ? 'Il faut iOS 16.4 ou plus' : 'Essaie Safari ou Chrome, à jour'} />
          <AideIPhone />
        </>
      )
  } else if (etat.kind === 'refuse') {
    body = (
      <>
        <Row dot="warn" title="Notifications bloquées pour Orbite" sub="Permets-les dans les réglages de l’appareil" />
        <p style={note}>Sur iPhone : Réglages → Notifications → Orbite. Sur Mac : Réglages Système → Notifications, ou les réglages du site dans le navigateur.</p>
      </>
    )
  } else if (etat.kind === 'actif' && connu) {
    body = (
      <>
        <Row
          dot="ok"
          title="Cet appareil reçoit les notifications"
          sub={moi?.lastError ? `Dernier envoi raté : ${moi.lastError}` : moi?.lastOk ? `Dernière reçue à ${quand(moi.lastOk)}` : moi?.label ?? 'Abonné'}
        />
        <div className="btns">
          <Btn icon="send" disabled={busy} onClick={() => run(async () => {
            const r = await act<{ sent: number }>('notifications', 'test', { id: etat.id })
            return r?.sent ? 'Test envoyé : il devrait sonner dans quelques secondes.' : 'Test envoyé.'
          })}>
            Envoyer un test
          </Btn>
          <ConfirmButton ghost confirm="Ne plus recevoir de notifications ici ?" yes="Désactiver" onConfirm={() => run(async () => {
            setEtat(await desactiver())
            return 'Notifications désactivées sur cet appareil.'
          })}>
            Désactiver ici
          </ConfirmButton>
        </div>
      </>
    )
  } else {
    body = (
      <>
        <p style={{ ...note, color: 'var(--ink-2)', fontSize: 13 }}>
          {etat.kind === 'actif' ? 'Cet appareil n’est plus abonné sur le serveur. ' : ''}
          Reçois une notification quand une session Claude t’attend ou qu’un service tombe, même Orbite fermé.
        </p>
        {estIOS() && !estInstallee() ? <AideIPhone forte /> : <AideIPhone />}
        <div className="btns">
          <Btn icon="bell" disabled={busy} onClick={() => run(async () => {
            setEtat(await activer())
            return 'Notifications activées sur cet appareil.'
          })}>
            Activer les notifications sur cet appareil
          </Btn>
        </div>
      </>
    )
  }

  return (
    <div style={stack}>
      {body}
      {msg && (
        <p role="status" style={{ ...note, color: msg.bad ? 'var(--fault)' : 'var(--ink-2)', fontWeight: 600 }}>
          {msg.text}
        </p>
      )}
    </div>
  )
}

function Derniere({ e }: { e: Envoi }) {
  const sub = e.skipped
    ? `${quand(e.at)} · déjà envoyée (même tag)`
    : `${quand(e.at)} · ${e.sent ? `reçue par ${pluriel(e.sent, 'appareil')}` : 'aucun appareil'}${e.failed ? ` · ${pluriel(e.failed, 'échec')}` : ''}`
  return <Row icon="bell" dot={e.failed && !e.sent ? 'bad' : undefined} title={e.title} sub={`${e.body ? e.body + ' — ' : ''}${sub}`} />
}

function Card() {
  const etat = useTopic<Etat>(TOPIC)
  const n = etat?.appareils.length ?? 0
  const derniere = etat?.journal.find((e) => !e.skipped)
  return (
    <Pane
      title="Notifications"
      action={{ label: etat ? pluriel(n, 'appareil') : 'appareils', href: sessionHref('notifications', 'appareils') }}
    >
      <CetAppareil etat={etat} />
      {derniere && (
        <div className="rows" style={{ marginTop: 10 }}>
          <Derniere e={derniere} />
        </div>
      )}
    </Pane>
  )
}

function Full() {
  const etat = useTopic<Etat>(TOPIC)
  const act = useAct()
  return (
    <div style={{ padding: 24, display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', alignItems: 'start', overflow: 'auto' }}>
      <Pane title="Cet appareil">
        <CetAppareil etat={etat} />
      </Pane>
      <Pane title="Appareils abonnés" aside={etat ? pluriel(etat.appareils.length, 'appareil') : undefined}>
        {!etat ? (
          <EmptyState icon="clock">En attente du serveur…</EmptyState>
        ) : etat.appareils.length === 0 ? (
          <EmptyState icon="bell">Aucun appareil pour l’instant. Active les notifications sur ton iPhone et ton Mac.</EmptyState>
        ) : (
          <div className="rows">
            {etat.appareils.map((a) => (
              <Row
                key={a.id}
                dot={a.lastError ? 'warn' : 'ok'}
                title={a.label}
                sub={a.lastError ? `Raté : ${a.lastError}` : `Abonné ${depuis(a.since)}${a.lastOk ? ` · reçue à ${quand(a.lastOk)}` : ''}`}
                right={
                  <ConfirmButton ghost confirm={`Oublier ${a.label} ?`} yes="Oublier" onConfirm={() => act('notifications', 'oublier', { id: a.id }).catch(() => null)}>
                    Oublier
                  </ConfirmButton>
                }
              />
            ))}
          </div>
        )}
      </Pane>
      <Pane title="Dernières notifications" aside={etat?.journal.length ? `${etat.journal.length}` : undefined}>
        {!etat?.journal.length ? (
          <EmptyState icon="check">Rien d’envoyé depuis le démarrage d’Orbite.</EmptyState>
        ) : (
          <div className="rows">
            {etat.journal.map((e, i) => (
              <Derniere key={`${e.at}-${i}`} e={e} />
            ))}
          </div>
        )}
      </Pane>
    </div>
  )
}

export default defineBloc({
  name: 'notifications',
  title: 'Notifications',
  icon: 'bell',
  place: 'cote',
  order: 95,
  maison: false, // pas de carte sur la Maison : « À toi », la fenêtre Serveur et la palette suffisent
  Card,
  Full,
  sessionKind: 'notifications',
  commands: [
    {
      label: 'Notifications : activer sur cet appareil',
      hint: 'push, cet appareil',
      run: async () => {
        try {
          await activer()
          return 'Notifications activées sur cet appareil.'
        } catch (err) {
          return err instanceof Error ? err.message : String(err)
        }
      },
    },
    {
      label: 'Notifications : envoyer un test',
      hint: 'push, tous les appareils',
      run: async () => {
        try {
          const r = await getLink().act<{ sent: number }>('notifications', 'test')
          return `Test envoyé à ${pluriel(r?.sent ?? 0, 'appareil')}.`
        } catch (err) {
          return err instanceof Error ? err.message : String(err)
        }
      },
    },
    { label: 'Notifications : appareils abonnés', hint: 'push', run: () => navigate(sessionHref('notifications', 'appareils')) },
  ],
})
