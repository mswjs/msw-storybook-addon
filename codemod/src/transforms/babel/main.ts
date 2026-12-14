/**
 * `.storybook/main.{js,ts}` transform.
 *
 * Single responsibility: ensure `'msw-storybook-addon'` is in the
 * `addons` array of the exported Storybook config. The registration is
 * what `npx storybook automigrate csf-factories` reads later to wire the
 * addon into a CSF Next preview.
 *
 * Idempotent: if the entry already exists — as a bare string, a
 * resolver-wrapped call (`getAbsolutePath('msw-storybook-addon')`), or
 * the object form `{ name, options }` — the file isn't touched.
 */

import { types as t } from 'storybook/internal/babel'
import {
  type ConfigFile,
  loadConfig,
  printConfig
} from 'storybook/internal/csf-tools'

const ADDON_PACKAGE = 'msw-storybook-addon'

export function transformMain(source: string): string | null {
  let parsed: ConfigFile
  try {
    parsed = loadConfig(source).parse()
  } catch {
    return null
  }

  // The parser resolves plain objects, `defineMain({...})`-wrapped configs
  // and variable-declared default exports alike. A config of named exports
  // is left alone; another default export, such as `makeConfig()`, is
  // reported.
  const config = parsed._exportsObject
  if (!config) {
    const hasDefaultExport = parsed._ast.program.body.some((stmt) =>
      t.isExportDefaultDeclaration(stmt)
    )
    if (hasDefaultExport) throw cannotAdd('the config is not an object')
    return null
  }

  const addonsNode = parsed.getFieldNode(['addons'])
  const ownAddons = config.properties.find(
    (prop) =>
      (t.isObjectProperty(prop) || t.isObjectMethod(prop)) &&
      keyName(prop) === 'addons'
  )
  const spreads = config.properties.filter((prop) => t.isSpreadElement(prop))

  if (!addonsNode) {
    // `addons` is a method, or a name that cannot be read: refuse rather
    // than guess.
    if (ownAddons) return null
    if (spreads.length === 0) {
      parsed.setFieldValue(['addons'], [ADDON_PACKAGE])
      return printConfig(parsed).code
    }
    // An `addons` written next to a spread replaces the one of the spread,
    // so those are carried forward: `[...(shared.addons ?? []), 'msw-…']`.
    const [spread] = spreads
    if (spreads.length > 1 || !isName(spread.argument)) {
      throw cannotAdd('a spread could hold `addons`')
    }
    config.properties.push(
      t.objectProperty(
        t.identifier('addons'),
        t.arrayExpression([
          t.spreadElement(
            t.logicalExpression(
              '??',
              t.memberExpression(
                t.cloneNode(spread.argument),
                t.identifier('addons')
              ),
              t.arrayExpression([])
            )
          ),
          parsed.valueToNode(ADDON_PACKAGE) as t.Expression
        ])
      )
    )
    return printConfig(parsed).code
  }

  if (!t.isArrayExpression(addonsNode)) {
    // `addons` exists but isn't an array literal (e.g. a spread of a
    // shared list). Refuse rather than guess.
    return null
  }

  if (alreadyHasAddon(addonsNode)) {
    return null
  }

  // A spread after `addons` could replace it.
  if (
    ownAddons &&
    config.properties
      .slice(config.properties.indexOf(ownAddons) + 1)
      .some((prop) => t.isSpreadElement(prop))
  ) {
    throw cannotAdd('a spread after `addons` could replace it')
  }

  // Follow the project's convention: pnpm setups commonly wrap addon
  // entries in a resolver call — `addons: [getAbsolutePath('addon-name')]`.
  // A plain string would not resolve there, so the new entry is wrapped
  // with the same function.
  const wrapper = detectWrapperName(addonsNode)
  if (wrapper) {
    parsed.appendNodeToArray(
      ['addons'],
      t.callExpression(t.identifier(wrapper), [
        parsed.valueToNode(ADDON_PACKAGE) as t.Expression
      ])
    )
  } else {
    parsed.appendValueToArray(['addons'], ADDON_PACKAGE)
  }
  return printConfig(parsed).code
}

function cannotAdd(reason: string): Error {
  return new Error(
    `Could not add '${ADDON_PACKAGE}' to \`addons\` (${reason}); add it yourself.`
  )
}

/** `shared` or `shared.config`: a name that can be read twice. */
function isName(node: t.Node): node is t.Identifier | t.MemberExpression {
  return (
    t.isIdentifier(node) ||
    (t.isMemberExpression(node) && !node.computed && isName(node.object))
  )
}

/** Unwrap an `addons` array entry to the addon package name it refers to.
 *  Handles the bare string, the wrapped call (`getAbsolutePath('pkg')` or
 *  any single-string-argument resolver), and the object form — with either
 *  a string or a wrapped call as `name`. */
function resolveAddonName(el: t.Node): string | null {
  if (t.isStringLiteral(el)) return el.value
  if (
    t.isCallExpression(el) &&
    t.isIdentifier(el.callee) &&
    el.arguments.length === 1 &&
    t.isStringLiteral(el.arguments[0])
  ) {
    return el.arguments[0].value
  }
  if (t.isObjectExpression(el)) {
    const name = findProperty(el, 'name')
    if (name) return resolveAddonName(name.value)
  }
  return null
}

function alreadyHasAddon(arr: t.ArrayExpression): boolean {
  return arr.elements.some(
    (el) => el != null && resolveAddonName(el) === ADDON_PACKAGE
  )
}

/** The resolver function name used by existing entries, if any. */
function detectWrapperName(arr: t.ArrayExpression): string | null {
  for (const el of arr.elements) {
    if (
      el &&
      t.isCallExpression(el) &&
      t.isIdentifier(el.callee) &&
      el.arguments.length === 1 &&
      t.isStringLiteral(el.arguments[0])
    ) {
      return el.callee.name
    }
  }
  return null
}

function keyName(prop: t.ObjectProperty | t.ObjectMethod): string | null {
  const { key } = prop
  return (
    (t.isIdentifier(key) && key.name) ||
    (t.isStringLiteral(key) && key.value) ||
    null
  )
}

function findProperty(
  obj: t.ObjectExpression,
  name: string
): t.ObjectProperty | undefined {
  return obj.properties.find(
    (prop): prop is t.ObjectProperty =>
      t.isObjectProperty(prop) && keyName(prop) === name
  )
}
