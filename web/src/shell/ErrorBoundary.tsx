import { Component, type ReactNode } from 'react'

/** Un bloc qui plante à l'affichage ne casse jamais les autres. */
export class BlocBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      return (
        <div className="empty blocerr" role="alert">
          <span className="dot bad" aria-hidden />
          <span>
            Le bloc {this.props.name} a planté à l'affichage : {this.state.error.message}
          </span>
        </div>
      )
    }
    return this.props.children
  }
}
