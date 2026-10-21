import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import {
  GUEST_PICK_CHANNELS,
  type PickedElement,
  type PickedElementPayload,
  type PreviewPickEvent
} from '@shared/contracts/pick'
import {
  ElementPickError,
  createElementPicks,
  describePickedElement,
  formatPickedElement
} from './elementPick'

const PROJECT = 'project-1'
const PICKED_AT = new Date('2026-10-21T12:00:00.000Z')

const ELEMENT: PickedElementPayload = {
  selector: '#save',
  tag: 'button',
  role: 'button',
  name: 'Save',
  text: 'Save changes',
  box: { x: 10, y: 20, width: 120, height: 32 },
  components: [
    { name: 'SaveButton', source: { file: 'src/SaveButton.tsx', line: 12, column: 4 } },
    { name: 'Toolbar', source: null },
    { name: 'App', source: null }
  ],
  source: { file: 'src/SaveButton.tsx', line: 14, column: null }
}

class FakeGuest extends EventEmitter {
  readonly ipc = new EventEmitter()
  readonly sent: Array<[string, unknown]> = []
  readonly mainFrame = { processId: 4, routingId: 1 }
  destroyed = false
  url = 'http://localhost:5173/settings'
  focus = vi.fn()

  isDestroyed(): boolean {
    return this.destroyed
  }

  getURL(): string {
    return this.url
  }

  send(channel: string, payload?: unknown): void {
    this.sent.push([channel, payload])
  }

  /** The activation id of the last start message. */
  activationId(): string {
    const start = this.sent.filter(([channel]) => channel === GUEST_PICK_CHANNELS.start).at(-1)
    return (start?.[1] as { activationId: string }).activationId
  }

  /** A message from the guest preload (its main frame unless `frame` says otherwise). */
  reply(message: Record<string, unknown>, frame = this.mainFrame): void {
    this.ipc.emit(GUEST_PICK_CHANNELS.result, { senderFrame: frame }, message)
  }
}

function setup(options: { available?: boolean; copy?: () => Promise<void> } = {}): {
  readonly picks: ReturnType<typeof createElementPicks>
  readonly guest: FakeGuest
  readonly events: PreviewPickEvent[]
  readonly copied: string[]
  guestFor: ReturnType<typeof vi.fn>
} {
  const guest = new FakeGuest()
  const events: PreviewPickEvent[] = []
  const copied: string[] = []
  let counter = 0
  const guestFor = vi.fn((projectId: string) =>
    projectId === PROJECT ? (guest as unknown as WebContents) : null
  )
  const picks = createElementPicks({
    guestFor,
    available: options.available ?? true,
    copyText:
      options.copy ??
      (async (text) => {
        copied.push(text)
      }),
    emit: (event) => events.push(event),
    newActivationId: () => (++counter).toString(16).padStart(32, '0'),
    now: () => PICKED_AT,
    readyTimeoutMs: 50,
    warn: () => undefined
  })
  return { picks, guest, events, copied, guestFor }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function started(): Promise<ReturnType<typeof setup>> {
  const context = setup()
  const start = context.picks.start(PROJECT)
  context.guest.reply({ activationId: context.guest.activationId(), kind: 'ready' })
  await start
  return context
}

describe('createElementPicks', () => {
  it('starts a pick in the guest, focuses it and reports picking', async () => {
    const { picks, guest, events } = await started()
    expect(guest.sent[0][0]).toBe(GUEST_PICK_CHANNELS.start)
    expect(guest.focus).toHaveBeenCalled()
    expect(events).toEqual([{ projectId: PROJECT, status: 'picking' }])
    expect(picks.isPicking(PROJECT)).toBe(true)
  })

  it('refuses to start without an open guest or without the guest preload', async () => {
    await expect(setup().picks.start('other')).rejects.toMatchObject({ code: 'NOT_OPEN' })
    await expect(setup({ available: false }).picks.start(PROJECT)).rejects.toBeInstanceOf(
      ElementPickError
    )
  })

  it('fails clearly when the page never starts the picker, reporting it once', async () => {
    const { picks, guest, events } = setup()
    await expect(picks.start(PROJECT)).rejects.toMatchObject({ code: 'NO_PICKER' })
    expect(picks.isPicking(PROJECT)).toBe(false)
    expect(guest.sent.at(-1)?.[0]).toBe(GUEST_PICK_CHANNELS.cancel)
    // The rejected start carries the message; the event only clears the toggle.
    expect(events).toEqual([
      { projectId: PROJECT, status: 'picking' },
      { projectId: PROJECT, status: 'cancelled', reason: null }
    ])
  })

  it('fails with NO_PICKER when the picker cannot run, reporting it once', async () => {
    const { picks, guest, events } = setup()
    const start = picks.start(PROJECT)
    guest.reply({ activationId: guest.activationId(), kind: 'failed' })
    await expect(start).rejects.toMatchObject({
      code: 'NO_PICKER',
      message: 'The picker could not run on this page.'
    })
    expect(picks.isPicking(PROJECT)).toBe(false)
    expect(events).toEqual([
      { projectId: PROJECT, status: 'picking' },
      { projectId: PROJECT, status: 'cancelled', reason: null }
    ])
  })

  it('gives the reason when the picker fails after it was up', async () => {
    const { picks, guest, events } = await started()
    guest.reply({ activationId: guest.activationId(), kind: 'failed' })
    expect(picks.isPicking(PROJECT)).toBe(false)
    expect(events.at(-1)).toEqual({
      projectId: PROJECT,
      status: 'cancelled',
      reason: 'The picker could not run on this page.'
    })
  })

  it('stores a pick with the guest URL, copies it and reports it', async () => {
    const { picks, guest, events, copied } = await started()
    guest.reply({ activationId: guest.activationId(), kind: 'picked', element: ELEMENT })
    await flush()
    const latest = picks.latest(PROJECT)
    expect(latest).toEqual({
      ...ELEMENT,
      projectId: PROJECT,
      url: 'http://localhost:5173/settings',
      pickedAt: PICKED_AT.toISOString()
    })
    expect(copied).toEqual([formatPickedElement(latest!)])
    expect(events.at(-1)).toEqual({
      projectId: PROJECT,
      status: 'picked',
      description: describePickedElement(latest!),
      copied: true
    })
    expect(picks.isPicking(PROJECT)).toBe(false)
  })

  it('reports a pick it could not copy', async () => {
    const context = setup({ copy: async () => Promise.reject(new Error('no clipboard')) })
    const start = context.picks.start(PROJECT)
    context.guest.reply({ activationId: context.guest.activationId(), kind: 'ready' })
    await start
    context.guest.reply({
      activationId: context.guest.activationId(),
      kind: 'picked',
      element: ELEMENT
    })
    await flush()
    expect(context.events.at(-1)).toMatchObject({ status: 'picked', copied: false })
  })

  it('ignores stale, malformed, oversized and subframe messages', async () => {
    const { picks, guest } = await started()
    const activationId = guest.activationId()
    guest.reply({ activationId: 'f'.repeat(32), kind: 'picked', element: ELEMENT })
    guest.reply({ activationId, kind: 'picked', element: { ...ELEMENT, text: 'x'.repeat(10_000) } })
    guest.reply({ activationId, kind: 'picked', element: ELEMENT }, { processId: 4, routingId: 9 })
    guest.reply({ activationId, kind: 'evaluate', code: 'process.exit()' })
    await flush()
    expect(picks.latest(PROJECT)).toBeNull()
    expect(picks.isPicking(PROJECT)).toBe(true)
  })

  it('accepts one result per activation', async () => {
    const { picks, guest, events } = await started()
    const activationId = guest.activationId()
    guest.reply({ activationId, kind: 'picked', element: ELEMENT })
    guest.reply({ activationId, kind: 'picked', element: { ...ELEMENT, selector: '#other' } })
    await flush()
    expect(picks.latest(PROJECT)?.selector).toBe('#save')
    expect(events.filter((event) => event.status === 'picked')).toHaveLength(1)
  })

  it('cancels from the page (Escape) and from the toolbar', async () => {
    const { picks, guest, events } = await started()
    guest.reply({ activationId: guest.activationId(), kind: 'cancelled' })
    expect(events.at(-1)).toEqual({ projectId: PROJECT, status: 'cancelled', reason: null })
    expect(picks.cancel(PROJECT)).toBe(false)

    const start = picks.start(PROJECT)
    guest.reply({ activationId: guest.activationId(), kind: 'ready' })
    await start
    expect(picks.cancel(PROJECT)).toBe(true)
    expect(guest.sent.at(-1)?.[0]).toBe(GUEST_PICK_CHANNELS.cancel)
    expect(events.at(-1)).toEqual({ projectId: PROJECT, status: 'cancelled', reason: null })
    expect(picks.isPicking(PROJECT)).toBe(false)
  })

  it('cancels when the page navigates or the guest goes away, and stops listening', async () => {
    const { picks, guest, events } = await started()
    guest.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    guest.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    expect(picks.isPicking(PROJECT)).toBe(true)
    guest.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(events.at(-1)).toMatchObject({ status: 'cancelled', reason: expect.any(String) })
    expect(guest.ipc.listenerCount(GUEST_PICK_CHANNELS.result)).toBe(0)
    expect(guest.listenerCount('did-start-navigation')).toBe(0)

    const start = picks.start(PROJECT)
    guest.reply({ activationId: guest.activationId(), kind: 'ready' })
    await start
    guest.destroyed = true
    guest.emit('destroyed')
    expect(picks.isPicking(PROJECT)).toBe(false)
  })

  it('cancels when the project gets another guest, and forgets a removed project', async () => {
    const context = await started()
    context.guestFor.mockReturnValue(null)
    context.picks.guestChanged(PROJECT)
    expect(context.picks.isPicking(PROJECT)).toBe(false)
    expect(context.events.at(-1)).toMatchObject({ status: 'cancelled' })

    const next = await started()
    next.guest.reply({ activationId: next.guest.activationId(), kind: 'picked', element: ELEMENT })
    await flush()
    next.picks.removeProject(PROJECT)
    expect(next.picks.latest(PROJECT)).toBeNull()
  })

  it('replaces an active pick when started again', async () => {
    const { picks, guest } = await started()
    const first = guest.activationId()
    const start = picks.start(PROJECT)
    const second = guest.activationId()
    expect(second).not.toBe(first)
    guest.reply({ activationId: second, kind: 'ready' })
    await start
    guest.reply({ activationId: first, kind: 'picked', element: ELEMENT })
    await flush()
    expect(picks.latest(PROJECT)).toBeNull()
  })
})

describe('formatPickedElement', () => {
  const pick: PickedElement = {
    ...ELEMENT,
    projectId: PROJECT,
    url: 'http://localhost:5173/settings',
    pickedAt: PICKED_AT.toISOString()
  }

  it('describes the element for an agent', () => {
    expect(formatPickedElement(pick)).toBe(
      [
        'Picked element on http://localhost:5173/settings',
        '- Selector: `#save`',
        '- Element: <button> role=button name="Save"',
        '- Text: "Save changes"',
        '- React: SaveButton (src/SaveButton.tsx:12:4) < Toolbar < App',
        '- Source: src/SaveButton.tsx:14',
        '- Box: 120×32 at (10, 20)'
      ].join('\n')
    )
  })

  it('leaves out what the page did not provide', () => {
    const plain = { ...pick, role: null, name: null, text: '', components: [], source: null }
    expect(formatPickedElement(plain)).toBe(
      [
        'Picked element on http://localhost:5173/settings',
        '- Selector: `#save`',
        '- Element: <button>',
        '- Box: 120×32 at (10, 20)'
      ].join('\n')
    )
  })

  it('keeps the toast description to one line', () => {
    expect(describePickedElement(pick)).toBe('<button> "Save" · SaveButton')
    expect(describePickedElement({ ...pick, name: 'a\nb', components: [] })).toBe('<button> "a b"')
  })
})
