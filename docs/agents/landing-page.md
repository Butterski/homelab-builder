# Landing page, prerendering and nginx

`frontend/src/features/landing/` is what a guest sees at `/` on the public site. The header of `landing.css` states its design rules.

## Who gets it

- Only the public site (`isPublicSite()` in `src/lib/site.ts`, true on `hlbldr.com`). Someone who runs their own copy has no use for a page that explains the product, so a guest there gets `features/auth/pages/welcome-page.tsx`. An instance without login shows neither: its owner lands on the projects page.
- A script in `index.html` makes the same decision before the app starts, so signed-in users and self-hosters never see the landing page flash by. Change it together with `site.ts`.
- To work on the page on another host, open any page with `?landing=on`; `?landing=off` ends it. It shows only to someone who is not signed in, and without `GOOGLE_CLIENT_ID` everyone is, so give the backend a client id or run Vite without a backend.

## Prerendering

`npm run build` ends with `vite build --ssr src/prerender.tsx` and `scripts/prerender.mjs`. The script writes the landing page into `dist/index.html` as `#prerender`, beside an empty `#root`, so a crawler that runs no JavaScript can read all of it. It keeps the plain shell as `dist/app.html` and writes `dist/meta-shell.html` for link previews (pitfall 53). In the browser the copy is removed once the page has drawn itself (`releasePrerender`).

## The demo and the rack

- The demo runs the real planners, cards, cables and layout engine in the browser and saves nothing. It loads when it scrolls near, because it brings React Flow. Its addresses come from `features/landing/lib/demo-addresses.ts`, because no server calculates anything for a guest.
- "Keep this plan" stores the planner's path in `sessionStorage`, and `App.tsx` opens it after sign-in. It follows only a path that starts with `/planner`, so another page that stores one has to be allowed there.
- The ASCII rack is our own renderer. `renderRack` is pure, so the prerendered page holds one still frame. The shape of a cell is in two places that belong together: `.lp-rack` in `landing.css` and `CELL_ASPECT` in the renderer.
- Besides the rack, three blocks move once when they are first seen (`useLive`). With reduced motion, without JavaScript and in the prerendered copy they show their final state.

## nginx

`/` serves `index.html`, the known routes serve `app.html`, `/shared/` and `/gallery` serve `meta-shell.html`, and anything else is a 404. A new route needs a line there (pitfall 33). The Helm chart rewrites `listen 80` and `http://backend:8080` in this file (`release.md`).

## Pitfalls

### Pitfall 32: The landing page is drawn twice

It is drawn once as HTML at build time and once by React, and nobody may see the swap. What differs between the two (the sign-in button, the demo, the star count) is mounted after the first paint (`useMounted`, `DemoSlot`, `useStars`). `LandingPage` has to stay importable without a browser: nothing it imports at the top may touch `window` or pull in the API client, which is why `GoogleLoginButton` is loaded lazily. The frame around the page is `APP_SHELL_CLASS`, shared by `App.tsx` and `src/prerender.tsx`.
