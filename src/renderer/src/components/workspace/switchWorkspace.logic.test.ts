import { describe, expect, it } from 'vitest'

import { describeFailures, describeSwitchStops } from './switchWorkspace.logic'

describe('describeSwitchStops', () => {
  it('names everything a switch stops, busy work first as the preview lists it', () => {
    expect(
      describeSwitchStops([
        'devServer',
        'busyTerminal',
        'idleTerminals',
        'agentDriving',
        'browser',
        'prReview'
      ])
    ).toEqual([
      'The dev server',
      'Terminals running a command',
      'Idle terminals',
      'The agent driving the browser',
      'The browser',
      'The pull request review'
    ])
  })
})

describe('describeFailures', () => {
  it('names the steps that could not stop', () => {
    expect(
      describeFailures([
        { step: 'devServer', message: 'kill failed' },
        { step: 'automation', message: 'gone' }
      ])
    ).toBe('the dev server and the agent session')
  })

  it('lists three or more with commas', () => {
    expect(
      describeFailures([
        { step: 'browser', message: 'x' },
        { step: 'terminals', message: 'y' },
        { step: 'prReview', message: 'z' }
      ])
    ).toBe('the browser, the terminals and the pull request review')
  })
})
