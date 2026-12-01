import { isCommonAssetRequest } from 'msw'
import type { ProjectAnnotations, Renderer } from 'storybook/internal/types'
import type { MswApi } from './types'

export type SetupFunction = () => MswApi | Promise<MswApi>

function isCommonStorybookRequest(request: Request) {
  return /\.eot$|\.mdx$|sb-common-assets|__webpack_hmr|iframe.html|sb-vite|@vite|@react-refresh|\/virtual:|\.stories\./.test(
    request.url,
  )
}

export const defaultSetup: SetupFunction = async () => {
  const { setupWorker } = await import('msw/browser')
  const worker = setupWorker()

  await worker.start({
    quiet: true,
    onUnhandledRequest(request, print) {
      if (isCommonAssetRequest(request) || isCommonStorybookRequest(request)) {
        return
      }

      print.warning()
    },
  })

  return worker
}

let mswInstancePromise: Promise<MswApi> | undefined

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

      // Docs pages run several stories' `beforeEach` at once, so share the
      // pending setup rather than starting a worker for each of them.
      context.msw = await (mswInstancePromise ??= Promise.resolve(setup()))

      return () => {
        context.msw?.resetHandlers()
      }
    },
  }
}
