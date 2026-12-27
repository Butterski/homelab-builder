.PHONY: help up down test test-backend test-frontend test-e2e helm-docs clean

help:
	@echo "Available commands:"
	@echo "  make up             - Build and start the whole stack (docker-compose.yml)"
	@echo "  make down           - Stop the stack"
	@echo "  make test           - Run all tests (backend + frontend) in Docker"
	@echo "  make test-backend   - Run all backend Go tests in Docker (PostgreSQL + hlbIPAM)"
	@echo "  make test-frontend  - Type-check and run the Vitest suite in a Node container"
	@echo "  make test-e2e       - Build the stack as project hlb-e2e on port 3300, run the Playwright specs, tear it down"
	@echo "  make helm-docs      - Regenerate the Helm chart README from values.yaml"
	@echo "  make clean          - Stop the stack and delete its volumes"

up:
	docker compose up -d --build

down:
	docker compose down

test: test-backend test-frontend

# Starts a throwaway PostgreSQL and hlbIPAM, then runs `go test ./...` for the
# backend in a container. This is the same compose file CI uses.
test-backend:
	docker compose -f docker-compose.test.yml up --build --abort-on-container-exit --exit-code-from backend-test; \
	status=$$?; docker compose -f docker-compose.test.yml down; exit $$status

# node_modules lives in a named volume, so nothing is installed on the host.
test-frontend:
	docker run --rm -v "$(CURDIR):/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
		node:22-alpine sh -c "npm ci --legacy-peer-deps && npx tsc -b && npx vitest run"

# Browser tests. The stack is built from this checkout as the compose project
# hlb-e2e (images tagged e2e, so `latest` stays untouched) and the specs run in
# the Playwright image on its network. The stack and its volumes are removed
# whatever the outcome. node_modules of the Playwright container is an anonymous
# volume (npm ci starts from scratch anyway), so it goes with the container and
# never touches frontend/node_modules on the host.
E2E = FRONTEND_PORT=3300 HLBUILDER_TAG=e2e docker compose -p hlb-e2e -f docker-compose.yml -f docker-compose.e2e.yml
PLAYWRIGHT_VERSION = $(shell node -p "require('./frontend/package.json').devDependencies['@playwright/test']" 2>/dev/null || sed -n 's/.*"@playwright\/test": *"\([^"]*\)".*/\1/p' frontend/package.json)

test-e2e:
	status=0; \
	$(E2E) up -d --build || status=$$?; \
	if [ $$status -eq 0 ]; then \
	  for i in $$(seq 1 60); do curl -fsS http://localhost:3300/health >/dev/null 2>&1 && break; sleep 2; done; \
	  docker run --rm --network hlb-e2e_default --ipc=host -e CI=1 -e E2E_BASE_URL=http://frontend \
	    -v "$(CURDIR)/frontend:/work" -v /work/node_modules -w /work \
	    mcr.microsoft.com/playwright:v$(PLAYWRIGHT_VERSION)-noble \
	    sh -c "npm ci --legacy-peer-deps && npx tsc -p tsconfig.e2e.json && npx playwright test; s=\$$?; chown -R $$(id -u):$$(id -g) test-results playwright-report 2>/dev/null; exit \$$s" || status=$$?; \
	fi; \
	$(E2E) down -v; exit $$status

# The chart README is generated from values.yaml and README.md.gotmpl.
helm-docs:
	docker run --rm -v "$(CURDIR)/charts/homelab-builder:/src" --entrypoint=/usr/local/bin/python \
		waer/doxy-helm:latest /app/main.py -f /src/values.yaml -o /src/README.md -c /src -t /src/README.md.gotmpl

clean:
	docker compose down -v
