export const BASE_PATH_GLOBAL = '__MSW_STORYBOOK_BASE_PATH__'

export const ROOT_BASE_PATH = '/'

declare global {
  var __MSW_STORYBOOK_BASE_PATH__: string | undefined
}

/**
 * The URL path prefix Storybook is served from, normalized to start and end with `/`.
 */
export function getBasePath(): string {
  return globalThis[BASE_PATH_GLOBAL] ?? ROOT_BASE_PATH
}
