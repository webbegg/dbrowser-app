// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { assert, describe, it } from 'vitest'

import { hiddenToastActionProps, stackedThreadToast } from './toastHelpers'

describe('hiddenToastActionProps', () => {
  it('is a defined update payload so Base UI can replace a previous action', () => {
    assert.equal(hiddenToastActionProps.children, null)
    assert.equal('actionProps' in stackedThreadToast({ type: 'loading', title: 'Updating' }), false)
    assert.deepEqual(
      stackedThreadToast({
        type: 'loading',
        title: 'Updating',
        actionProps: hiddenToastActionProps
      }).actionProps,
      hiddenToastActionProps
    )
  })
})
