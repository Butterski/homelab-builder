# Testing beyond the basics

The everyday commands are in the root `AGENTS.md`. How to write a backend test is in `backend/AGENTS.md`; what to watch for in the frontend is in `frontend/AGENTS.md`.

- The network `homelab-builder_default` is named after the folder of the checkout. In a folder with another name, pass `-p homelab-builder` to `docker compose`.
- `make test-backend` is what CI runs. It builds the test image, runs every package and removes the stack afterwards.
- The frontend container mounts the whole repository, because some tests read files outside `frontend/`.

## Browser tests

`make test-e2e` builds the stack from the checkout as the compose project `hlb-e2e` (images tagged `e2e`, port 3300, no login), runs the specs in `frontend/e2e/` in the Playwright image, and removes the containers and volumes. The three `e2e` images and the Playwright image (several GB) stay, so check the free disk first. A failed test leaves its trace in `frontend/test-results/`.

`helpers.ts` sets up through the API. `prime` switches the local admin to the full interface and marks the running release as seen, because new accounts start in simple mode and the What's new dialog would cover the page. To run one spec again and again, keep the stack up with the commands from the Makefile and call Playwright with the file name.

## Measuring a large build

`scale_bench_test.go` saves, validates and reads 1000 devices against the real hlbIPAM. Use the backend command from the root file with:

```bash
go test ./internal/services/ -run '^$' -bench Scale -benchtime 5x
```

## The app in a browser, without a provider key or a cluster

`cmd/fakellm` is a scripted model provider and `cmd/fakepve` a made-up Proxmox cluster. Both are development tools and are not in the image. Run them beside a stack of their own, so the owner's local database is not touched. This stack and the usual local one both publish port 8080, so stop the usual one first with `docker compose -f docker-compose.local.yml down`, without `-v`.

```bash
docker compose -p hlb-verify -f docker-compose.local.yml up -d --build
docker run -d --name hlb-verify-fakellm --network hlb-verify_default -v "$PWD/backend:/app" -w /app \
  golang:1.25-alpine go run ./cmd/fakellm -delay 140ms
docker run -d --name hlb-verify-fakepve --network hlb-verify_default -v "$PWD/backend:/app" -w /app \
  golang:1.25-alpine go run ./cmd/fakepve
docker run -d --name hlb-verify-vite -p 127.0.0.1:5173:5173 \
  -v "$PWD:/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
  node:22-alpine sh -c "npm install --legacy-peer-deps && npm run dev -- --host 0.0.0.0 --port 5173"
```

- **Chat:** in Settings choose "Other OpenAI-compatible endpoint" with the address `http://hlb-verify-fakellm:8089/v1`, the model `scripted-1` and any key. It answers to words in the message: "nas" proposes a NAS, "ask" asks a question, "skill" reads a skill, "validate" checks the build, "search X" searches the catalog, "slow" writes a long reply, "fail" is a provider error.
- **Proxmox:** connect to `https://hlb-verify-fakepve:8006` with the token from `docker logs hlb-verify-fakepve`. The first test shows the certificate; compare its fingerprint with the log. Restarting the container makes a new certificate, which is how to try the warning about a changed one.

```bash
docker rm -f hlb-verify-vite hlb-verify-fakellm hlb-verify-fakepve
docker compose -p hlb-verify -f docker-compose.local.yml down --rmi local
docker volume rm hlb-verify_local_postgres
```

## Pitfalls

### Pitfall 30: Vite in Docker on Windows needs polling

A bind mount from Windows sends no file events to the container, so Vite keeps serving old modules and a fix seems not to work. Start the dev server with `CHOKIDAR_USEPOLLING=true` there.
