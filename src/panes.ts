import { makeAutoObservable } from 'mobx'
export class PaneLayout {
  constructor() {
    makeAutoObservable(this)
  }

  panes: { id: string; weight: number }[] = []
  active = ''

  open(id: string, beside = false) {
    if (!this.has(id)) {
      const index = this.panes.findIndex((pane) => pane.id === this.active)
      if (beside || index < 0) {
        this.panes.splice(index + 1, 0, { id, weight: 1 })
        this.balance()
      } else this.panes[index].id = id
    }
    this.active = id
  }

  has(id: string) {
    return this.panes.some((pane) => pane.id === id)
  }

  close(id: string) {
    const index = this.panes.findIndex((pane) => pane.id === id)
    if (index < 0) return
    this.panes.splice(index, 1)
    if (id === this.active) this.active = (this.panes[index] ?? this.panes[index - 1])?.id ?? ''
    this.balance()
  }

  balance() {
    for (const pane of this.panes) pane.weight = 1
  }
}
