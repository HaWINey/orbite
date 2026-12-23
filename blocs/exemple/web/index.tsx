import { ActButton, Btn, EmptyState, Meter, Pane, defineBloc, getLink, navigate, sessionHref, useTopic } from '@orbite/core'

type Compteur = { n: number }
const fmt = (n: number) => n.toLocaleString('fr-CA')

function Card() {
  const c = useTopic<Compteur>('exemple:compteur')
  return (
    <Pane title="Exemple" aside="compteur en direct" action={{ label: 'agrandir', href: sessionHref('exemple', 'compteur') }}>
      {c ? (
        <>
          <span className="big">{fmt(c.n)}</span>
          <Meter pct={c.n % 100} label={`${c.n % 100} sur 100`} />
        </>
      ) : (
        <EmptyState icon="clock">En attente du serveur…</EmptyState>
      )}
      <div className="btns">
        <ActButton topic="exemple" action="signaler" primary>
          Me le signaler
        </ActButton>
        <ActButton topic="exemple" action="reset" confirm="Remettre le compteur à zéro ?" ghost>
          Remettre à zéro
        </ActButton>
      </div>
    </Pane>
  )
}

function Full({ id }: { id: string }) {
  const c = useTopic<Compteur>('exemple:compteur')
  return (
    <div className="sec" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'flex-start' }}>
      <span className="big" style={{ fontSize: 64 }}>{c ? fmt(c.n) : '…'}</span>
      <span style={{ color: 'var(--ink-3)' }}>Session « {id || 'compteur'} » du bloc d'exemple.</span>
      <Btn onClick={() => navigate('#/')} icon="back">
        Retour
      </Btn>
    </div>
  )
}

export default defineBloc({
  name: 'exemple',
  title: 'Exemple',
  icon: 'spark',
  place: 'serveur',
  order: 90,
  Card,
  Full,
  sessionKind: 'exemple',
  commands: [
    { label: 'Exemple : remettre le compteur à zéro', hint: 'bloc exemple', run: () => getLink().act('exemple', 'reset') },
    { label: 'Exemple : ouvrir en plein écran', hint: 'bloc exemple', run: () => navigate(sessionHref('exemple', 'compteur')) },
  ],
})
