import { isCommonAssetRequest } from 'msw'
import type { ProjectAnnotations, Renderer } from 'storybook/internal/types'
import { getBasePath } from './base-path'
import type { MswApi } from './types'

export interface SetupOptions {
  /**
   * URL path prefix Storybook is served from, normalized to start and end with `/`.
   * Prefix the worker script URL with it when Storybook isn't served from the root.
   */
  basePath: string
}

export type SetupFunction = (
  options: SetupOptions
) => MswApi | Promise<MswApi>

function isCommonStorybookRequest(request: Request) {
  return /\.eot$|\.mdx$|sb-common-assets|__webpack_hmr|iframe.html|sb-vite|@vite|@react-refresh|\/virtual:|\.stories\./.test(
    request.url,
  )
}

export const defaultSetup: SetupFunction = async ({ basePath }) => {
  const { setupWorker } = await import('msw/browser')
  const worker = setupWorker()

  await worker.start({
    quiet: true,
    serviceWorker: {
      url: new URL('mockServiceWorker.js', new URL(basePath, location.origin))
        .pathname
    },
    onUnhandledRequest(request, print) {
      if (isCommonAssetRequest(request) || isCommonStorybookRequest(request)) {
        return
      }

      print.warning()
    },
  })

  return worker
}

let mswInstance: MswApi | undefined

export function createPreviewAnnotations(
  setup: SetupFunction = defaultSetup,
): ProjectAnnotations<Renderer> {
  return {
    async beforeEach(context) {
      // Loaders run before `beforeEach`. If `mswLoader()` has already put a
      // worker on the context (CSF 3.0 projects also get these annotations
      // when the addon is listed in `main.ts`), reuse it instead of starting
      // another one.
      if (context.msw != null) {
        return
      }

      if (mswInstance == null) {
        mswInstance = await setup({ basePath: getBasePath() })
      }

      context.msw = mswInstance

      return () => {
        context.msw?.resetHandlers()
      }
    },
  }
}
