import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { graphStyles } from '../src/client/styles.js'

const pageSource = readFileSync(new URL('../src/client/page.jsx', import.meta.url), 'utf8')
const graphSource = readFileSync(new URL('../src/client/graph.jsx', import.meta.url), 'utf8')
const stylesSource = readFileSync(new URL('../src/client/styles.js', import.meta.url), 'utf8')

// Theme alias tokens verified to exist in the host. Colors in the stylesheet
// must come from this list and from nothing else.
const ALLOWED_TOKENS = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-bg-mask-1',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-brand-primary',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-state-idle-primary',
]

// Tokens every stylesheet revision must use. bg-overlay remains a valid host
// token on the allowlist, but it is no longer required now that the modal scrim
// uses the host mask token (bg-overlay is a raised-surface color and is nearly
// invisible as a light-theme scrim).
const REQUIRED_TOKENS = ALLOWED_TOKENS.filter(token => token !== '--dsw-alias-bg-overlay')

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '')
}

/**
 * Tiny flat-CSS rule reader: returns style rules with their selector, body and
 * enclosing at-rules. It only understands the syntax used in styles.js (no
 * keyframes, no nested style rules), which is enough for static assertions.
 */
function parseRules(text) {
  const source = stripComments(text)
  const rules = []

  function walk(start, end, atRules) {
    let index = start
    while (index < end) {
      while (index < end && /\s/.test(source[index])) index += 1
      if (index >= end) break
      if (source[index] === '}') {
        index += 1
        continue
      }
      let cursor = index
      let parens = 0
      while (cursor < end) {
        const char = source[cursor]
        if (char === '(') parens += 1
        else if (char === ')') parens = Math.max(0, parens - 1)
        else if (parens === 0 && (char === '{' || char === ';')) break
        cursor += 1
      }
      if (cursor >= end) break
      if (source[cursor] === ';') {
        index = cursor + 1
        continue
      }
      const prelude = source.slice(index, cursor).trim()
      let depth = 1
      let close = cursor + 1
      while (close < end && depth > 0) {
        if (source[close] === '{') depth += 1
        else if (source[close] === '}') depth -= 1
        close += 1
      }
      const bodyStart = cursor + 1
      const bodyEnd = Math.max(bodyStart, close - 1)
      if (prelude.startsWith('@')) {
        walk(bodyStart, bodyEnd, [...atRules, prelude])
      } else {
        rules.push({ selector: prelude, body: source.slice(bodyStart, bodyEnd), atRules })
      }
      index = close
    }
  }

  walk(0, source.length, [])
  return rules
}

function splitSelectors(selectorList) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of selectorList) {
    if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1)
    if (char === ',' && depth === 0) {
      if (current.trim() !== '') parts.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  if (current.trim() !== '') parts.push(current.trim())
  return parts
}

function declarations(body) {
  const list = []
  for (const chunk of body.split(';')) {
    const text = chunk.trim()
    if (text === '') continue
    const colon = text.indexOf(':')
    if (colon === -1) continue
    list.push({
      property: text.slice(0, colon).trim().toLowerCase(),
      value: text.slice(colon + 1).trim(),
    })
  }
  return list
}

function propsOf(rule) {
  const map = new Map()
  for (const declaration of declarations(rule.body)) map.set(declaration.property, declaration.value)
  return map
}

const rules = parseRules(graphStyles)
const selectorEntries = rules.flatMap(rule =>
  splitSelectors(rule.selector).map(selector => ({ selector, rule })),
)

function ruleFor(selector) {
  const exact = rules.find(rule => rule.selector.trim() === selector)
  if (exact) return exact
  const entry = selectorEntries.find(item => item.selector === selector)
  return entry ? entry.rule : undefined
}

function mediaRules(pattern, selector) {
  return rules.filter(
    rule =>
      rule.selector === selector && rule.atRules.some(atRule => pattern.test(atRule)),
  )
}

// A full CSS named-color list, matched only in color-bearing declarations so
// ordinary keywords such as "nowrap" or "solid" never trip the check.
const NAMED_COLORS =
  /\b(?:aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|darkblue|darkcyan|darkgoldenrod|darkgray|darkgreen|darkgrey|darkkhaki|darkmagenta|darkolivegreen|darkorange|darkorchid|darkred|darksalmon|darkseagreen|darkslateblue|darkslategray|darkslategrey|darkturquoise|darkviolet|deeppink|deepskyblue|dimgray|dimgrey|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gray|green|greenyellow|grey|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|lightblue|lightcoral|lightcyan|lightgoldenrodyellow|lightgray|lightgreen|lightgrey|lightpink|lightsalmon|lightseagreen|lightskyblue|lightslategray|lightslategrey|lightsteelblue|lightyellow|lime|limegreen|linen|magenta|maroon|mediumaquamarine|mediumblue|mediumorchid|mediumpurple|mediumseagreen|mediumslateblue|mediumspringgreen|mediumturquoise|mediumvioletred|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orange|orangered|orchid|palegoldenrod|palegreen|paleturquoise|palevioletred|papayawhip|peachpuff|peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|skyblue|slateblue|slategray|slategrey|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen)\b/i

const COLOR_PROPERTY =
  /^(?:color|background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|inline|inline-start|inline-end|block|block-start|block-end))?(?:-color)?|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|text-decoration(?:-color)?|caret-color|accent-color|column-rule(?:-color)?|scrollbar-color)$/i

test('graphStyles exports a non-empty stylesheet with the core hooks and verified tokens', () => {
  assert.equal(typeof graphStyles, 'string')
  assert.ok(graphStyles.trim().length > 4000)
  for (const hook of [
    '.tg-page',
    '.tg-graph',
    '.tg-inspector',
    '.tg-overlay',
    '.tg-dialog',
    '.tg-edge-arrow',
    '.tg-edge-hit',
    '.tg-node',
    '.tg-pre',
  ]) {
    assert.ok(graphStyles.includes(hook), 'stylesheet should style ' + hook)
  }

  const used = new Set([...graphStyles.matchAll(/--dsw-[a-z0-9-]+/g)].map(match => match[0]))
  for (const token of used) {
    assert.ok(ALLOWED_TOKENS.includes(token), 'unexpected custom property ' + token)
  }
  for (const token of REQUIRED_TOKENS) {
    assert.ok(used.has(token), 'verified theme token should be used: ' + token)
  }
})

test('stylesheet uses no color literals, named colors, or remote assets', () => {
  const source = stripComments(graphStyles)
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/)
  // "srgb" inside color-mix(in srgb, ...) must not match: the pattern requires rgb( or rgba(.
  assert.doesNotMatch(source, /\brgba?\(/i)
  assert.doesNotMatch(source, /\bhsla?\(/i)
  assert.doesNotMatch(source, /url\s*\(/i)
  assert.doesNotMatch(source, /@import/i)
  assert.doesNotMatch(source, /https?:\/\//i)

  let checked = 0
  for (const rule of rules) {
    for (const declaration of declarations(rule.body)) {
      if (!COLOR_PROPERTY.test(declaration.property)) continue
      checked += 1
      const named = declaration.value.match(NAMED_COLORS)
      assert.equal(
        named,
        null,
        rule.selector + ' uses named color "' + (named && named[0]) + '" in ' + declaration.property,
      )
    }
  }
  assert.ok(checked > 80, 'expected many color declarations to be checked, saw ' + checked)
})

test('every selector is scoped to the .tg-page root', () => {
  assert.ok(rules.length > 80, 'expected a substantial stylesheet, saw ' + rules.length + ' rules')
  for (const entry of selectorEntries) {
    assert.ok(
      entry.selector.startsWith('.tg-page'),
      'unscoped selector (possible global leak): ' + entry.selector,
    )
  }
  assert.doesNotMatch(stripComments(graphStyles), /(^|[\s,}])(?:body|html|:root)\s*[{,]/)
})

test('page shell, graph, inspector, and dialog follow the planned layout', () => {
  const page = propsOf(ruleFor('.tg-page'))
  assert.equal(page.get('display'), 'flex')
  assert.equal(page.get('flex-direction'), 'column')
  assert.equal(page.get('height'), '100%')
  assert.equal(page.get('min-height'), '0')
  assert.equal(page.get('overflow'), 'hidden')
  assert.equal(page.get('background'), 'var(--dsw-alias-bg-base)')
  assert.equal(page.get('color'), 'var(--dsw-alias-label-primary)')

  const body = propsOf(ruleFor('.tg-page .tg-body'))
  assert.equal(body.get('display'), 'flex')
  assert.equal(body.get('flex-direction'), 'row')
  assert.equal(body.get('min-height'), '0')

  const main = propsOf(ruleFor('.tg-page .tg-main'))
  assert.equal(main.get('display'), 'flex')
  assert.equal(main.get('flex-direction'), 'column')
  assert.equal(main.get('min-width'), '0')
  assert.equal(main.get('min-height'), '0')

  const graph = propsOf(ruleFor('.tg-page .tg-graph'))
  assert.equal(graph.get('position'), 'relative')
  assert.equal(graph.get('border-radius'), '14px')
  assert.equal(graph.get('overflow'), 'hidden')
  assert.equal(graph.get('background-color'), 'var(--dsw-alias-bg-layer-1)')

  const inspector = propsOf(ruleFor('.tg-page .tg-inspector'))
  assert.equal(inspector.get('width'), '340px')
  assert.equal(inspector.get('flex'), '0 0 340px')
  assert.equal(inspector.get('overflow-y'), 'auto')
  assert.equal(inspector.get('min-height'), '0')

  const list = propsOf(ruleFor('.tg-page .tg-list'))
  assert.equal(list.get('overflow-y'), 'auto')
  assert.equal(list.get('min-height'), '0')

  const overlay = propsOf(ruleFor('.tg-page .tg-overlay'))
  assert.equal(overlay.get('position'), 'absolute')
  assert.equal(overlay.get('inset'), '0')
  assert.ok(Number(overlay.get('z-index')) > 0)
  assert.equal(overlay.get('background'), 'var(--dsw-alias-bg-mask-1)')

  const dialog = propsOf(ruleFor('.tg-page .tg-dialog'))
  assert.equal(dialog.get('max-width'), '560px')
  assert.equal(dialog.get('max-height'), '80vh')
  assert.equal(dialog.get('overflow'), 'auto')
  assert.match(dialog.get('box-shadow') || '', /var\(--dsw-alias-/)
})

test('original text pre wraps long content and every interactive control has a focus style', () => {
  const pre = propsOf(ruleFor('.tg-page .tg-pre'))
  assert.equal(pre.get('white-space'), 'pre-wrap')
  assert.equal(pre.get('word-break'), 'break-word')
  assert.equal(pre.get('overflow-wrap'), 'anywhere')
  assert.equal(pre.get('font-family'), 'inherit')

  for (const selector of [
    '.tg-page .tg-button:focus-visible',
    '.tg-page .tg-tab:focus-visible',
    '.tg-page .tg-link-button:focus-visible',
    '.tg-page .tg-chip-button:focus-visible',
    '.tg-page .tg-list-row:focus-visible',
    '.tg-page .tg-graph-tool:focus-visible',
    '.tg-page .tg-menu-item:focus-visible',
    '.tg-page .tg-node:focus-visible',
    '.tg-page .tg-select:focus-visible',
    '.tg-page .tg-input:focus-visible',
    '.tg-page .tg-textarea:focus-visible',
    '.tg-page .tg-search:focus-visible',
  ]) {
    const rule = ruleFor(selector)
    assert.ok(rule, 'missing focus rule ' + selector)
    const outline = propsOf(rule).get('outline') || ''
    assert.match(outline, /var\(--dsw-alias-brand-primary\)/, selector + ' should outline with the brand token')
  }

  const edgeFocus = propsOf(ruleFor('.tg-page .tg-edge-hit:focus-visible'))
  assert.match(edgeFocus.get('stroke') || '', /var\(--dsw-alias-brand-primary\)/)
})

test('edge hit paths stay interactive while decorative edges and labels do not capture pointers', () => {
  const hit = propsOf(ruleFor('.tg-page .tg-edge-hit'))
  assert.ok(hit, 'missing .tg-edge-hit rule')
  assert.notEqual(hit.get('pointer-events'), 'none')
  assert.equal(hit.get('pointer-events'), 'stroke')
  assert.equal(hit.get('stroke'), 'transparent')
  assert.equal(hit.get('cursor'), 'pointer')

  const hitFocus = propsOf(ruleFor('.tg-page .tg-edge-hit:focus-visible'))
  assert.match(hitFocus.get('stroke') || '', /var\(--dsw-alias-brand-primary\)/)

  const visible = propsOf(ruleFor('.tg-page .tg-edge'))
  assert.equal(visible.get('pointer-events'), 'none')

  const arrow = propsOf(ruleFor('.tg-page .tg-edge-arrow'))
  assert.ok(arrow, 'missing .tg-edge-arrow rule')
  assert.match(arrow.get('fill') || '', /^var\(--dsw-alias-[a-z0-9-]+\)$/)

  const labels = propsOf(ruleFor('.tg-page .tg-graph-labels'))
  assert.equal(labels.get('pointer-events'), 'none')
  assert.ok(Number(labels.get('z-index')) > 0)

  // A keyboard-focused node must sit above the label overlay but below tools.
  const nodeFocus = propsOf(ruleFor('.tg-page .tg-node:focus-visible'))
  const tools = propsOf(ruleFor('.tg-page .tg-graph-tools'))
  assert.ok(
    Number(nodeFocus.get('z-index')) > Number(labels.get('z-index')),
    'focused nodes must paint above the label overlay',
  )
  assert.ok(
    Number(tools.get('z-index')) > Number(nodeFocus.get('z-index')),
    'graph tools must stay above focused nodes',
  )

  const label = propsOf(ruleFor('.tg-page .tg-edge-label'))
  assert.match(label.get('fill') || '', /var\(--dsw-alias-/)
  assert.equal(label.get('paint-order'), 'stroke')
  assert.match(label.get('stroke') || '', /color-mix\(in srgb, var\(--dsw-alias-/)

  for (const state of ['active', 'selected', 'dimmed']) {
    assert.ok(ruleFor('.tg-page .tg-edge-label-' + state), 'missing label state .tg-edge-label-' + state)
    assert.ok(ruleFor('.tg-page .tg-edge-' + state), 'missing edge state .tg-edge-' + state)
  }
  for (const state of ['selected', 'neighbor', 'dimmed']) {
    assert.ok(
      ruleFor('.tg-page .tg-node.tg-node-' + state),
      'missing node state .tg-node.tg-node-' + state,
    )
  }
})

test('CSS never overrides inline graph coordinates, transforms, or sizes', () => {
  const blocked = ['transform', 'left', 'top', 'width', 'height']
  const nodeRules = selectorEntries.filter(
    entry => {
      const rest = entry.selector.replace(/^\.tg-page\s+/, '')
      return (
        entry.selector.startsWith('.tg-page ') &&
        !/\s/.test(rest) &&
        !rest.includes('::') &&
        !rest.includes('.tg-node-label') &&
        /^\.tg-node(?:-[a-z]+)?(?=[:.]|$)/.test(rest)
      )
    },
  )
  assert.ok(nodeRules.length >= 8, 'expected node presentation rules, saw ' + nodeRules.length)
  for (const entry of nodeRules) {
    const props = propsOf(entry.rule)
    for (const property of blocked) {
      assert.ok(
        !props.has(property),
        entry.selector + ' must not set ' + property + ' (GraphCanvas sets it inline)',
      )
    }
  }

  for (const selector of [
    '.tg-page .tg-graph-world',
    '.tg-page .tg-graph-edges',
    '.tg-page .tg-graph-labels',
  ]) {
    const props = propsOf(ruleFor(selector))
    assert.ok(props.has('position'), selector + ' should be positioned by CSS')
    for (const property of ['transform', 'width', 'height']) {
      assert.ok(
        !props.has(property),
        selector + ' must not set ' + property + ' (GraphCanvas sets it inline)',
      )
    }
  }

  // Node hover/selected states must not use transform to scale (it would move
  // the node because the inline transform also centers it).
  for (const entry of nodeRules) {
    const props = propsOf(entry.rule)
    assert.ok(!props.has('transform'), entry.selector + ' must not use transform')
  }
})

test('responsive stacking, reduced motion, and coarse-pointer rules exist', () => {
  const stackedPattern = /^@media\s*\(max-width:\s*1100px\)/
  const stackedPage = mediaRules(stackedPattern, '.tg-page')[0]
  assert.ok(stackedPage, 'missing 1100px page rule')
  assert.match(stackedPage.body, /overflow-y:\s*auto/)

  const stackedBody = mediaRules(stackedPattern, '.tg-page .tg-body')[0]
  assert.ok(stackedBody, 'missing 1100px body rule')
  assert.match(stackedBody.body, /flex-direction:\s*column/)

  const stackedGraph = mediaRules(stackedPattern, '.tg-page .tg-graph')[0]
  assert.ok(stackedGraph, 'missing 1100px graph rule')
  assert.match(stackedGraph.body, /min-height:\s*420px/)

  const stackedInspector = mediaRules(stackedPattern, '.tg-page .tg-inspector')[0]
  assert.ok(stackedInspector, 'missing 1100px inspector rule')
  assert.match(stackedInspector.body, /width:\s*100%/)
  assert.match(stackedInspector.body, /max-width:\s*none/)

  const phone = rules.filter(rule => rule.atRules.some(atRule => /max-width:\s*640px/.test(atRule)))
  assert.ok(phone.some(rule => rule.selector === '.tg-page .tg-dialog'))
  assert.ok(phone.some(rule => rule.selector === '.tg-page .tg-search'))
  assert.ok(phone.some(rule => rule.selector.includes('.tg-filter-field')))
  assert.ok(phone.some(rule => rule.selector.includes('.tg-toolbar-actions')))

  const coarse = rules.filter(rule => rule.atRules.some(atRule => /pointer:\s*coarse/.test(atRule)))
  assert.ok(coarse.length > 0, 'missing coarse-pointer sizing rules')
  const coarseSearch = coarse.find(rule => rule.selector === '.tg-page .tg-search')
  assert.ok(coarseSearch)
  assert.match(coarseSearch.body, /font-size:\s*16px/)

  const coarseClose = coarse.find(
    rule => rule.selector === '.tg-page .tg-dialog .tg-dialog-close',
  )
  assert.ok(coarseClose, 'missing coarse-pointer override for the dialog close button')
  assert.ok(
    Number.parseFloat(propsOf(coarseClose).get('height') || '0') >= 36,
    'dialog close button should get a touch-sized height on coarse pointers',
  )
  assert.equal(
    propsOf(ruleFor('.tg-page .tg-dialog .tg-dialog-close')).get('height'),
    '28px',
    'desktop keeps its compact dialog close button',
  )

  const reduced = rules.filter(rule =>
    rule.atRules.some(atRule => /prefers-reduced-motion:\s*reduce/.test(atRule)),
  )
  assert.ok(reduced.length > 0, 'missing prefers-reduced-motion rules')
  assert.match(reduced.map(rule => rule.body).join('\n'), /transition-duration:\s*0\.001ms/)
})

test('wide-but-short desktop viewports scroll the page instead of clipping the graph', () => {
  const shortPattern = /^@media\s*\(min-width:\s*1101px\)\s*and\s*\(max-height:\s*800px\)/
  const shortRules = rules.filter(rule => rule.atRules.some(atRule => shortPattern.test(atRule)))
  assert.ok(shortRules.length >= 3, 'missing short-height desktop fallback rules')

  const shortPage = shortRules.find(rule => rule.selector === '.tg-page')
  assert.ok(shortPage, 'missing short-height page rule')
  const shortPageProps = propsOf(shortPage)
  assert.equal(shortPageProps.get('overflow-y'), 'auto')
  assert.equal(shortPageProps.get('overflow-x'), 'hidden')

  const shortBody = shortRules.find(rule => rule.selector === '.tg-page .tg-body')
  assert.ok(shortBody, 'missing short-height body rule')
  const shortBodyProps = propsOf(shortBody)
  assert.equal(shortBodyProps.get('flex'), '1 1 0', 'body should still grow to fill free space')
  const bodyMinHeight = Number.parseFloat(shortBodyProps.get('min-height') || '0')
  assert.ok(bodyMinHeight >= 280, 'body floor must cover the graph min-height, saw ' + bodyMinHeight)

  const shortOverlay = shortRules.find(rule => rule.selector === '.tg-page .tg-overlay')
  assert.ok(shortOverlay, 'missing short-height overlay rule')
  assert.equal(propsOf(shortOverlay).get('position'), 'fixed')

  // Normal desktop keeps the non-scrolling shell with a flex-filling body; the
  // fallback must stay scoped to wide viewports so it never fights the <=1100px
  // stacked layout or the overlay fixed rule already declared there.
  const basePage = propsOf(ruleFor('.tg-page'))
  assert.equal(basePage.get('overflow'), 'hidden')
  const baseBody = propsOf(ruleFor('.tg-page .tg-body'))
  assert.equal(baseBody.get('flex'), '1 1 0')
  assert.equal(baseBody.get('min-height'), '0')
  assert.equal(propsOf(ruleFor('.tg-page .tg-overlay')).get('position'), 'absolute')
  for (const rule of shortRules) {
    assert.ok(
      !rule.atRules.some(atRule => /max-width:/.test(atRule)),
      'short-height fallback must be scoped to wide viewports',
    )
  }
})

test('TopicGraphPage imports graphStyles and renders it inside the root .tg-page element', () => {
  assert.match(pageSource, /import\s*\{\s*graphStyles\s*\}\s*from\s*['"]\.\/styles\.js['"]/)
  const rootAt = pageSource.indexOf('<div className="tg-page">')
  assert.ok(rootAt !== -1, 'root .tg-page element not found')
  const styleAt = pageSource.indexOf('<style>{graphStyles}</style>')
  assert.ok(styleAt > rootAt, '<style>{graphStyles}</style> must be rendered inside .tg-page')
  assert.ok(
    !pageSource.slice(rootAt, styleAt).includes('</div>'),
    'the style element must be a direct child of the root, before any closing div',
  )
  assert.equal((pageSource.match(/<style[\s>]/g) || []).length, 1, 'only one style element expected')
  assert.doesNotMatch(pageSource, /document\.body\.appendChild|createElement\(['"]style['"]\)/)

  // The styles module stays a pure string export: no imports, no DOM access.
  assert.doesNotMatch(stylesSource, /^\s*import\s/m)
  assert.doesNotMatch(stylesSource, /document\.|window\./)
  assert.doesNotMatch(graphStyles, /<style|<\/style/i)
})

test('GraphCanvas renders edge labels in a non-interactive overlay above the node buttons', () => {
  const edgesSvgAt = graphSource.indexOf('className="tg-graph-edges"')
  const nodeButtonsAt = graphSource.indexOf('className={className}')
  const labelsSvgAt = graphSource.indexOf('className="tg-graph-labels"')
  assert.ok(edgesSvgAt !== -1, 'edges svg not found')
  assert.ok(nodeButtonsAt !== -1, 'node buttons not found')
  assert.ok(labelsSvgAt !== -1, 'label overlay svg not found')
  assert.ok(edgesSvgAt < nodeButtonsAt, 'edges are drawn before the node buttons')
  assert.ok(nodeButtonsAt < labelsSvgAt, 'label overlay must come after the node buttons')

  const edgesSection = graphSource.slice(edgesSvgAt, nodeButtonsAt)
  assert.ok(edgesSection.includes('tg-edge-hit'), 'hit paths remain in the edges svg')
  assert.ok(edgesSection.includes('tg-edge-arrow'), 'arrow marker remains in the edges svg')
  assert.ok(!edgesSection.includes('<text'), 'edge labels must not stay below the node buttons')

  const overlaySection = graphSource.slice(labelsSvgAt)
  assert.ok(overlaySection.includes('<text'), 'label overlay renders text elements')
  assert.ok(overlaySection.includes('edgeLabelClassFor(edgeStateClass(item))'))
  assert.ok(overlaySection.includes('pointerEvents="none"'))
  assert.ok(overlaySection.includes('aria-hidden="true"'))
})

test('selected, neighbor, dimmed, and status hooks are styled', () => {
  for (const selector of [
    '.tg-page .tg-node.tg-node-selected',
    '.tg-page .tg-node.tg-node-neighbor',
    '.tg-page .tg-node.tg-node-dimmed',
    '.tg-page .tg-list-row-selected',
    '.tg-page .tg-badge-status.tg-status-success',
    '.tg-page .tg-badge-status.tg-status-partial',
    '.tg-page .tg-badge-status.tg-status-failed',
    '.tg-page .tg-badge-status.tg-status-empty',
    '.tg-page .tg-badge-status.tg-status-not-generated',
    '.tg-page .tg-notice-error',
    '.tg-page .tg-notice-warn',
    '.tg-page .tg-notice-info',
    '.tg-page .tg-banner-error',
    '.tg-page .tg-banner-warn',
    '.tg-page .tg-tab-active',
    '.tg-page .tg-progress-bar',
    '.tg-page .tg-graph-tools',
    '.tg-page .tg-graph-empty',
    '.tg-page .tg-graph-limited',
    '.tg-page .tg-qa-card',
    '.tg-page .tg-batch-row-selected',
    '.tg-page .tg-radio',
    '.tg-page .tg-job-usage',
    '.tg-page .tg-job-usage-label',
    '.tg-page .tg-job-usage-detail',
    '.tg-page .tg-usage-detail',
  ]) {
    assert.ok(ruleFor(selector), 'missing style rule for ' + selector)
  }

  const dimmed = propsOf(ruleFor('.tg-page .tg-node.tg-node-dimmed'))
  assert.ok(Number(dimmed.get('opacity')) > 0.3 && Number(dimmed.get('opacity')) < 1)
  const selected = propsOf(ruleFor('.tg-page .tg-node.tg-node-selected'))
  assert.match(selected.get('border-color') || '', /var\(--dsw-alias-brand-primary\)/)
  assert.match(selected.get('background') || '', /color-mix\(in srgb, var\(--dsw-alias-brand-primary\)/)

  for (const selector of [
    '.tg-page .tg-badge-status.tg-status-empty',
    '.tg-page .tg-badge-excluded',
    '.tg-page .tg-badge-job.tg-job-status-cancelled',
  ]) {
    assert.equal(
      propsOf(ruleFor(selector)).get('color'),
      'var(--dsw-alias-label-secondary)',
      selector + ' should use label-secondary for readable idle-state contrast',
    )
  }
})
