# Frontend

Read this after the root `AGENTS.md`. A feature is a folder in `src/features/` with `api/`, `components/`, `hooks/`, `lib/` (pure logic), `pages/`, `store/` and `testing/` (fixtures) as it needs them. Requests go through `src/lib/api.ts`.

The canvas has guides of its own: `docs/agents/builder-store.md` for state, `canvas.md` for drawing, `cables.md` for cables, `layout-engine.md` for placing. Every other screen follows `DESIGN.md` for its look; `docs/agents/pages.md` and `landing-page.md` say how they work.

- `useAuth` reads one state shared by every caller, so `/auth/me` is asked once per page load and a change is seen everywhere.
- The list of builds is one query (`features/builder/api/use-builds.ts`, key `['builds']`), shared by the Projects page, the project switcher, Settings and the profile. A rename or delete in one place is then right in the others. The Config Generator fetches its own list each time it opens.
- The shared build page, the gallery, the diagrams of the static docs and the demo on the landing page draw with the builder's own cards and cables. What the first three show on a card comes from `features/builder/lib/shared-flow.ts`.
- State in the app's chrome is shown with `text-status-ok`, `text-status-warn` and `text-destructive`.

## Tests

Vitest runs in jsdom and needs no backend: API modules are mocked with `vi.mock`. Test a component that reads the builder store on the real store. A double that only calls the selector misses pitfalls 37 and 43.

## Pitfalls

### Pitfall 25: `sr-only` inside a scroll container

Tailwind's `sr-only` is `position: absolute`. In a scrolling list without a positioned ancestor, such a label is laid out against a container further up and can make that one scrollable: labels in the chat's message list once made the whole builder scroll. The element that scrolls has to be `relative`.

### Pitfall 26: Radix `asChild` and a `className` function

`Slot` joins class names as strings. A `NavLink` under `asChild` with `className={({isActive}) => ...}` ends up with the source text of the function as its class. Use `Link`, work out the class and set `aria-current` yourself.

### Pitfall 29: Motion is decoration

The reveal of a proposal, the glide after Polish and the glow after Apply are CSS inside `@media (prefers-reduced-motion: no-preference)`. The state without them is complete: final positions are in the store before anything glides. An automated browser often reports `reduce`, so seeing no animation there is not a bug.

### Pitfall 31: A test that passes alone can time out in the full run

The suite runs every file at once, and CI uses Node 20, which is slower on it than Node 22. `testTimeout` is 15 s for that reason, and the random-network test of the layout engine has a budget of its own. Judge a timing by the whole suite on `node:20-alpine`, not by one file on a newer Node.

### Pitfall 33: A new route needs a line in `nginx.conf`

nginx answers an unknown path with a real 404. A route added to `App.tsx` also goes into the matching `location` in `frontend/nginx.conf` (public, or behind the login). Without it the route works in `vite dev` and is a 404 in the image.

### Pitfall 35: `dark:` follows the operating system, not the theme

The theme is a class on `<html>` plus tokens set by `ThemeProvider`, and Tailwind's `dark:` variant is not tied to that class here: it follows `prefers-color-scheme`. A `dark:text-amber-400` is wrong for someone on a dark system with a light theme. Use tokens (`text-status-warn`, `text-muted-foreground`), which are right in every theme.

### Pitfall 37: A selector hands back the same thing for the same state

Zustand compares what a selector returns with the call before. One that builds a new array or object every time (`state => state.x ?? []`) never settles: React renders until it gives up, and the builder goes blank. Return something that is in the store, or a constant declared outside the component (`NO_CIRCUITS` in `gaming-node-fields.tsx`). Take several values with `useShallow`.

### Pitfall 43: The properties form saves through a plain effect

`NodePropertiesPanel` copies the selected device into its form while rendering, and writes the form back half a second after it changes. Keep that write an ordinary effect with all its dependencies that reads the device from the store by id. In `useEffectEvent` it kept a closure from before the copy, so selecting a device wrote the empty form over it.
