import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import ts from 'typescript'
import pkg from '../package.json' with { type: 'json' }

const ROOT = join(import.meta.dir, '..')

const PURE = ['src/text.ts', 'src/model.ts', 'src/match.ts']

const PACKAGES = ['es-hangul']

const ERRORS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError'])

const BANNED: [host: RegExp, allowed: string[], why: string][] = [
  [/anidb\.net/, [], 'AniDB bans clients that ask it directly; its titles come from the Anime-Lists mirror'],
  [/namu\.wiki/, [], 'Namuwiki is CC BY-NC-SA and its robots.txt forbids crawling'],
  [/pixiv\.net|pximg\.net/, [], 'pixiv forbids crawlers'],
  [
    /anilist\.co\b|themoviedb\.org|tmdb\.org/,
    ['src/client/pictures.ts'],
    "AniList's and TMDB's terms forbid storing their data; only a consumer's own request in src/client/pictures.ts reaches them",
  ],
]

const cache = new Map<string, ts.SourceFile>()

function files(...patterns: string[]): string[] {
  return patterns.flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT })]).sort()
}

function parsed(path: string): ts.SourceFile {
  let source = cache.get(path)
  if (!source) {
    source = ts.createSourceFile(path, readFileSync(join(ROOT, path), 'utf8'), ts.ScriptTarget.Latest, true)
    cache.set(path, source)
  }
  return source
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  node.forEachChild((child) => walk(child, visit))
}

function line(source: ts.SourceFile, node: ts.Node | number): number {
  return source.getLineAndCharacterOfPosition(typeof node === 'number' ? node : node.getStart(source)).line + 1
}

function commentsOf(path: string): string[] {
  const source = parsed(path)
  const text = source.getFullText()
  const found = new Map<number, string>()
  const note = (ranges: ts.CommentRange[] | undefined) => {
    for (const range of ranges ?? []) found.set(range.pos, text.slice(range.pos, range.end))
  }
  const visit = (node: ts.Node) => {
    note(ts.getLeadingCommentRanges(text, node.getFullStart()))
    note(ts.getTrailingCommentRanges(text, node.getEnd()))
    for (const child of node.getChildren(source)) visit(child)
  }
  visit(source)
  return [...found].map(([at, comment]) => `${path}:${line(source, at)} ${comment.split('\n')[0]}`)
}

function textsOf(path: string): [text: string, line: number][] {
  const source = parsed(path)
  const out: [string, number][] = []
  walk(source, (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) out.push([node.text, line(source, node)])
  })
  return out
}

function messageOf(node: ts.Expression | undefined): string | undefined {
  if (node && ts.isStringLiteralLike(node)) return node.text
  if (node && ts.isTemplateExpression(node)) return node.head.text
  return undefined
}

function specifiersOf(path: string): string[] {
  const out: string[] = []
  walk(parsed(path), (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      out.push(ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : '(computed)')
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments
      out.push(specifier && ts.isStringLiteral(specifier) ? specifier.text : '(computed)')
    } else if (ts.isImportTypeNode(node)) {
      const { argument } = node
      out.push(
        ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal) ? argument.literal.text : '(computed)',
      )
    }
  })
  return out
}

function closure(entry: string): { modules: string[]; outside: string[] } {
  const modules = new Set<string>()
  const outside: string[] = []
  const queue = [entry]
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    if (modules.has(path)) continue
    modules.add(path)
    for (const specifier of specifiersOf(path)) {
      const target = specifier.startsWith('.') ? normalize(join(dirname(path), specifier)) : specifier
      if (target.startsWith('src/client/') || PURE.includes(target)) queue.push(target)
      else if (!target.startsWith('node:') && !PACKAGES.includes(target)) outside.push(`${path} imports ${target}`)
    }
  }
  return { modules: [...modules].sort(), outside }
}

test('first-party code carries no comments: names and tests say what it means', () => {
  expect(files('src/**/*.ts', 'tests/**/*.ts').flatMap(commentsOf)).toEqual([])
})

test('an error thrown for the user starts with aninames:', () => {
  const paths = files('src/**/*.ts')
  const errors = new Set(ERRORS)
  const extendsError = (node: ts.ClassLikeDeclaration) =>
    node.heritageClauses?.some((clause) => clause.types.some((type) => errors.has(type.expression.getText())))
  for (const path of paths) {
    walk(parsed(path), (node) => {
      if (ts.isClassDeclaration(node) && node.name && extendsError(node)) errors.add(node.name.text)
    })
  }
  const found: string[] = []
  for (const path of paths) {
    const source = parsed(path)
    walk(source, (node) => {
      const thrown =
        ts.isNewExpression(node) && ts.isIdentifier(node.expression) && errors.has(node.expression.text)
          ? node.arguments?.[0]
          : ts.isCallExpression(node) &&
              node.expression.kind === ts.SyntaxKind.SuperKeyword &&
              extendsError(ts.findAncestor(node, ts.isClassLike) as ts.ClassLikeDeclaration)
            ? node.arguments[0]
            : undefined
      const message = messageOf(thrown)
      if (message !== undefined && !message.startsWith('aninames:'))
        found.push(`${path}:${line(source, node)} ${message}`)
    })
  }
  expect(found).toEqual([])
})

test('the client runs unchanged on Node and Bun: it imports its own files, the pure text, model and match, node: builtins and es-hangul', () => {
  for (const entry of ['src/client/index.ts', 'src/client/pictures.ts']) expect(closure(entry).outside).toEqual([])
  expect(Object.keys(pkg.dependencies)).toEqual(PACKAGES)
})

test('pictures is an entry point of its own: it imports nothing and a consumer that only searches never loads it', () => {
  expect(specifiersOf('src/client/pictures.ts')).toEqual([])
  expect(closure('src/client/index.ts').modules).not.toContain('src/client/pictures.ts')
})

test('no code asks a site whose terms forbid it', () => {
  const found: string[] = []
  for (const path of files('src/**/*.ts')) {
    for (const [text, at] of textsOf(path)) {
      for (const [host, allowed, why] of BANNED) {
        if (host.test(text) && !allowed.includes(path)) found.push(`${path}:${at} ${text}: ${why}`)
      }
    }
  }
  expect(found).toEqual([])
})

test('a source yields the names it found: generated names come from the build', () => {
  const found = files('src/sources/*.ts').flatMap((path) =>
    textsOf(path)
      .filter(([text]) => text === 'generated')
      .map(([, at]) => `${path}:${at}`),
  )
  expect(found).toEqual([])
})
