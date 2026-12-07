import { assert, test } from 'orca/testing'
import type { WorkspaceRef } from '../protocol'

/** As much of a page as Preact needs to draw into: enough to find the tabs and press them. */
class Node {
  childNodes: Node[] = []
  parentNode: Node | null = null
  attributes: Record<string, unknown> = {}
  style = {}
  data = ''
  // Preact asks whether an event's name is a property, to know how to spell it
  onclick = null
  /** Where Preact keeps an element's listeners, by event. */
  l?: Record<string, (event: object) => void>
  constructor(readonly localName: string) {}
  get nextSibling(): Node | null {
    const all = this.parentNode?.childNodes ?? []
    return all[all.indexOf(this) + 1] ?? null
  }
  get firstChild(): Node | null {
    return this.childNodes[0] ?? null
  }
  insertBefore(child: Node, before: Node | null): Node {
    child.parentNode?.removeChild(child)
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child)
    child.parentNode = this
    return child
  }
  appendChild(child: Node): Node {
    return this.insertBefore(child, null)
  }
  removeChild(child: Node): void {
    this.childNodes = this.childNodes.filter((each) => each !== child)
    child.parentNode = null
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes[name] = value
  }
  removeAttribute(name: string): void {
    delete this.attributes[name]
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  all(className: string): Node[] {
    const own = String(this.attributes.class ?? '').split(' ')
    return [...(own.includes(className) ? [this] : []), ...this.childNodes.flatMap((child) => child.all(className))]
  }
}
let scrolledTo: number | null = null
Object.assign(globalThis, {
  document: {
    createElement: (name: string) => new Node(name),
    createElementNS: (_: string, name: string) => new Node(name),
    createTextNode: () => new Node('#text')
  },
  scrollTo: (_: number, top: number) => void (scrolledTo = top),
  orca: {
    plugin: { request: () => new Promise(() => {}), on: () => ({ dispose() {} }) },
    on: () => ({ dispose() {} })
  }
})
const { html, render } = await import('../vendor/preact.mjs')
const { App } = await import('./app')
const { getState, setState } = await import('./store')

const root = new Node('div')
/** Every test ends with this: the panel's timers start a frame after it is drawn, and only if it is still there. */
const close = () => render(null as never, root as never)
/** Draws the panel anew as its state is. */
function draw(): Node {
  close()
  render(html`<${App} />`, root as never)
  return root.childNodes[0]!
}
const tabs = (): Node[] => draw().all('tabbar')[0]?.all('tab') ?? []
const pressed = () => tabs().map((tab) => String(tab.attributes['aria-pressed']))
const press = (tab: number) => tabs()[tab]!.l!.clickfalse!({ type: 'click' })

const workspace: WorkspaceRef = { id: 'w', branch: 'feat/tags', displayName: 'notes', terminalIds: [] }
const none = { status: 'none', reason: '', branch: 'feat/tags', nextCheckMs: 1, checkedAt: 1 } as const
const CHANGES = ['true', 'false', 'false']
const PULLS = ['false', 'true', 'false']
const ISSUES = ['false', 'false', 'true']

test('the tabs stay, and lead on, from Changes to the pull requests and back, with or without a repository', () => {
  const known = {
    'still asking GitHub': { probe: null },
    'signed out': { probe: null, probeError: 'signed out', listError: 'signed out' },
    'no GitHub remote': { probe: { ...none, repo: null } },
    'a repository': { probe: { ...none, repo: 'acme/notes' } }
  }
  for (const [name, state] of Object.entries(known)) {
    setState({ workspace, probeError: null, listError: null, view: { kind: 'changes' }, listKind: 'pr', ...state })
    assert.deepEqual(pressed(), CHANGES, name)
    press(1)
    assert.equal(getState().view.kind, 'list', name)
    assert.deepEqual(pressed(), PULLS, name)
    press(2)
    assert.deepEqual(pressed(), ISSUES, name)
    scrolledTo = null
    press(0)
    assert.deepEqual(pressed(), CHANGES, name)
    // pressed from far down a list, the next tab still starts at its top
    assert.equal(scrolledTo, 0, name)
  }
  close()
})

test('a pull request or an issue that loads or fails keeps the tabs, which lead out of it', () => {
  const views = [
    [{ kind: 'workspace' }, PULLS],
    [{ kind: 'pr', repo: 'acme/notes', number: 7 }, PULLS],
    [{ kind: 'issue', repo: 'acme/notes', number: 8 }, ISSUES]
  ] as const
  for (const [view, active] of views)
    for (const loadError of [null, 'HTTP 502']) {
      // the kind last listed is the other one: the tab on is that of what is open
      const listKind = active === PULLS ? 'issue' : 'pr'
      setState({ workspace, probe: null, pr: null, issue: null, loadError, view, listKind })
      assert.deepEqual(pressed(), active, view.kind)
      press(1)
      assert.equal(getState().view.kind, 'list', view.kind)
      assert.deepEqual(pressed(), PULLS, view.kind)
    }
  close()
})

test("a bot's pull requests are listed below the tabs, not above them", () => {
  const pull = { kind: 'pr', repo: 'acme/notes', number: 7, title: 'Tags', state: 'OPEN', via: 'work' }
  const bot = { role: 'home', bot: { name: 'Scout' }, repos: ['acme/notes'], pulls: [pull] } as never
  setState({ workspace, probe: { ...none, repo: 'acme/notes' }, bot, view: { kind: 'list' }, listKind: 'pr' })
  const main = draw()
  const at = (className: string) => main.childNodes.findIndex((child) => child.all(className).length > 0)
  assert.ok(at('tabbar') >= 0 && at('tabbar') < at('list-row'))
  close()
})
