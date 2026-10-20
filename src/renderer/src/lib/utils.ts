// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { type CxOptions, cx } from 'class-variance-authority'
import { extendTailwindMerge } from 'tailwind-merge'

// The theme's extra font sizes (index.css). Unregistered, tailwind-merge reads
// text-2xs as a colour and drops it next to text-muted-foreground.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ['2xs', '3xs', '4xs', '5xs'] } } })

export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs))
}

// Upstream re-exports this from its shared keybindings package.
export function isMacPlatform(platform: string): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform)
}

export function isWindowsPlatform(platform: string): boolean {
  return /^win(dows)?/i.test(platform)
}

export function normalizeSearchText(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

export function getLocalFileManagerName(platform: string): string {
  if (isMacPlatform(platform)) {
    return 'Finder'
  }
  if (isWindowsPlatform(platform)) {
    return 'File Explorer'
  }
  return 'Files'
}

// Upstream branded-id factories (newProjectId, newThreadId, ...) are not ported:
// they depend on its Effect schema contracts. randomUUID drops the Effect hex encoder.
export function randomUUID(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
