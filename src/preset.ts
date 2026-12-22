import { BASE_PATH_GLOBAL, ROOT_BASE_PATH } from './base-path'

interface PresetOptions {
  basePath?: string
}

export function previewHead(
  head: string | undefined,
  options: PresetOptions
): string {
  const { basePath } = options

  if (basePath == null || basePath === ROOT_BASE_PATH) {
    return head ?? ''
  }

  // Escape `<` so the value can't close the inline script.
  const value = JSON.stringify(basePath).replace(/</g, '\\u003c')

  return `${head ?? ''}<script>globalThis.${BASE_PATH_GLOBAL} = ${value}</script>`
}
