// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * JSON values in localStorage with a type guard instead of the upstream Effect
 * Schema codecs. Values are stored as JSON; a stored value that fails to parse
 * or does not pass the guard is treated as a decode error.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react'

/** Validates a parsed JSON value. Replaces the upstream `Schema.Codec`. */
export type LocalStorageGuard<T> = (value: unknown) => value is T

export const isFiniteNumber: LocalStorageGuard<number> = (value): value is number =>
  typeof value === 'number' && Number.isFinite(value)

export type LocalStorageOperation =
  'read' | 'decode' | 'encode' | 'update' | 'write' | 'remove' | 'notify'

export class LocalStorageOperationError extends Error {
  readonly operation: LocalStorageOperation
  readonly storageKey: string

  constructor(input: { operation: LocalStorageOperation; storageKey: string; cause: unknown }) {
    super(`Failed to ${input.operation} local storage item ${input.storageKey}.`, {
      cause: input.cause
    })
    this.name = 'LocalStorageOperationError'
    this.operation = input.operation
    this.storageKey = input.storageKey
  }
}

const fallbackStorage: Storage = (() => {
  const store = new Map<string, string>()
  return {
    clear: () => store.clear(),
    getItem: (_) => store.get(_) ?? null,
    key: (_) => [...store.keys()].at(_) ?? null,
    get length() {
      return store.size
    },
    removeItem: (_) => store.delete(_),
    setItem: (_, value) => store.set(_, value)
  }
})()

const getStorage = (): Storage =>
  typeof window !== 'undefined' ? window.localStorage : fallbackStorage

const read = (key: string) => {
  try {
    return getStorage().getItem(key)
  } catch (cause) {
    throw new LocalStorageOperationError({ operation: 'read', storageKey: key, cause })
  }
}

const decode = <T>(key: string, guard: LocalStorageGuard<T>, value: string): T => {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!guard(parsed)) throw new TypeError('Stored value does not match the expected shape.')
    return parsed
  } catch (cause) {
    throw new LocalStorageOperationError({ operation: 'decode', storageKey: key, cause })
  }
}

const encode = <T>(key: string, guard: LocalStorageGuard<T>, value: T): string => {
  try {
    if (!guard(value)) throw new TypeError('Value does not match the expected shape.')
    return JSON.stringify(value)
  } catch (cause) {
    throw new LocalStorageOperationError({ operation: 'encode', storageKey: key, cause })
  }
}

export const getLocalStorageItem = <T>(key: string, guard: LocalStorageGuard<T>): T | null => {
  const item = read(key)
  return item === null ? null : decode(key, guard, item)
}

export const setLocalStorageItem = <T>(key: string, value: T, guard: LocalStorageGuard<T>) => {
  const valueToSet = encode(key, guard, value)
  try {
    getStorage().setItem(key, valueToSet)
  } catch (cause) {
    throw new LocalStorageOperationError({ operation: 'write', storageKey: key, cause })
  }
}

export const removeLocalStorageItem = (key: string) => {
  try {
    getStorage().removeItem(key)
  } catch (cause) {
    throw new LocalStorageOperationError({ operation: 'remove', storageKey: key, cause })
  }
}

const LOCAL_STORAGE_CHANGE_EVENT = 'dbrowser:local_storage_change'

interface LocalStorageChangeDetail {
  key: string
}

function dispatchLocalStorageChange(key: string) {
  if (typeof window === 'undefined') return
  try {
    window.dispatchEvent(
      new CustomEvent<LocalStorageChangeDetail>(LOCAL_STORAGE_CHANGE_EVENT, {
        detail: { key }
      })
    )
  } catch (cause) {
    throw new LocalStorageOperationError({ operation: 'notify', storageKey: key, cause })
  }
}

export function useLocalStorage<T>(
  key: string,
  initialValue: T,
  guard: LocalStorageGuard<T>
): [T, (value: T | ((val: T) => T)) => void] {
  const getSnapshot = useCallback(() => {
    try {
      return read(key)
    } catch (error) {
      console.error('[LOCALSTORAGE] Could not read stored value.', error)
      return null
    }
  }, [key])

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const handleStorageChange = (event: StorageEvent) => {
        if (event.key === key) {
          onStoreChange()
        }
      }
      const handleLocalChange = (event: CustomEvent<LocalStorageChangeDetail>) => {
        if (event.detail.key === key) {
          onStoreChange()
        }
      }

      window.addEventListener('storage', handleStorageChange)
      window.addEventListener(LOCAL_STORAGE_CHANGE_EVENT, handleLocalChange as EventListener)
      return () => {
        window.removeEventListener('storage', handleStorageChange)
        window.removeEventListener(LOCAL_STORAGE_CHANGE_EVENT, handleLocalChange as EventListener)
      }
    },
    [key]
  )

  const serializedValue = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const storedValue = useMemo(() => {
    if (serializedValue === null) {
      return initialValue
    }
    try {
      return decode(key, guard, serializedValue)
    } catch (error) {
      console.error('[LOCALSTORAGE] Could not decode stored value.', error)
      return initialValue
    }
  }, [initialValue, key, guard, serializedValue])

  const setValue = useCallback(
    (value: T | ((val: T) => T)) => {
      try {
        let valueToStore: T
        if (typeof value === 'function') {
          // Like the read path, treat an unreadable stored value as the initial
          // value, so a corrupt blob cannot block every later write.
          let currentValue = initialValue
          try {
            currentValue = getLocalStorageItem(key, guard) ?? initialValue
          } catch (error) {
            console.error('[LOCALSTORAGE] Could not read stored value.', error)
          }
          try {
            valueToStore = (value as (val: T) => T)(currentValue)
          } catch (cause) {
            throw new LocalStorageOperationError({
              operation: 'update',
              storageKey: key,
              cause
            })
          }
        } else {
          valueToStore = value
        }
        if (valueToStore === null) {
          removeLocalStorageItem(key)
        } else {
          setLocalStorageItem(key, valueToStore, guard)
        }
        dispatchLocalStorageChange(key)
      } catch (error) {
        console.error('[LOCALSTORAGE] Could not update stored value.', error)
      }
    },
    [initialValue, key, guard]
  )

  return [storedValue, setValue]
}
