import { definePreviewAddon } from 'storybook/internal/csf'
import { createPreviewAnnotations, type SetupFunction } from './addon'
export { type SetupFunction, type SetupOptions } from './addon'
export { type MswApi } from './types'

export default function addonMsw(setup?: SetupFunction) {
  return definePreviewAddon(createPreviewAnnotations(setup))
}
