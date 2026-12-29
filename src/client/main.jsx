import React from 'react'
import { LOCALE_NS, PANEL_ID } from '../shared/contract.js'
import { createTransport } from './rpc.js'
import { createFocusBus } from './focus-bus.js'
import { createNavigator } from './navigation.js'
import { en, zh, makeT } from './locales.js'
import { TopicGraphPage } from './page.jsx'

export const inject = ['slots', 'connection', 'locale', 'layout', 'uiWorkspace']

/**
 * Original 16px node-and-link glyph. It paints with `currentColor`, so the
 * sidebar row can tint it for active and inactive states without any asset.
 */
function SidebarIcon({ size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M5.2 5.2 8 8m2.8-2.8L8 8m-2.8 2.8L8 8m2.8 2.8L8 8"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <circle cx="4.5" cy="4.5" r="1.6" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="11.5" cy="4.5" r="1.6" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="4.5" cy="11.5" r="1.6" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="11.5" cy="11.5" r="1.6" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="8" cy="8" r="1.9" fill="currentColor" />
    </svg>
  )
}

/**
 * Build the session-header shortcut bound to the plugin locale service. The
 * label subscribes with `useSyncExternalStore`, so switching DSH language
 * updates the tooltip and accessible name without re-registering the slot.
 */
function createHeaderAction(localeService) {
  function subscribe(listener) {
    return localeService.subscribe(listener)
  }

  function getActiveLocale() {
    return localeService.getLocale().active
  }

  return function HeaderAction({ onOpen }) {
    const active = React.useSyncExternalStore(subscribe, getActiveLocale, getActiveLocale)
    const label = makeT(active)('headerAction')
    const [hovered, setHovered] = React.useState(false)
    const [focused, setFocused] = React.useState(false)
    const highlighted = hovered || focused

    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={onOpen}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 28,
          height: 28,
          padding: 0,
          border: `1px solid ${highlighted ? 'var(--dsw-alias-border-l2)' : 'transparent'}`,
          borderRadius: 6,
          background: highlighted ? 'var(--dsw-alias-bg-layer-1)' : 'transparent',
          color: highlighted
            ? 'var(--dsw-alias-brand-primary)'
            : 'var(--dsw-alias-label-secondary)',
          boxShadow: focused ? '0 0 0 2px var(--dsw-alias-brand-primary)' : 'none',
          cursor: 'pointer',
          lineHeight: 1,
          transition: 'background-color 120ms ease, color 120ms ease, border-color 120ms ease',
        }}
      >
        <SidebarIcon size={16} />
      </button>
    )
  }
}

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh, en }), 'topic-graph: dictionaries')

  const transport = createTransport(ctx.connection)
  const focusBus = createFocusBus()
  const navigator = createNavigator(ctx, focusBus)
  const HeaderAction = createHeaderAction(ctx.locale)

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 20,
        label: () => makeT(ctx.locale.getLocale().active)('panel'),
      },
      SidebarIcon,
    ),
  )

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
      },
      function TopicGraphMain() {
        return (
          <TopicGraphPage
            transport={transport}
            focusBus={focusBus}
            navigator={navigator}
            locale={ctx.locale}
          />
        )
      },
    ),
  )

  ctx.slots.inject('conversation.session.header.utilities', () =>
    ctx.slots.register(
      {
        name: 'conversation.session.header.utilities',
        id: 'topic-graph-open',
        order: 30,
        inject: sessionId => ({
          onOpen: () => {
            focusBus.request({ sessionId })
            ctx.layout.selectPanel(PANEL_ID)
          },
        }),
      },
      HeaderAction,
    ),
  )
}
