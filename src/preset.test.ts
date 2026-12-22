import { describe, expect, it } from 'vitest'
import { previewHead } from './preset'

describe('previewHead', () => {
  it.each([
    { name: 'no base path', head: '<meta>', basePath: undefined, expected: '<meta>' },
    { name: 'root base path', head: '<meta>', basePath: '/', expected: '<meta>' },
    { name: 'undefined head', head: undefined, basePath: '/', expected: '' },
    {
      name: 'nested base path',
      head: '<meta>',
      basePath: '/__storybook/',
      expected:
        '<meta><script>globalThis.__MSW_STORYBOOK_BASE_PATH__ = "/__storybook/"</script>'
    },
    {
      name: 'base path closing the script',
      head: '',
      basePath: '/</script>/',
      expected:
        '<script>globalThis.__MSW_STORYBOOK_BASE_PATH__ = "/\\u003c/script>/"</script>'
    }
  ])('$name', ({ head, basePath, expected }) => {
    expect(previewHead(head, { basePath })).toBe(expected)
  })
})
