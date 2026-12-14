/**
 * Story-file transform.
 * Migrates `parameters.msw.handlers` (and its legacy shapes) into a
 * `beforeEach: ({ msw }) => { msw.use(...) }` annotation. Idempotent: a
 * file that no longer carries `parameters.msw` is left untouched.
 * Only shapes the transform can prove safe are rewritten:
 *   - `RequestHandler[]` (legacy array form)
 *   - `{ handlers: RequestHandler[] }`
 *   - `{ handlers: Record<string, RequestHandler | RequestHandler[]> }`
 * Anything else (custom keys, dynamic values, etc.) is skipped while
 * the user gets a warning to migrate by hand.
 * Metas and stories in CSF3, CSF factories and CSF2 (post-export
 * `Story.parameters = ...` annotations) are handled.
 */

import {
  arrayList,
  type CsfFile,
  type CsfObject,
  type CsfObjectTarget,
  detachedTextOf,
  type ESTree as E,
  type ESTreeNode,
  isIdentifier,
  itemText,
  loadCsf,
  objectList,
  objectProperty,
  parseExpression,
  printCsf,
  reindent,
  removeFromList,
  resolveIdentifierInit,
  SourceEditor,
  textOf,
  unwrapExpression
} from 'storybook/internal/csf-tools'

/** Why a story was left alone. The CLI phrases its guidance per reason. */
export type SkipReason = 'unrecognized-shape' | 'existing-before-each'

export interface SkippedStory {
  story: string
  reason: SkipReason
}

export interface StoryTransformResult {
  /** Transformed source, or null when no changes were needed. */
  code: string | null
  /** Stories we refused to migrate, with the reason. The CLI surfaces
   *  these as warnings so the user can migrate them themselves. */
  skippedStories: SkippedStory[]
}

const MSW_PATH = ['parameters', 'msw']

export function transformStory(source: string): StoryTransformResult {
  let parsed: CsfFile
  try {
    parsed = loadCsf(source, {
      makeTitle: (title?: string) => title || 'default'
    }).parse()
  } catch {
    // Not parseable as CSF — leave alone.
    return { code: null, skippedStories: [] }
  }

  // From the last story to the first. A story can only spread one declared
  // above it, as in `{ ...Default, parameters: { msw } }`, so it is migrated
  // before `Default` gets a `beforeEach` that it would seem to inherit.
  const objects = [...parsed.objects()]
  const skipped: SkippedStory[] = []
  for (const object of [...objects].reverse()) {
    const reason = migrateObject(parsed, object, objects)
    if (reason) skipped.unshift({ story: storyName(object.target), reason })
  }
  // All or nothing. The addon applies a `parameters.msw` that is left
  // behind before every `beforeEach`, so the handlers a skipped story
  // inherits from a migrated meta or story would win over its own.
  const code = skipped.length === 0 ? printCsf(parsed).code : source
  return { code: code === source ? null : code, skippedStories: skipped }
}

function storyName(target: CsfObjectTarget): string {
  return 'exportName' in target ? target.exportName : 'meta'
}

/**
 * Migrate a meta or story: a CSF3 or CSF factory object literal, or a CSF2
 * story whose `Story.parameters = ...` and `Story.beforeEach = ...`
 * assignments are its fields. Returns why it was skipped, if it was.
 */
function migrateObject(
  parsed: CsfFile,
  object: CsfObject,
  objects: CsfObject[]
): SkipReason | undefined {
  // The objects of this file that the story spreads give it their
  // `parameters.msw` and `beforeEach`. One that is not a story or the meta
  // keeps its `parameters.msw`, as only those are migrated.
  const spreads = spreadObjects(parsed.program, object.node)
  const own = new Set(objects.map(({ node }) => node))
  if (spreads.some((node) => !own.has(node) && mswValueOf(node))) {
    return 'unrecognized-shape'
  }
  const ownBeforeEach = object.inspect(['beforeEach']).kind === 'value'
  const beforeEach =
    ownBeforeEach ||
    spreads.some((node) => objectProperty(node, 'beforeEach') != null)

  // `parameters.msw` must be written out in the object or a CSF2
  // assignment; one the object could only get from a spread is not ours
  // to touch.
  const parameters = object.inspect(['parameters'])
  const written =
    parameters.kind === 'value'
      ? parameters.node.type === 'ObjectExpression' &&
        objectProperty(parameters.node, 'msw') != null
      : mswValueOf(object.node) != null
  if (!written) {
    // The story it spreads gets a `beforeEach`, which the story's own
    // would replace, or be replaced by.
    const inherits = spreads.some((node) => mswValueOf(node))
    return ownBeforeEach && inherits ? 'existing-before-each' : undefined
  }

  // A spread after `parameters.msw` could shadow it, so it may not be the
  // value the story runs with.
  if (spreadFollowsMsw(object.node)) return 'unrecognized-shape'

  const msw = object.inspect(MSW_PATH)
  if (msw.kind !== 'value') return 'unrecognized-shape'

  const handlers = handlersOf(msw.node)
  if (!handlers) return 'unrecognized-shape'

  // An existing `beforeEach` is not overwritten: the user merges the
  // handlers into it. One that a spread of an import could hold cannot be
  // seen, and is replaced like the `parameters.msw` of that spread was.
  if (handlers.length > 0 && beforeEach) return 'existing-before-each'

  // An empty handler list (`msw: []`) has nothing to carry over.
  const migrated = parsed.transaction(() => {
    removeMsw(parsed.editor, object)
    if (handlers.length > 0) {
      object.set(
        ['beforeEach'],
        parseExpression(beforeEachArrow(handlers, parsed.editor))
      )
    }
  })
  return migrated ? undefined : 'unrecognized-shape'
}

/**
 * Remove `parameters.msw`, and with it a `parameters` it leaves empty and a
 * CSF2 `Story.parameters = ...` statement.
 *
 * Next to a spread only the `msw` property is taken out, which csf-tools
 * refuses. In `{ ...Default, parameters: { msw } }` an empty `parameters`
 * has to stay, or the one of the spread would show again. In
 * `parameters: { ...Default.parameters, msw }` an `msw` of the spread shows
 * again, but its handlers apply before the `beforeEach`, so the story's own
 * still win.
 */
export function removeMsw(editor: SourceEditor, object: CsfObject): void {
  const parameters =
    object.node && objectProperty(object.node, 'parameters')?.value
  if (
    parameters?.type !== 'ObjectExpression' ||
    !(hasSpread(object.node!) || hasSpread(parameters))
  ) {
    object.remove(MSW_PATH)
    return
  }
  const msw = objectProperty(parameters, 'msw')!
  removeFromList(editor, objectList(editor, parameters), [msw])
  editor.commit()
}

function hasSpread(obj: E.ObjectExpression): boolean {
  return obj.properties.some((prop) => prop.type === 'SpreadElement')
}

function spreadFollows(obj: E.ObjectExpression, prop: ESTreeNode): boolean {
  const rest = obj.properties.slice(obj.properties.indexOf(prop as never) + 1)
  return rest.some((p) => p.type === 'SpreadElement')
}

/** Whether a spread comes after `parameters`, or after `msw` inside it. */
export function spreadFollowsMsw(obj: E.ObjectExpression | undefined): boolean {
  const parameters = obj && objectProperty(obj, 'parameters')
  if (!obj || !parameters) return false
  if (spreadFollows(obj, parameters)) return true
  if (parameters.value.type !== 'ObjectExpression') return false
  const msw = objectProperty(parameters.value, 'msw')
  return msw != null && spreadFollows(parameters.value, msw)
}

/** The object literals of this file that `obj` spreads, as in
 *  `{ ...base, parameters }`, and the ones those spread. */
function spreadObjects(
  program: E.Program,
  obj: E.ObjectExpression | undefined,
  seen = new Set<string>()
): E.ObjectExpression[] {
  return (obj?.properties ?? []).flatMap((prop) => {
    if (prop.type !== 'SpreadElement' || !isIdentifier(prop.argument)) {
      return []
    }
    const { name } = prop.argument
    if (seen.has(name)) return []
    seen.add(name)
    const init = resolveIdentifierInit(program, name)
    const node = init && unwrapExpression(init)
    if (node?.type !== 'ObjectExpression') return []
    return [node, ...spreadObjects(program, node, seen)]
  })
}

/** The value of `parameters.msw` written in an object literal. */
export function mswValueOf(
  obj: E.ObjectExpression | undefined
): ESTreeNode | undefined {
  const parameters = obj && objectProperty(obj, 'parameters')?.value
  if (parameters?.type !== 'ObjectExpression') return undefined
  return objectProperty(parameters, 'msw')?.value
}

/**
 * The source of each expression to spread into `msw.use(...)`, or null if
 * the shape isn't one we know how to migrate. Array elements keep the
 * comments that lead them; continuation lines are dedented.
 *
 * `inspect` returns a copy of the value, so it is parsed into an editor of
 * its own to read the comments around its elements.
 */
export function handlersOf(value: ESTreeNode): string[] | null {
  const editor = new SourceEditor(`(${textOf(value)})`)
  const [statement] = editor.program.body as [E.ExpressionStatement]
  return extractHandlers(editor, statement.expression)
}

function extractHandlers(
  editor: SourceEditor,
  value: ESTreeNode
): string[] | null {
  // Legacy array form: `parameters: { msw: [...handlers] }`
  if (value.type === 'ArrayExpression') return arrayHandlers(editor, value)
  if (value.type !== 'ObjectExpression') return null

  // Object form: `parameters: { msw: { handlers: ... } }`
  const handlers = objectProperty(value, 'handlers')?.value
  if (handlers?.type === 'ArrayExpression') {
    return arrayHandlers(editor, handlers)
  }
  if (handlers?.type !== 'ObjectExpression') return null

  // `handlers: { name1: h, name2: [h, h] }` — flatten the values.
  const out: string[] = []
  for (const prop of handlers.properties) {
    if (!isPlainProperty(prop)) return null
    if (prop.value.type === 'ArrayExpression') {
      const elements = arrayHandlers(editor, prop.value)
      if (!elements) return null
      out.push(...elements)
    } else if (isHandlerLike(prop.value)) {
      out.push(detachedTextOf(prop.value))
    } else {
      return null
    }
  }
  return out
}

/** Sources of an array's elements, or null if one is not handler-like. */
function arrayHandlers(
  editor: SourceEditor,
  arr: E.ArrayExpression
): string[] | null {
  // Spreads like `...sharedHandlers` flow through as written.
  const handlerLike = arr.elements.every(
    (el) => el != null && (el.type === 'SpreadElement' || isHandlerLike(el))
  )
  if (!handlerLike) return null
  const list = arrayList(editor, arr)
  return list.items.map((item) => itemText(editor, list, item))
}

/**
 * Anything that can sensibly be spread into `msw.use(...)`: calls,
 * identifiers, member expressions, conditionals, etc. Literal primitives
 * are rejected so we don't migrate something obviously wrong.
 */
function isHandlerLike(node: ESTreeNode): boolean {
  return !(
    node.type === 'Literal' &&
    (node.raw === 'null' ||
      typeof node.value === 'string' ||
      typeof node.value === 'number' ||
      typeof node.value === 'boolean')
  )
}

// -------- source builders
//
// New code is built as text indented from column zero; csf-tools and
// `reindent` move it to where it goes, leaving the content of string and
// template literals alone.

/** `({ msw }) => { msw.use(...handlers) }`, in the style of the file. */
export function beforeEachArrow(
  handlers: string[],
  { indent: step, semicolons }: SourceEditor
): string {
  const use = reindent(callText('msw.use', handlers, step), '', step)
  return `({ msw }) => {\n${step}${use}${semicolons ? ';' : ''}\n}`
}

/**
 * `callee(args)`: a single argument stays on the line of the call, more
 * arguments go one per line.
 */
export function callText(callee: string, args: string[], step: string): string {
  if (args.length === 0) return `${callee}()`
  if (args.length === 1 && !/^\s*\/[/*]/.test(args[0])) {
    return `${callee}(${args[0]})`
  }
  const lines = args.map((arg) => `${step}${reindent(arg, '', step)}`)
  return `${callee}(\n${lines.join(',\n')}\n)`
}

/** A `key: value` property: not a spread, method, getter or setter. */
function isPlainProperty(prop: E.ObjectPropertyKind): prop is E.ObjectProperty {
  return prop.type === 'Property' && prop.kind === 'init' && !prop.method
}
