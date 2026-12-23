import { useState } from 'react'
import { Icon } from '../core/icons.tsx'
import { navigate } from '../core/route.ts'
import { useTopic } from '../core/runtime.ts'
import type { AToiEntry } from '../core/types.ts'
import { ActButton, Btn, Row } from '../core/ui.tsx'

const SEV_CLASS = { ask: '', fault: 'fault', caution: 'caution' } as const
const SEV_DOT = { ask: 'flag', fault: 'bad', caution: 'warn' } as const

export function useAtoi(): AToiEntry[] {
  return useTopic<AToiEntry[]>('core:atoi') ?? []
}

function Actions({ e }: { e: AToiEntry }) {
  const actions = e.actions ?? []
  // « Ouvrir » (href de l'élément) seulement si aucun bouton ne mène déjà à la même page.
  const open = e.href && !actions.some((a) => a.href === e.href)
  return (
    <div className="acts">
      {actions.map((a, i) => {
        const ghost = a.ghost ?? (!a.primary && i > 0)
        if (a.href !== undefined) {
          const to = a.href
          return (
            <Btn key={i} primary={a.primary} ghost={ghost} onClick={() => navigate(to)}>
              {a.label}
            </Btn>
          )
        }
        return (
          <ActButton key={i} topic={a.topic} action={a.action} data={a.data} confirm={a.confirm} primary={a.primary} ghost={ghost} icon={a.primary ? 'check' : undefined}>
            {a.label}
          </ActButton>
        )
      })}
      {open && (
        <Btn ghost onClick={() => navigate(e.href!)}>
          Ouvrir
        </Btn>
      )}
      {e.severity !== 'ask' && e.cachable !== false && (
        <ActButton topic="core" action="cacher" data={{ id: e.id }} ghost>
          Cacher 7 jours
        </ActButton>
      )}
    </div>
  )
}

/** C'est quoi, puis quoi faire. */
function Explication({ e }: { e: AToiEntry }) {
  return (
    <>
      {e.detail && <div className="d">{e.detail}</div>}
      {e.faire && (
        <div className="d faire">
          <b>À faire{'\u00a0'}:</b> {e.faire}
        </div>
      )}
    </>
  )
}

function Flag({ e, lead }: { e: AToiEntry; lead?: boolean }) {
  return (
    <article className={['flagitem', SEV_CLASS[e.severity], lead && 'lead'].filter(Boolean).join(' ')} data-sev={e.severity}>
      <Icon name="flag" className="mk" />
      <div className="t">{e.title}</div>
      <Explication e={e} />
      <Actions e={e} />
    </article>
  )
}

/** Une ligne se déplie si elle a quelque chose à dire ou à offrir ; sinon elle ouvre sa page. */
const deplie = (e: AToiEntry) => !!e.faire || !!e.actions?.length

/** Les éléments au-delà de la grande carte (téléphone) ou des 3 cartes (bureau) : une ligne chacun, ses actions dépliées au toucher. */
function RestRows({ items }: { items: AToiEntry[] }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className="pane flush rows">
      {items.map((e) => (
        <div key={e.id}>
          <Row
            dot={SEV_DOT[e.severity]}
            tone={e.severity === 'fault' ? 'bad' : undefined}
            title={e.title}
            sub={e.detail}
            expanded={deplie(e) ? open === e.id : undefined}
            onClick={() => (e.href && !deplie(e) ? navigate(e.href) : setOpen(open === e.id ? null : e.id))}
          />
          {open === e.id && (
            <div className="seg atoi-detail">
              <Explication e={e} />
              <Actions e={e} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function Header({ n }: { n: number }) {
  return (
    <div className="todo-h">
      <h2>
        À toi {n > 0 && <span className="n">{n}</span>}
      </h2>
      <p>{n > 0 ? 'Ce qui a besoin de toi. Le reste roule.' : ''}</p>
    </div>
  )
}

/** « À toi », dans le haut de la Maison (bureau). */
export function AToi() {
  const items = useAtoi()
  const [more, setMore] = useState(false)
  const rest = items.slice(3)
  return (
    <div className="atoi">
      <Header n={items.length} />
      {items.length === 0 ? (
        <div className="calmnote">
          <Icon name="check" />
          Rien ne t'attend. Tout roule.
        </div>
      ) : (
        <div className={`flags n${Math.min(items.length, 3)}`}>
          {items.slice(0, 3).map((e, i) => (
            <Flag key={e.id} e={e} lead={i === 0} />
          ))}
        </div>
      )}
      {rest.length > 0 && (
        <>
          <button type="button" className="atoi-more" aria-expanded={more} onClick={() => setMore(!more)}>
            <Icon name="chev" />
            {more ? 'Moins' : `Et ${rest.length} de plus`}
          </button>
          {more && <RestRows items={rest} />}
        </>
      )}
    </div>
  )
}

/** « À toi », version téléphone : la première demande en grande carte, le reste en lignes. */
export function AToiPhone() {
  const items = useAtoi()
  const [first, ...rest] = items
  return (
    <section className="sec atoi-phone" aria-label="À toi">
      <div className="sec-h">
        <h2>
          À toi {items.length > 0 && <span className="n">{items.length}</span>}
        </h2>
        <span>{items.length ? 'le reste roule' : 'rien ne t’attend'}</span>
      </div>
      {first && (
        <article className={['flagitem', 'lead', SEV_CLASS[first.severity]].filter(Boolean).join(' ')} data-sev={first.severity}>
          <div className="t">
            <Icon name="flag" />
            {first.title}
          </div>
          <Explication e={first} />
          <Actions e={first} />
        </article>
      )}
      {rest.length > 0 && <RestRows items={rest} />}
    </section>
  )
}
