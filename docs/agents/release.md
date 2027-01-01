# Releases and the Helm chart

The owner decides when to release. A push to `master` builds and publishes the images (`docker_publish.yml`), and after them the chart if its version is new.

## Releasing the app

1. Set the version in `frontend/package.json`, `frontend/package-lock.json` and `backend/internal/version/version.go`. A test fails when the first and the last differ.
2. Add the release at the top of `RELEASES` in `frontend/src/features/whats-new/lib/releases.ts`. Without notes the What's new dialog shows nothing for the version, and notes for a version that is not running are shown to nobody.
3. Update the sentence in `frontend/src/features/landing/pages/landing-page.tsx` that says what the version adds. It prints the running version in front of it.
4. If chart users should get the new version, raise `version` in `charts/homelab-builder/Chart.yaml` and run `make helm-docs`.
5. Tag the commit when the owner asks for the release. The tags so far are bare (`1.7.0`) and publish nothing, because the workflow listens for `v*.*.*`. The images carry only `latest` and `sha-<commit>`.

## The chart

`charts/homelab-builder/` installs the frontend, backend, hlbIPAM and PostgreSQL on Kubernetes.

- Only a new `version` in `Chart.yaml` is published, so raise it with every change to the chart. CI sets `appVersion` to the released commit, which selects the `sha-<commit>` images.
- The chart's README is generated. Edit `values.yaml` or `README.md.gotmpl`, then run `make helm-docs`.
- `chart_test.yml` lints and installs the chart on pull requests, once per values file in `charts/homelab-builder/ci/`.

## Change together

| Change | In the chart |
|---|---|
| A new environment variable of the backend | `templates/backend-deployment.yaml` or `homelab-builder.backendOptionalEnv`, and `values.yaml` |
| `listen 80` or `http://backend:8080` in `frontend/nginx.conf` | the `nginx-config` init container in `templates/frontend-deployment.yaml`, which rewrites both |
