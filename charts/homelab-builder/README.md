# homelab-builder



![Version: 0.1.0](https://img.shields.io/badge/Version-0.1.0-informational?style=flat-square) ![Type: application](https://img.shields.io/badge/Type-application-informational?style=flat-square) ![AppVersion: 5048037](https://img.shields.io/badge/AppVersion-5048037-informational?style=flat-square)



HLBuilder - plan, size and address your homelab (web app, API, IPAM service and PostgreSQL)



**Homepage:** <https://github.com/Butterski/homelab-builder>



## Maintainers

* [Butterski](https://github.com/Butterski)
* [james-otten](https://github.com/james-otten)

## Source Code

* <https://github.com/Butterski/homelab-builder>




## Quick start

The chart will not render without a database password and a JWT secret. Generate them yourself and keep them in a Secret, so they survive upgrades:

```sh
kubectl create secret generic hlb-secrets \
  --from-literal=DB_PASSWORD="$(openssl rand -hex 16)" \
  --from-literal=JWT_SECRET="$(openssl rand -hex 32)" \
  --from-literal=SECRETS_KEY="$(openssl rand -base64 32)"

helm install hlb oci://ghcr.io/butterski/charts/homelab-builder --set secret.existingSecret=hlb-secrets
kubectl port-forward svc/hlb-homelab-builder-frontend 8080:80
```

Or put the values in `secret.data` (see below) if you manage the values file as a secret yourself. `DB_PASSWORD` is used by PostgreSQL on its first start only, so changing it later does not change the database's password.

## What is deployed

| Component | What | Port | State |
| --------- | ---- | ---- | ----- |
| `frontend` | nginx serving the web app, proxying `/api`, `/auth`, `/mcp` and `/health` to the backend | 8080 (Service: 80) | none |
| `backend` | the Go API; creates its schema and seeds its catalogs at start | 8080 | none |
| `ipam` | the stateless IP allocation service | 8081 | none |
| `postgresql` | a single PostgreSQL 17 instance (StatefulSet), or your own with `postgresql.enabled=false` | 5432 | PVC |

Only the frontend needs to be reachable from outside the cluster: expose it with `ingress` or `frontend.service`.

## Login

With `config.googleClientId` empty (the default) **login is disabled and everyone who can reach the app is a full admin** of one shared workspace. That is fine on a trusted network and wrong behind a public ingress. Set a Google OAuth client ID to turn login on; the frontend picks it up from the backend at runtime, so the stock images work.

`config.ginMode` defaults to `release`, which makes `JWT_SECRET` mandatory. `SECRETS_KEY` encrypts the AI provider keys and Proxmox tokens users store; without it those two features stay off when login is enabled.

## Using your own database

```yaml
postgresql:
  enabled: false
externalDatabase:
  host: postgres.example.com
  sslmode: require
  existingSecret: my-db-credentials   # e.g. created by a PostgreSQL operator
  existingSecretPasswordKey: password
```

The user needs to be able to create tables and the `pgcrypto` extension. The backend uses a plain `key=value` connection string, so keep the password to letters and digits.

## Exposing it

```yaml
config:
  googleClientId: 1234.apps.googleusercontent.com
ingress:
  enabled: true
  className: nginx
  hosts: [hlb.example.com]
  tls:
    - secretName: hlb-tls
```

`config.publicAppUrl` is derived from the ingress (https when `tls` is set); set it yourself when TLS ends in front of the cluster. The assistant streams its answers, so with ingress-nginx also set `nginx.ingress.kubernetes.io/proxy-buffering: "off"` and raise the proxy timeouts (see the example in `ingress.annotations`).

## Security defaults

Every container runs as a non-root user with all capabilities dropped, no privilege escalation, a read-only root filesystem and the `RuntimeDefault` seccomp profile. The pods get no Kubernetes API token. Set `networkPolicy.enabled` to restrict who can talk to the backend, IPAM and PostgreSQL.

The stock nginx image runs as root on port 80 and its config proxies to a Service named `backend`. The chart does not ship its own copy of that config. An init container takes the image's `default.conf`, points it at this release's backend Service and moves it to port 8080. If a future image changes those lines, the init container fails with the original config in its log instead of starting a proxy that goes nowhere.

## Versions and upgrades

The chart is published to GitHub's container registry as an OCI artifact, so there is no `helm repo add`. Helm 3.8 or newer installs the newest chart version unless you pass `--version`.

A published chart runs the images built from the commit it was released from (`appVersion`, image tag `sha-<commit>`). Set `backend.image.tag`, `ipam.image.tag` and `frontend.image.tag` to `latest` to follow `master` instead, and keep the three on the same version.

The backend creates and migrates its schema every time it starts, with no locking, so start with one backend replica. PostgreSQL stays on major version 17; a new major version cannot start on an old data directory and needs a dump and restore.

## Values



<h1>nameOverride</h1><p><code> This is to override the chart name</code></p>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[nameOverride](./values.yaml#L2)

</td><td>str</td><td><code>``</code></td><td><p><code> This is to override the chart name</code></p></td></tr>
</table>

<h1>fullnameOverride</h1><p><code> This is to override the full name</code></p>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[fullnameOverride](./values.yaml#L4)

</td><td>str</td><td><code>``</code></td><td><p><code> This is to override the full name</code></p></td></tr>
</table>

<h1>imagePullSecrets</h1><p><code> Image pull secrets for every pod, as a list of objects with a <code>name</code></code></p>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>

</table>

<h1>timezone</h1><p><code> Timezone (<code>TZ</code>) for every container. Empty keeps the image default (UTC)</code></p>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[timezone](./values.yaml#L10)

</td><td>str</td><td><code>``</code></td><td><p><code> Timezone (<code>TZ</code>) for every container. Empty keeps the image default (UTC)</code></p></td></tr>
</table>

<h1>serviceAccount</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[serviceAccount.create](./values.yaml#L14)

</td><td>bool</td><td><code>`True`</code></td><td><p><code> Create a dedicated ServiceAccount for the pods</code></p></td></tr><tr style="" ><td>

[serviceAccount.name](./values.yaml#L16)

</td><td>str</td><td><code>``</code></td><td><p><code> Name of the ServiceAccount. Defaults to the full name when created, <code>default</code> otherwise</code></p></td></tr><tr style="" ><td>

[serviceAccount.automount](./values.yaml#L20)

</td><td>bool</td><td><code>`False`</code></td><td><p><code> Mount the API token into the pods. Nothing in HLBuilder talks to the Kubernetes API</code></p></td></tr>
</table>

<h1>config</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[config.googleClientId](./values.yaml#L24)

</td><td>str</td><td><code>``</code></td><td><p><code> Google OAuth client ID. Leave empty to run with login DISABLED: everyone who can reach the app is a full admin of a single local workspace. Only do that on a trusted network, not behind a public ingress. The frontend reads this from the backend at runtime</code></p></td></tr><tr style="" ><td>

[config.ginMode](./values.yaml#L26)

</td><td>str</td><td><code>`release`</code></td><td><p><code> Gin mode, <code>release</code> or <code>debug</code>. <code>release</code> is required for anything but a local trial and makes <code>secret.data.JWT_SECRET</code> mandatory</code></p></td></tr><tr style="" ><td>

[config.publicAppUrl](./values.yaml#L28)

</td><td>str</td><td><code>``</code></td><td><p><code> Browser-facing URL of the app (e.g. <code>https://hlb.example.com</code>), used in review links sent to MCP clients. Derived from the first <code>ingress.hosts</code> entry when empty</code></p></td></tr><tr style="" ><td>

[config.mcpEnabled](./values.yaml#L30)

</td><td>bool</td><td><code>`True`</code></td><td><p><code> Serve the MCP endpoint at <code>/mcp</code> (requires personal access tokens)</code></p></td></tr><tr style="" ><td>

[config.mcpAllowedOrigins](./values.yaml#L32)

</td><td>str</td><td><code>``</code></td><td><p><code> Comma-separated browser origins allowed to call <code>/mcp</code> cross-origin</code></p></td></tr><tr style="" ><td>

[config.assistantEnabled](./values.yaml#L34)

</td><td>bool</td><td><code>`True`</code></td><td><p><code> Enable the in-app AI assistant (bring your own provider key)</code></p></td></tr><tr style="" ><td>

[config.assistantAllowPrivateEndpoints](./values.yaml#L36)

</td><td>str</td><td><code>``</code></td><td><p><code> Let users point the assistant at private/LAN addresses such as Ollama. Empty keeps the backend's default, which allows it only when login is disabled</code></p></td></tr><tr style="" ><td>

[config.integrationsEnabled](./values.yaml#L38)

</td><td>bool</td><td><code>`True`</code></td><td><p><code> Enable the Proxmox integration</code></p></td></tr><tr style="" ><td>

[config.integrationsAllowPrivateEndpoints](./values.yaml#L40)

</td><td>str</td><td><code>``</code></td><td><p><code> Let the Proxmox integration reach private/LAN addresses. Empty follows <code>assistantAllowPrivateEndpoints</code></code></p></td></tr><tr style="" ><td>

[config.secretsKeyVersion](./values.yaml#L42)

</td><td>int</td><td><code>`1`</code></td><td><p><code> Version of <code>SECRETS_KEY</code>, a number of at least 1. Bump it when you rotate the key</code></p></td></tr>
</table>

<h1>secret</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[secret.existingSecret](./values.yaml#L46)

</td><td>str</td><td><code>``</code></td><td><p><code> Name of an existing Secret to use instead of creating one. It needs the keys <code>DB_PASSWORD</code> and <code>JWT_SECRET</code>, and optionally <code>SECRETS_KEY</code></code></p></td></tr><tr style="" ><td>

[secret.data.DB_PASSWORD](./values.yaml#L52)

</td><td>str</td><td><code>``</code></td><td><p><code> PostgreSQL password. Required unless <code>externalDatabase.existingSecret</code> is used. Use letters and digits: the backend builds its connection string without quoting</code></p></td></tr><tr style="" ><td>

[secret.data.JWT_SECRET](./values.yaml#L54)

</td><td>str</td><td><code>``</code></td><td><p><code> Key that signs login tokens. Required when <code>config.ginMode</code> is <code>release</code>. Use a long random string, e.g. <code>openssl rand -hex 32</code></code></p></td></tr><tr style="" ><td>

[secret.data.SECRETS_KEY](./values.yaml#L56)

</td><td>str</td><td><code>``</code></td><td><p><code> Base64 of 32 random bytes (<code>openssl rand -base64 32</code>). Encrypts stored AI provider keys and Proxmox tokens. Without it the assistant and integrations are disabled when login is enabled. Changing it makes stored keys unreadable</code></p></td></tr>
</table>

<h1>backend</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[backend.image.repository](./values.yaml#L61)

</td><td>str</td><td><code>`ghcr.io/butterski/homelab-builder-backend`</code></td><td><p><code> Backend image repository</code></p></td></tr><tr style="" ><td>

[backend.image.tag](./values.yaml#L63)

</td><td>str</td><td><code>``</code></td><td><p><code> Backend image tag. Defaults to <code>sha-</code> plus the chart appVersion, the commit the chart was released from. Use <code>latest</code> to follow master</code></p></td></tr><tr style="" ><td>

[backend.image.pullPolicy](./values.yaml#L65)

</td><td>str</td><td><code>`IfNotPresent`</code></td><td><p><code> Backend image pull policy</code></p></td></tr><tr style="" ><td>

[backend.replicaCount](./values.yaml#L67)

</td><td>int</td><td><code>`1`</code></td><td><p><code> Number of backend pods. Every pod runs the schema migration at start and has its own rate limiter, so scale up only once the first pod is running</code></p></td></tr><tr style="" ><td>

[backend.waitForDatabase.enabled](./values.yaml#L70)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[backend.resources.requests.cpu](./values.yaml#L79)

</td><td>str</td><td><code>`25m`</code></td><td></td></tr><tr style="" ><td>

[backend.resources.requests.memory](./values.yaml#L80)

</td><td>str</td><td><code>`64Mi`</code></td><td></td></tr><tr style="" ><td>

[backend.resources.limits.memory](./values.yaml#L82)

</td><td>str</td><td><code>`512Mi`</code></td><td></td></tr><tr style="" ><td>

[backend.podSecurityContext.runAsNonRoot](./values.yaml#L85)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[backend.podSecurityContext.runAsUser](./values.yaml#L86)

</td><td>int</td><td><code>`1000`</code></td><td></td></tr><tr style="" ><td>

[backend.podSecurityContext.runAsGroup](./values.yaml#L87)

</td><td>int</td><td><code>`1000`</code></td><td></td></tr><tr style="" ><td>

[backend.podSecurityContext.seccompProfile.type](./values.yaml#L89)

</td><td>str</td><td><code>`RuntimeDefault`</code></td><td></td></tr><tr style="" ><td>

[backend.securityContext.allowPrivilegeEscalation](./values.yaml#L92)

</td><td>bool</td><td><code>`False`</code></td><td></td></tr><tr style="" ><td>

[backend.securityContext.readOnlyRootFilesystem](./values.yaml#L93)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[backend.securityContext.capabilities.drop[0]](./values.yaml#L95)

</td><td>str</td><td><code>`ALL`</code></td><td></td></tr><tr style="" ><td>

[backend.startupProbe.httpGet.path](./values.yaml#L100)

</td><td>str</td><td><code>`/health`</code></td><td></td></tr><tr style="" ><td>

[backend.startupProbe.httpGet.port](./values.yaml#L101)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[backend.startupProbe.periodSeconds](./values.yaml#L102)

</td><td>int</td><td><code>`5`</code></td><td></td></tr><tr style="" ><td>

[backend.startupProbe.failureThreshold](./values.yaml#L103)

</td><td>int</td><td><code>`60`</code></td><td></td></tr><tr style="" ><td>

[backend.livenessProbe.httpGet.path](./values.yaml#L107)

</td><td>str</td><td><code>`/health`</code></td><td></td></tr><tr style="" ><td>

[backend.livenessProbe.httpGet.port](./values.yaml#L108)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[backend.livenessProbe.periodSeconds](./values.yaml#L109)

</td><td>int</td><td><code>`10`</code></td><td></td></tr><tr style="" ><td>

[backend.livenessProbe.timeoutSeconds](./values.yaml#L110)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[backend.livenessProbe.failureThreshold](./values.yaml#L111)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[backend.readinessProbe.httpGet.path](./values.yaml#L115)

</td><td>str</td><td><code>`/health`</code></td><td></td></tr><tr style="" ><td>

[backend.readinessProbe.httpGet.port](./values.yaml#L116)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[backend.readinessProbe.periodSeconds](./values.yaml#L117)

</td><td>int</td><td><code>`10`</code></td><td></td></tr><tr style="" ><td>

[backend.readinessProbe.timeoutSeconds](./values.yaml#L118)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[backend.readinessProbe.failureThreshold](./values.yaml#L119)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[backend.priorityClassName](./values.yaml#L125)

</td><td>str</td><td><code>``</code></td><td><p><code> backend priorityClassName</code></p></td></tr><tr style="" ><td>

[backend.podDisruptionBudget.enabled](./values.yaml#L134)

</td><td>bool</td><td><code>`False`</code></td><td><p><code> Create a PodDisruptionBudget for the backend. With a single replica this blocks node drains</code></p></td></tr><tr style="" ><td>

[backend.podDisruptionBudget.minAvailable](./values.yaml#L136)

</td><td>int</td><td><code>`1`</code></td><td><p><code> Minimum available pods</code></p></td></tr>
</table>

<h1>ipam</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[ipam.image.repository](./values.yaml#L141)

</td><td>str</td><td><code>`ghcr.io/butterski/homelab-builder-ipam`</code></td><td><p><code> IPAM image repository</code></p></td></tr><tr style="" ><td>

[ipam.image.tag](./values.yaml#L143)

</td><td>str</td><td><code>``</code></td><td><p><code> IPAM image tag. Defaults to <code>sha-</code> plus the chart appVersion</code></p></td></tr><tr style="" ><td>

[ipam.image.pullPolicy](./values.yaml#L145)

</td><td>str</td><td><code>`IfNotPresent`</code></td><td><p><code> IPAM image pull policy</code></p></td></tr><tr style="" ><td>

[ipam.replicaCount](./values.yaml#L147)

</td><td>int</td><td><code>`1`</code></td><td><p><code> Number of IPAM pods. The service is stateless and can be scaled freely</code></p></td></tr><tr style="" ><td>

[ipam.resources.requests.cpu](./values.yaml#L153)

</td><td>str</td><td><code>`10m`</code></td><td></td></tr><tr style="" ><td>

[ipam.resources.requests.memory](./values.yaml#L154)

</td><td>str</td><td><code>`16Mi`</code></td><td></td></tr><tr style="" ><td>

[ipam.resources.limits.memory](./values.yaml#L156)

</td><td>str</td><td><code>`128Mi`</code></td><td></td></tr><tr style="" ><td>

[ipam.podSecurityContext.runAsNonRoot](./values.yaml#L159)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[ipam.podSecurityContext.runAsUser](./values.yaml#L160)

</td><td>int</td><td><code>`1000`</code></td><td></td></tr><tr style="" ><td>

[ipam.podSecurityContext.runAsGroup](./values.yaml#L161)

</td><td>int</td><td><code>`1000`</code></td><td></td></tr><tr style="" ><td>

[ipam.podSecurityContext.seccompProfile.type](./values.yaml#L163)

</td><td>str</td><td><code>`RuntimeDefault`</code></td><td></td></tr><tr style="" ><td>

[ipam.securityContext.allowPrivilegeEscalation](./values.yaml#L166)

</td><td>bool</td><td><code>`False`</code></td><td></td></tr><tr style="" ><td>

[ipam.securityContext.readOnlyRootFilesystem](./values.yaml#L167)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[ipam.securityContext.capabilities.drop[0]](./values.yaml#L169)

</td><td>str</td><td><code>`ALL`</code></td><td></td></tr><tr style="" ><td>

[ipam.startupProbe.httpGet.path](./values.yaml#L174)

</td><td>str</td><td><code>`/health`</code></td><td></td></tr><tr style="" ><td>

[ipam.startupProbe.httpGet.port](./values.yaml#L175)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[ipam.startupProbe.periodSeconds](./values.yaml#L176)

</td><td>int</td><td><code>`2`</code></td><td></td></tr><tr style="" ><td>

[ipam.startupProbe.failureThreshold](./values.yaml#L177)

</td><td>int</td><td><code>`30`</code></td><td></td></tr><tr style="" ><td>

[ipam.livenessProbe.httpGet.path](./values.yaml#L181)

</td><td>str</td><td><code>`/health`</code></td><td></td></tr><tr style="" ><td>

[ipam.livenessProbe.httpGet.port](./values.yaml#L182)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[ipam.livenessProbe.periodSeconds](./values.yaml#L183)

</td><td>int</td><td><code>`10`</code></td><td></td></tr><tr style="" ><td>

[ipam.livenessProbe.timeoutSeconds](./values.yaml#L184)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[ipam.livenessProbe.failureThreshold](./values.yaml#L185)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[ipam.readinessProbe.httpGet.path](./values.yaml#L189)

</td><td>str</td><td><code>`/health`</code></td><td></td></tr><tr style="" ><td>

[ipam.readinessProbe.httpGet.port](./values.yaml#L190)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[ipam.readinessProbe.periodSeconds](./values.yaml#L191)

</td><td>int</td><td><code>`10`</code></td><td></td></tr><tr style="" ><td>

[ipam.readinessProbe.timeoutSeconds](./values.yaml#L192)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[ipam.readinessProbe.failureThreshold](./values.yaml#L193)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[ipam.priorityClassName](./values.yaml#L199)

</td><td>str</td><td><code>``</code></td><td><p><code> ipam priorityClassName</code></p></td></tr><tr style="" ><td>

[ipam.podDisruptionBudget.enabled](./values.yaml#L208)

</td><td>bool</td><td><code>`False`</code></td><td><p><code> Create a PodDisruptionBudget for IPAM. With a single replica this blocks node drains</code></p></td></tr><tr style="" ><td>

[ipam.podDisruptionBudget.minAvailable](./values.yaml#L210)

</td><td>int</td><td><code>`1`</code></td><td><p><code> Minimum available pods</code></p></td></tr>
</table>

<h1>frontend</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[frontend.image.repository](./values.yaml#L215)

</td><td>str</td><td><code>`ghcr.io/butterski/homelab-builder-frontend`</code></td><td><p><code> Frontend image repository</code></p></td></tr><tr style="" ><td>

[frontend.image.tag](./values.yaml#L217)

</td><td>str</td><td><code>``</code></td><td><p><code> Frontend image tag. Defaults to <code>sha-</code> plus the chart appVersion</code></p></td></tr><tr style="" ><td>

[frontend.image.pullPolicy](./values.yaml#L219)

</td><td>str</td><td><code>`IfNotPresent`</code></td><td><p><code> Frontend image pull policy</code></p></td></tr><tr style="" ><td>

[frontend.replicaCount](./values.yaml#L221)

</td><td>int</td><td><code>`1`</code></td><td><p><code> Number of frontend pods. The service is stateless and can be scaled freely</code></p></td></tr><tr style="" ><td>

[frontend.service.type](./values.yaml#L226)

</td><td>str</td><td><code>`ClusterIP`</code></td><td><p><code> Service type to expose the web app to the cluster. Options are ClusterIP, NodePort or LoadBalancer</code></p></td></tr><tr style="" ><td>

[frontend.service.port](./values.yaml#L228)

</td><td>int</td><td><code>`80`</code></td><td><p><code> Port to expose the web app service on</code></p></td></tr><tr style="" ><td>

[frontend.service.nodePort](./values.yaml#L230)

</td><td>str</td><td><code>``</code></td><td><p><code> Fixed node port, only used when the service type is NodePort or LoadBalancer</code></p></td></tr><tr style="" ><td>

[frontend.resources.requests.cpu](./values.yaml#L236)

</td><td>str</td><td><code>`10m`</code></td><td></td></tr><tr style="" ><td>

[frontend.resources.requests.memory](./values.yaml#L237)

</td><td>str</td><td><code>`16Mi`</code></td><td></td></tr><tr style="" ><td>

[frontend.resources.limits.memory](./values.yaml#L239)

</td><td>str</td><td><code>`128Mi`</code></td><td></td></tr><tr style="" ><td>

[frontend.podSecurityContext.runAsNonRoot](./values.yaml#L242)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[frontend.podSecurityContext.runAsUser](./values.yaml#L243)

</td><td>int</td><td><code>`101`</code></td><td></td></tr><tr style="" ><td>

[frontend.podSecurityContext.runAsGroup](./values.yaml#L244)

</td><td>int</td><td><code>`101`</code></td><td></td></tr><tr style="" ><td>

[frontend.podSecurityContext.seccompProfile.type](./values.yaml#L246)

</td><td>str</td><td><code>`RuntimeDefault`</code></td><td></td></tr><tr style="" ><td>

[frontend.securityContext.allowPrivilegeEscalation](./values.yaml#L249)

</td><td>bool</td><td><code>`False`</code></td><td></td></tr><tr style="" ><td>

[frontend.securityContext.readOnlyRootFilesystem](./values.yaml#L250)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[frontend.securityContext.capabilities.drop[0]](./values.yaml#L252)

</td><td>str</td><td><code>`ALL`</code></td><td></td></tr><tr style="" ><td>

[frontend.startupProbe.httpGet.path](./values.yaml#L257)

</td><td>str</td><td><code>`/`</code></td><td></td></tr><tr style="" ><td>

[frontend.startupProbe.httpGet.port](./values.yaml#L258)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[frontend.startupProbe.periodSeconds](./values.yaml#L259)

</td><td>int</td><td><code>`2`</code></td><td></td></tr><tr style="" ><td>

[frontend.startupProbe.failureThreshold](./values.yaml#L260)

</td><td>int</td><td><code>`30`</code></td><td></td></tr><tr style="" ><td>

[frontend.livenessProbe.httpGet.path](./values.yaml#L264)

</td><td>str</td><td><code>`/`</code></td><td></td></tr><tr style="" ><td>

[frontend.livenessProbe.httpGet.port](./values.yaml#L265)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[frontend.livenessProbe.periodSeconds](./values.yaml#L266)

</td><td>int</td><td><code>`10`</code></td><td></td></tr><tr style="" ><td>

[frontend.livenessProbe.timeoutSeconds](./values.yaml#L267)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[frontend.livenessProbe.failureThreshold](./values.yaml#L268)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[frontend.readinessProbe.httpGet.path](./values.yaml#L272)

</td><td>str</td><td><code>`/`</code></td><td></td></tr><tr style="" ><td>

[frontend.readinessProbe.httpGet.port](./values.yaml#L273)

</td><td>str</td><td><code>`http`</code></td><td></td></tr><tr style="" ><td>

[frontend.readinessProbe.periodSeconds](./values.yaml#L274)

</td><td>int</td><td><code>`10`</code></td><td></td></tr><tr style="" ><td>

[frontend.readinessProbe.timeoutSeconds](./values.yaml#L275)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[frontend.readinessProbe.failureThreshold](./values.yaml#L276)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[frontend.priorityClassName](./values.yaml#L282)

</td><td>str</td><td><code>``</code></td><td><p><code> frontend priorityClassName</code></p></td></tr><tr style="" ><td>

[frontend.podDisruptionBudget.enabled](./values.yaml#L291)

</td><td>bool</td><td><code>`False`</code></td><td><p><code> Create a PodDisruptionBudget for the frontend. With a single replica this blocks node drains</code></p></td></tr><tr style="" ><td>

[frontend.podDisruptionBudget.minAvailable](./values.yaml#L293)

</td><td>int</td><td><code>`1`</code></td><td><p><code> Minimum available pods</code></p></td></tr>
</table>

<h1>postgresql</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[postgresql.enabled](./values.yaml#L297)

</td><td>bool</td><td><code>`True`</code></td><td><p><code> Deploy a single-instance PostgreSQL next to the app. Set to false to use <code>externalDatabase</code></code></p></td></tr><tr style="" ><td>

[postgresql.image.repository](./values.yaml#L300)

</td><td>str</td><td><code>`docker.io/library/postgres`</code></td><td><p><code> PostgreSQL image repository</code></p></td></tr><tr style="" ><td>

[postgresql.image.tag](./values.yaml#L302)

</td><td>str</td><td><code>`17`</code></td><td><p><code> PostgreSQL image tag. Stay on one major version: a new major cannot start on the old data directory</code></p></td></tr><tr style="" ><td>

[postgresql.image.pullPolicy](./values.yaml#L304)

</td><td>str</td><td><code>`IfNotPresent`</code></td><td><p><code> PostgreSQL image pull policy</code></p></td></tr><tr style="" ><td>

[postgresql.auth.username](./values.yaml#L307)

</td><td>str</td><td><code>`homelab`</code></td><td><p><code> Database user, created on first start</code></p></td></tr><tr style="" ><td>

[postgresql.auth.database](./values.yaml#L309)

</td><td>str</td><td><code>`homelab_builder`</code></td><td><p><code> Database name, created on first start</code></p></td></tr><tr style="" ><td>

[postgresql.persistence.enabled](./values.yaml#L312)

</td><td>bool</td><td><code>`True`</code></td><td><p><code> Keep the data on a PersistentVolumeClaim. When disabled the data is lost whenever the pod restarts</code></p></td></tr><tr style="" ><td>

[postgresql.persistence.storageClass](./values.yaml#L314)

</td><td>str</td><td><code>``</code></td><td><p><code> Storage class of the PVC. Empty uses the cluster default, <code>-</code> disables dynamic provisioning</code></p></td></tr><tr style="" ><td>

[postgresql.persistence.accessMode](./values.yaml#L316)

</td><td>str</td><td><code>`ReadWriteOnce`</code></td><td><p><code> Access mode of the PVC</code></p></td></tr><tr style="" ><td>

[postgresql.persistence.size](./values.yaml#L318)

</td><td>str</td><td><code>`5Gi`</code></td><td><p><code> Size of the PVC</code></p></td></tr><tr style="" ><td>

[postgresql.resources.requests.cpu](./values.yaml#L324)

</td><td>str</td><td><code>`50m`</code></td><td></td></tr><tr style="" ><td>

[postgresql.resources.requests.memory](./values.yaml#L325)

</td><td>str</td><td><code>`128Mi`</code></td><td></td></tr><tr style="" ><td>

[postgresql.resources.limits.memory](./values.yaml#L327)

</td><td>str</td><td><code>`512Mi`</code></td><td></td></tr><tr style="" ><td>

[postgresql.podSecurityContext.runAsNonRoot](./values.yaml#L330)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[postgresql.podSecurityContext.runAsUser](./values.yaml#L331)

</td><td>int</td><td><code>`999`</code></td><td></td></tr><tr style="" ><td>

[postgresql.podSecurityContext.runAsGroup](./values.yaml#L332)

</td><td>int</td><td><code>`999`</code></td><td></td></tr><tr style="" ><td>

[postgresql.podSecurityContext.fsGroup](./values.yaml#L333)

</td><td>int</td><td><code>`999`</code></td><td></td></tr><tr style="" ><td>

[postgresql.podSecurityContext.fsGroupChangePolicy](./values.yaml#L334)

</td><td>str</td><td><code>`OnRootMismatch`</code></td><td></td></tr><tr style="" ><td>

[postgresql.podSecurityContext.seccompProfile.type](./values.yaml#L336)

</td><td>str</td><td><code>`RuntimeDefault`</code></td><td></td></tr><tr style="" ><td>

[postgresql.securityContext.allowPrivilegeEscalation](./values.yaml#L339)

</td><td>bool</td><td><code>`False`</code></td><td></td></tr><tr style="" ><td>

[postgresql.securityContext.readOnlyRootFilesystem](./values.yaml#L340)

</td><td>bool</td><td><code>`True`</code></td><td></td></tr><tr style="" ><td>

[postgresql.securityContext.capabilities.drop[0]](./values.yaml#L342)

</td><td>str</td><td><code>`ALL`</code></td><td></td></tr><tr style="" ><td>

[postgresql.startupProbe.exec.command[0]](./values.yaml#L347)

</td><td>str</td><td><code>`sh`</code></td><td></td></tr><tr style="" ><td>

[postgresql.startupProbe.exec.command[1]](./values.yaml#L347)

</td><td>str</td><td><code>`-c`</code></td><td></td></tr><tr style="" ><td>

[postgresql.startupProbe.exec.command[2]](./values.yaml#L347)

</td><td>str</td><td><code>`pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"`</code></td><td></td></tr><tr style="" ><td>

[postgresql.startupProbe.periodSeconds](./values.yaml#L351)

</td><td>int</td><td><code>`5`</code></td><td></td></tr><tr style="" ><td>

[postgresql.startupProbe.failureThreshold](./values.yaml#L352)

</td><td>int</td><td><code>`60`</code></td><td></td></tr><tr style="" ><td>

[postgresql.livenessProbe.exec.command[0]](./values.yaml#L356)

</td><td>str</td><td><code>`sh`</code></td><td></td></tr><tr style="" ><td>

[postgresql.livenessProbe.exec.command[1]](./values.yaml#L356)

</td><td>str</td><td><code>`-c`</code></td><td></td></tr><tr style="" ><td>

[postgresql.livenessProbe.exec.command[2]](./values.yaml#L356)

</td><td>str</td><td><code>`pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"`</code></td><td></td></tr><tr style="" ><td>

[postgresql.livenessProbe.periodSeconds](./values.yaml#L360)

</td><td>int</td><td><code>`10`</code></td><td></td></tr><tr style="" ><td>

[postgresql.livenessProbe.timeoutSeconds](./values.yaml#L361)

</td><td>int</td><td><code>`5`</code></td><td></td></tr><tr style="" ><td>

[postgresql.livenessProbe.failureThreshold](./values.yaml#L362)

</td><td>int</td><td><code>`6`</code></td><td></td></tr><tr style="" ><td>

[postgresql.readinessProbe.exec.command[0]](./values.yaml#L366)

</td><td>str</td><td><code>`sh`</code></td><td></td></tr><tr style="" ><td>

[postgresql.readinessProbe.exec.command[1]](./values.yaml#L366)

</td><td>str</td><td><code>`-c`</code></td><td></td></tr><tr style="" ><td>

[postgresql.readinessProbe.exec.command[2]](./values.yaml#L366)

</td><td>str</td><td><code>`pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"`</code></td><td></td></tr><tr style="" ><td>

[postgresql.readinessProbe.periodSeconds](./values.yaml#L370)

</td><td>int</td><td><code>`10`</code></td><td></td></tr><tr style="" ><td>

[postgresql.readinessProbe.timeoutSeconds](./values.yaml#L371)

</td><td>int</td><td><code>`5`</code></td><td></td></tr><tr style="" ><td>

[postgresql.readinessProbe.failureThreshold](./values.yaml#L372)

</td><td>int</td><td><code>`3`</code></td><td></td></tr><tr style="" ><td>

[postgresql.priorityClassName](./values.yaml#L378)

</td><td>str</td><td><code>``</code></td><td><p><code> postgresql priorityClassName</code></p></td></tr><tr style="" ><td>

[postgresql.podDisruptionBudget.enabled](./values.yaml#L387)

</td><td>bool</td><td><code>`False`</code></td><td><p><code> Create a PodDisruptionBudget for PostgreSQL. It is a single instance, so this blocks node drains</code></p></td></tr><tr style="" ><td>

[postgresql.podDisruptionBudget.minAvailable](./values.yaml#L389)

</td><td>int</td><td><code>`1`</code></td><td><p><code> Minimum available pods</code></p></td></tr>
</table>

<h1>externalDatabase</h1><p><code> Database to use when <code>postgresql.enabled</code> is false. Needs PostgreSQL, and a user that can create tables and the <code>pgcrypto</code> extension</code></p>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[externalDatabase.host](./values.yaml#L394)

</td><td>str</td><td><code>``</code></td><td><p><code> Database host</code></p></td></tr><tr style="" ><td>

[externalDatabase.port](./values.yaml#L396)

</td><td>int</td><td><code>`5432`</code></td><td><p><code> Database port</code></p></td></tr><tr style="" ><td>

[externalDatabase.username](./values.yaml#L398)

</td><td>str</td><td><code>`homelab`</code></td><td><p><code> Database user</code></p></td></tr><tr style="" ><td>

[externalDatabase.database](./values.yaml#L400)

</td><td>str</td><td><code>`homelab_builder`</code></td><td><p><code> Database name</code></p></td></tr><tr style="" ><td>

[externalDatabase.sslmode](./values.yaml#L402)

</td><td>str</td><td><code>`disable`</code></td><td><p><code> TLS mode: <code>disable</code>, <code>require</code>, <code>verify-ca</code> or <code>verify-full</code></code></p></td></tr><tr style="" ><td>

[externalDatabase.existingSecret](./values.yaml#L404)

</td><td>str</td><td><code>``</code></td><td><p><code> Existing Secret holding the database password, e.g. one generated by a PostgreSQL operator. Takes the place of <code>secret.data.DB_PASSWORD</code></code></p></td></tr><tr style="" ><td>

[externalDatabase.existingSecretPasswordKey](./values.yaml#L406)

</td><td>str</td><td><code>`password`</code></td><td><p><code> Key of the password inside <code>externalDatabase.existingSecret</code></code></p></td></tr>
</table>

<h1>ingress</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[ingress.enabled](./values.yaml#L410)

</td><td>bool</td><td><code>`False`</code></td><td><p><code> Enable Ingress for the web app. It serves the UI, the API, <code>/auth</code> and <code>/mcp</code> from one host</code></p></td></tr><tr style="" ><td>

[ingress.className](./values.yaml#L412)

</td><td>str</td><td><code>``</code></td><td><p><code> Ingress class to use, e.g., for GKE Ingress use "gce", for NGINX Ingress use "nginx". If using an Ingress class other than the default, ensure your cluster has the corresponding Ingress controller installed and configured.</code></p></td></tr><tr style="" ><td>

[ingress.hosts[0]](./values.yaml#L421)

</td><td>str</td><td><code>`chart-example.local`</code></td><td></td></tr>
</table>

<h1>networkPolicy</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[networkPolicy.enabled](./values.yaml#L428)

</td><td>bool</td><td><code>`False`</code></td><td><p><code> Create NetworkPolicies that only let the frontend reach the backend, and only the backend reach IPAM and PostgreSQL. Requires a CNI that enforces them. Egress is not restricted: the backend must reach AI providers and Proxmox</code></p></td></tr>
</table>

<h1>tests</h1>
<table style="">
    <tr>
        <th>Key</th>
        <th>Type</th>
        <th>Default</th>
        <th>Description</th>
    </tr>
<tr style="" ><td>

[tests.image](./values.yaml#L438)

</td><td>str</td><td><code>`docker.io/library/busybox:1.37`</code></td><td><p><code> Image for <code>helm test</code>, which needs <code>wget</code></code></p></td></tr>
</table>


