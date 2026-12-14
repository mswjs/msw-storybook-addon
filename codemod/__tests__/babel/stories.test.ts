import { describe, expect, it } from 'vitest'
import { transformStory } from '../../src/transforms/babel/stories'
import { dedent } from 'ts-dedent'

// Each test pins the full `transformStory` result as an inline snapshot so
// the exact rewrite (parameters.msw -> beforeEach({ msw }), other params
// preserved) and the skip behaviour are reviewable in the diff.

describe('transformStory', () => {
  it('returns null when the file has no parameters.msw (idempotent)', () => {
    const src = dedent`
      import type { Meta, StoryObj } from '@storybook/react-vite'
      const meta: Meta = { title: 'X' }
      export default meta
      export const Foo: StoryObj = { args: { x: 1 } }
    `
    expect(transformStory(src).code).toBeNull()
  })

  it('returns null when the file already uses beforeEach({ msw }) (idempotent)', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        beforeEach({ msw }) {
          msw.use(http.get('/u', () => HttpResponse.json({})))
        }
      }
    `
    expect(transformStory(src).code).toBeNull()
  })

  it('migrates CSF3 story with parameters.msw.handlers (array)', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        parameters: {
          msw: {
            handlers: [
              http.get('/u', () => HttpResponse.json({ name: 'A' })),
            ],
          },
        },
      }
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        beforeEach({ msw }) {
          msw.use(http.get('/u', () => HttpResponse.json({ name: 'A' })))
        }
      }"
    `)
  })

  it('migrates CSF3 meta-level parameters.msw', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      const meta = {
        title: 'X',
        parameters: {
          msw: { handlers: [http.get('/u', () => HttpResponse.json({}))] },
        },
      }
      export default meta
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      const meta = {
        title: 'X',

        beforeEach({ msw }) {
          msw.use(http.get('/u', () => HttpResponse.json({})))
        }
      }
      export default meta"
    `)
  })

  it('migrates legacy array form parameters: { msw: [...handlers] }', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        parameters: {
          msw: [
            http.get('/u', () => HttpResponse.json({})),
          ],
        },
      }
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        beforeEach({ msw }) {
          msw.use(http.get('/u', () => HttpResponse.json({})))
        }
      }"
    `)
  })

  it('flattens named-object handlers into msw.use(...)', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        parameters: {
          msw: {
            handlers: {
              user: [http.get('/u', () => HttpResponse.json({}))],
              product: http.get('/p', () => HttpResponse.json({})),
            },
          },
        },
      }
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        beforeEach({ msw }) {
          msw.use(
            http.get('/u', () => HttpResponse.json({})),
            http.get('/p', () => HttpResponse.json({}))
          )
        }
      }"
    `)
  })

  it('preserves other parameters keys', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        parameters: {
          layout: 'centered',
          msw: { handlers: [http.get('/u', () => HttpResponse.json({}))] },
        },
      }
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        beforeEach({ msw }) {
          msw.use(http.get('/u', () => HttpResponse.json({})))
        },

        parameters: {
          layout: 'centered'
        }
      }"
    `)
  })

  it('drops an empty parameters.msw without emitting a beforeEach', () => {
    const src = dedent`
      export default { title: 'X' }
      export const Foo = {
        parameters: {
          layout: 'centered',
          msw: [],
        },
      }
    `
    expect(transformStory(src)).toMatchInlineSnapshot(`
      {
        "code": "export default { title: 'X' }
      export const Foo = {
        parameters: {
          layout: 'centered'
        },
      }",
        "skippedStories": [],
      }
    `)
  })

  it('skips a story whose beforeEach already exists', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        beforeEach() { /* user logic */ },
        parameters: {
          msw: { handlers: [http.get('/u', () => HttpResponse.json({}))] },
        },
      }
    `
    expect(transformStory(src)).toMatchInlineSnapshot(`
      {
        "code": null,
        "skippedStories": [
          {
            "reason": "existing-before-each",
            "story": "Foo",
          },
        ],
      }
    `)
  })

  it('skips an unrecognised parameters.msw shape', () => {
    const src = dedent`
      export default { title: 'X' }
      export const Foo = {
        parameters: { msw: someExternalThing },
      }
    `
    expect(transformStory(src)).toMatchInlineSnapshot(`
      {
        "code": null,
        "skippedStories": [
          {
            "reason": "unrecognized-shape",
            "story": "Foo",
          },
        ],
      }
    `)
  })

  it('preserves TypeScript type annotations (satisfies)', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      import type { Meta, StoryObj } from '@storybook/react-vite'
      const meta = { title: 'X' } satisfies Meta<unknown>
      export default meta
      type Story = StoryObj<typeof meta>
      export const Foo: Story = {
        parameters: {
          msw: { handlers: [http.get('/u', () => HttpResponse.json({}))] },
        },
      }
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      import type { Meta, StoryObj } from '@storybook/react-vite'
      const meta = { title: 'X' } satisfies Meta<unknown>
      export default meta
      type Story = StoryObj<typeof meta>
      export const Foo: Story = {
        beforeEach({ msw }) {
          msw.use(http.get('/u', () => HttpResponse.json({})))
        }
      }"
    `)
  })

  it('migrates parameters.msw in CSF factory files (preview.meta / meta.story)', () => {
    const src = dedent`
      import preview from '../../../.storybook/preview'
      import { http, HttpResponse } from 'msw'

      const meta = preview.meta({
        title: 'Pages/HomePage',
        parameters: {
          layout: 'fullscreen',
          msw: {
            handlers: [http.get('/x', () => HttpResponse.json({}))],
          },
        },
      })

      export const Default = meta.story()

      export const WithParams = meta.story({
        parameters: {
          msw: [http.get('/y', () => HttpResponse.json({}))],
        },
      })
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import preview from '../../../.storybook/preview'
      import { http, HttpResponse } from 'msw'

      const meta = preview.meta({
        title: 'Pages/HomePage',

        beforeEach({ msw }) {
          msw.use(http.get('/x', () => HttpResponse.json({})))
        },

        parameters: {
          layout: 'fullscreen'
        }
      })

      export const Default = meta.story()

      export const WithParams = meta.story({
        beforeEach({ msw }) {
          msw.use(http.get('/y', () => HttpResponse.json({})))
        }
      })"
    `)
  })

  it('migrates the v1-style Foo.story = { parameters: { msw: ... } } annotation', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = () => null
      Foo.story = {
        name: 'Custom name',
        parameters: {
          msw: { handlers: [http.get('/u', () => HttpResponse.json({}))] },
        },
      }
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = () => null
      Foo.story = {
        name: 'Custom name'
      }

      Foo.beforeEach = ({ msw }) => {
        msw.use(http.get('/u', () => HttpResponse.json({})))
      };"
    `)
  })

  it('drops a v1-style Foo.story annotation entirely when it empties', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = () => null
      Foo.story = {
        parameters: {
          msw: [http.get('/u', () => HttpResponse.json({}))],
        },
      }
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = () => null
      Foo.beforeEach = ({ msw }) => {
        msw.use(http.get('/u', () => HttpResponse.json({})))
      };"
    `)
  })

  it('skips a CSF2 story that already has a beforeEach annotation', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = () => null
      Foo.beforeEach = ({ msw }) => {}
      Foo.parameters = {
        msw: [http.get('/u', () => HttpResponse.json({}))],
      }
    `
    expect(transformStory(src)).toMatchInlineSnapshot(`
      {
        "code": null,
        "skippedStories": [
          {
            "reason": "existing-before-each",
            "story": "Foo",
          },
        ],
      }
    `)
  })

  it('migrates CSF2-style Foo.parameters = { msw: ... } annotation', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = () => null
      Foo.parameters = {
        msw: { handlers: [http.get('/u', () => HttpResponse.json({}))] },
      }
    `
    expect(transformStory(src).code).toMatchInlineSnapshot(`
      "import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = () => null
      Foo.beforeEach = ({ msw }) => {
        msw.use(http.get('/u', () => HttpResponse.json({})))
      };"
    `)
  })

  it('migrates a story that spreads another story of the file', () => {
    const src = dedent`
      export default { title: 'X' }
      export const Default = {
        parameters: { msw: { handlers: [ok] } },
      }
      export const Failing = {
        ...Default,
        parameters: { msw: { handlers: [error] } },
      }
    `
    expect(transformStory(src)).toMatchInlineSnapshot(`
      {
        "code": "export default { title: 'X' }
      export const Default = {
        beforeEach({ msw }) {
          msw.use(ok)
        }
      }
      export const Failing = {
        ...Default,

        beforeEach({ msw }) {
          msw.use(error)
        },

        parameters: {}
      }",
        "skippedStories": [],
      }
    `)
  })

  it('migrates a story that spreads the parameters of another story', () => {
    const src = dedent`
      export default { title: 'X' }
      export const Default = {
        parameters: { layout: 'centered', msw: { handlers: [ok] } },
      }
      export const Failing = {
        ...Default,
        parameters: { ...Default.parameters, msw: { handlers: [error] } },
      }
    `
    expect(transformStory(src)).toMatchInlineSnapshot(`
      {
        "code": "export default { title: 'X' }
      export const Default = {
        beforeEach({ msw }) {
          msw.use(ok)
        },

        parameters: {
          layout: 'centered'
        }
      }
      export const Failing = {
        ...Default,

        beforeEach({ msw }) {
          msw.use(error)
        },

        parameters: {
          ...Default.parameters
        }
      }",
        "skippedStories": [],
      }
    `)
  })

  it('migrates a story that spreads an import', () => {
    const src = dedent`
      import { Base, sharedParameters } from './base.stories'
      export default { title: 'X' }
      export const Foo = {
        ...Base,
        parameters: { msw: { handlers: [ok] } },
      }
      export const Bar = {
        parameters: {
          ...sharedParameters,
          msw: { handlers: [error] },
        },
      }
    `
    expect(transformStory(src)).toMatchInlineSnapshot(`
      {
        "code": "import { Base, sharedParameters } from './base.stories'
      export default { title: 'X' }
      export const Foo = {
        ...Base,

        beforeEach({ msw }) {
          msw.use(ok)
        },

        parameters: {}
      }
      export const Bar = {
        beforeEach({ msw }) {
          msw.use(error)
        },

        parameters: {
          ...sharedParameters
        }
      }",
        "skippedStories": [],
      }
    `)
  })

  it('leaves the file alone when a skipped story would inherit the beforeEach of the meta', () => {
    const src = dedent`
      import { errorHandlers } from './handlers'
      export default {
        title: 'X',
        parameters: { msw: { handlers: [ok] } },
      }
      export const Failing = {
        parameters: { msw: { handlers: errorHandlers } },
      }
    `
    expect(transformStory(src)).toEqual({
      code: null,
      skippedStories: [{ story: 'Failing', reason: 'unrecognized-shape' }]
    })
  })

  it('skips a story that spreads an object of the file with a beforeEach', () => {
    const src = dedent`
      export default { title: 'X' }
      const base = { args: {} }
      const withReset = { ...base, beforeEach() { reset() } }
      export const Foo = {
        ...withReset,
        parameters: { msw: { handlers: [ok] } },
      }
    `
    expect(transformStory(src)).toEqual({
      code: null,
      skippedStories: [{ story: 'Foo', reason: 'existing-before-each' }]
    })
  })

  it('skips a story with a spread after parameters.msw', () => {
    const after = dedent`
      export default { title: 'X' }
      export const Default = { args: {} }
      export const Foo = {
        parameters: { msw: { handlers: [ok] } },
        ...Default,
      }
    `
    const inside = dedent`
      export default { title: 'X' }
      export const Foo = {
        parameters: { msw: { handlers: [ok] }, ...shared },
      }
    `
    for (const src of [after, inside]) {
      expect(transformStory(src)).toEqual({
        code: null,
        skippedStories: [{ story: 'Foo', reason: 'unrecognized-shape' }]
      })
    }
  })

  it('skips a story whose parameters.msw is a method', () => {
    const src = dedent`
      import { http, HttpResponse } from 'msw'
      export default { title: 'X' }
      export const Foo = {
        parameters: {
          msw() {
            return [http.get('/u', () => HttpResponse.json({}))]
          },
        },
      }
    `
    expect(transformStory(src)).toEqual({
      code: null,
      skippedStories: [{ story: 'Foo', reason: 'unrecognized-shape' }]
    })
  })

  it('skips a story with a beforeEach that spreads a story with handlers', () => {
    const story = (b: string) => dedent`
      export default { title: 'X' }
      export const A = { parameters: { msw: { handlers: [ok] } } }
      ${b}
    `
    for (const src of [
      story('export const B = { ...A, beforeEach: () => { setup() } }'),
      story('export const B = { beforeEach: () => { setup() }, ...A }'),
      story('const mid = { ...A }\nexport const B = { ...mid, beforeEach() {} }')
    ]) {
      expect(transformStory(src)).toEqual({
        code: null,
        skippedStories: [{ story: 'B', reason: 'existing-before-each' }]
      })
    }
  })

  it('skips a story that spreads an object of the file with parameters.msw', () => {
    const src = dedent`
      export default { title: 'X', parameters: { msw: { handlers: [ok] } } }
      const base = { parameters: { msw: { handlers: [error] } } }
      export const A = { ...base }
    `
    expect(transformStory(src)).toEqual({
      code: null,
      skippedStories: [{ story: 'A', reason: 'unrecognized-shape' }]
    })
  })

  it('skips a CSF2 story with a spread in its parameters', () => {
    const story = (parameters: string) => dedent`
      export default { title: 'X' }
      export const Foo = () => null
      Foo.parameters = ${parameters}
    `
    for (const src of [
      story('{ ...shared, msw: [ok] }'),
      story('{ msw: [ok], ...shared }')
    ]) {
      expect(transformStory(src)).toEqual({
        code: null,
        skippedStories: [{ story: 'Foo', reason: 'unrecognized-shape' }]
      })
    }
  })

  it('drops an empty parameters.msw next to a spread', () => {
    const src = dedent`
      export default { title: 'X' }
      export const Foo = { ...Base, parameters: { msw: [] } }
      export const Bar = { parameters: { ...shared, msw: { handlers: [] } } }
    `
    const { code, skippedStories } = transformStory(src)
    expect(skippedStories).toEqual([])
    expect(code).not.toContain('msw')
    expect(code).not.toContain('beforeEach')
  })

  it('skips a handler that is null', () => {
    const src = dedent`
      export default { title: 'X' }
      export const Foo = {
        parameters: { msw: { handlers: { auth: null } } },
      }
    `
    expect(transformStory(src)).toEqual({
      code: null,
      skippedStories: [{ story: 'Foo', reason: 'unrecognized-shape' }]
    })
  })

  it('migrates a story that spreads the meta', () => {
    const src = dedent`
      const meta = { title: 'X', parameters: { msw: { handlers: [ok] } } }
      export default meta
      export const A = { ...meta, parameters: { msw: { handlers: [error] } } }
      export const B = { ...meta, args: {} }
    `
    const { code, skippedStories } = transformStory(src)
    expect(skippedStories).toEqual([])
    expect(code).toContain('msw.use(ok)')
    expect(code).toContain('msw.use(error)')
    expect(code).not.toContain('handlers')
  })
})
