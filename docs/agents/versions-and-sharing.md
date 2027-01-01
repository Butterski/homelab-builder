# Versions, share links and the gallery

Sources: `backend/internal/services/` (`build_versions.go`, `build_service.go`, `gallery_service.go`, `share_preview.go`), `backend/internal/preview/`, `frontend/src/features/versions/`, `frontend/src/features/gallery/`, `features/builder/pages/shared-build-page.tsx`.

## Versions

- A version is a `SyncGraphInput` with settings, kind and plan (`build_versions`).
- A checkpoint is taken before a save when the newest version is older than 15 minutes, before every Apply and before every restore. The newest 50 are kept, plus up to 100 named versions. An empty build, a rename and a startup conversion take none. A refused save rolls its checkpoint back.
- A restore replaces graph, kind, plan and settings and keeps the project's name. It and a gallery copy save through `SaveSnapshotTx`, because a normal save refuses rack overlaps that an old version may hold.
- Comparing two versions reuses the review of a proposal: `startVersionComparison` sets `proposalPreview`, so nothing can be saved during it (pitfall 23).

## Share links

- Everything returned to a share link, the read and the answer to a save, goes through `asSharedView`. A new endpoint that serves a shared build uses it too (pitfall 19).
- A save through an editable link never changes the kind or the plan.
- The shared page builds its own save (`handleSave` in `shared-build-page.tsx`), apart from `getBuildData` in the store. A field that is saved goes into both, or a save through an editable link wipes it. No test covers this.

## Gallery

- Submitting stores a sanitised snapshot and a small diagram. Lists read only the diagram, because decoding every snapshot made the page slow.
- An admin approves entries. An instance without login has no admin, so nothing is approved there.
- Public answers leave out the moderation note and the build id.

## Link previews

A crawler reads only the HTML, so the title, description and picture of `/shared/<uuid>` and `/gallery` have to be in it. nginx serves `meta-shell.html` there and includes `/api/share-meta` through SSI. The picture is drawn by `internal/preview`; its cache is checked with a read of `id, revision` before the build is loaded.

## Pitfalls

### Pitfall 19: A share link hides little, on purpose

`asSharedView` removes `gaming_plan.uplink.public_host`, which is the owner's home address on the Internet, and the owner's id. Nothing else is removed there, because an editable link saves the whole graph back, and a detail left out of the read would be wiped by the next save. The gallery is where a build is sanitised.

### Pitfall 52: A gallery snapshot is sanitised, and a copy gets fresh ids

`sanitizeForGallery` drops what names the owner or their things: inventory keys, `proxmox_node`, `proxmox_vmid`, notes, `public_ip`, `wan_ip`, MAC addresses, comments on ports and interfaces, the public host, and every setting but `local_domain` and `tags`. It also replaces the labels of reservations. A new detail that identifies the owner or their network has to be added there. A copy goes through `remapSyncInput`, which gives every device, guest and part a new id and rewrites what points at them (`parent_id`, cable ends, `virtual_network`, the disks of pools).

### Pitfall 53: `meta-shell.html` belongs only to `/shared/` and `/gallery`

`scripts/prerender.mjs` writes it: the app shell without its own title and tags, and with an SSI include before `</head>`. Served anywhere else, the include reaches the browser as a comment and the page has no title. `/api/share-meta` is `internal` and gets the path of the page as `X-Original-URI`. A regex `location` that contains `{36}` has to be quoted, or nginx does not start.
