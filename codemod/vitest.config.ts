import { defineConfig } from 'vitest/config'
import * as csfTools from 'storybook/internal/csf-tools'

// The codemod has one set of transforms per csf-tools generation, and
// neither can be imported on the other Storybook. Like the CLI, the tests
// pick theirs by whether csf-tools has `parseModule`, which Storybook 11 added.
const transforms = 'parseModule' in csfTools ? 'estree' : 'babel'

export default defineConfig({
  root: __dirname,
  test: {
    include: [`__tests__/${transforms}/**/*.test.ts`],
    environment: 'node',
  },
})
