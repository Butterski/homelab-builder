{{/*
Expand the name of the chart.
*/}}
{{- define "homelab-builder.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
We truncate at 63 chars because some Kubernetes name fields are limited to this (by the DNS naming spec).
If release name contains chart name it will be used as a full name.
*/}}
{{- define "homelab-builder.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Name of a component's resources: <fullname>-<component>.
Takes a dict with "root" and "component".
*/}}
{{- define "homelab-builder.componentName" -}}
{{- printf "%s-%s" (include "homelab-builder.fullname" .root | trunc 52 | trimSuffix "-") .component }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "homelab-builder.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Selector labels. Takes a dict with "root" and an optional "component".
*/}}
{{- define "homelab-builder.selectorLabels" -}}
app.kubernetes.io/name: {{ include "homelab-builder.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
{{- if .component }}
app.kubernetes.io/component: {{ .component }}
{{- end }}
{{- end }}

{{/*
Common labels. Takes a dict with "root" and an optional "component".
*/}}
{{- define "homelab-builder.labels" -}}
helm.sh/chart: {{ include "homelab-builder.chart" .root }}
{{ include "homelab-builder.selectorLabels" . }}
{{- if .root.Chart.AppVersion }}
app.kubernetes.io/version: {{ .root.Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
{{- end }}

{{/*
Create the name of the service account to use
*/}}
{{- define "homelab-builder.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "homelab-builder.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Container image. Takes a dict with "root" and "image"; the tag falls back to sha-<appVersion>,
the tag the publish workflow gives to the images built from commit <appVersion>.
*/}}
{{- define "homelab-builder.image" -}}
{{- printf "%s:%s" .image.repository (default (printf "sha-%s" .root.Chart.AppVersion) .image.tag | toString) }}
{{- end }}

{{/*
Name of the Secret holding DB_PASSWORD, JWT_SECRET and SECRETS_KEY.
*/}}
{{- define "homelab-builder.secretName" -}}
{{- default (include "homelab-builder.fullname" .) .Values.secret.existingSecret }}
{{- end }}

{{/*
Database connection settings.
*/}}
{{- define "homelab-builder.dbHost" -}}
{{- if .Values.postgresql.enabled }}
{{- include "homelab-builder.componentName" (dict "root" . "component" "postgresql") }}
{{- else }}
{{- required "externalDatabase.host is required when postgresql.enabled is false" .Values.externalDatabase.host }}
{{- end }}
{{- end }}

{{- define "homelab-builder.dbPort" -}}
{{- if .Values.postgresql.enabled }}5432{{ else }}{{ .Values.externalDatabase.port }}{{ end }}
{{- end }}

{{- define "homelab-builder.dbUser" -}}
{{- if .Values.postgresql.enabled }}{{ .Values.postgresql.auth.username }}{{ else }}{{ .Values.externalDatabase.username }}{{ end }}
{{- end }}

{{- define "homelab-builder.dbName" -}}
{{- if .Values.postgresql.enabled }}{{ .Values.postgresql.auth.database }}{{ else }}{{ .Values.externalDatabase.database }}{{ end }}
{{- end }}

{{- define "homelab-builder.dbSslMode" -}}
{{- if .Values.postgresql.enabled }}disable{{ else }}{{ .Values.externalDatabase.sslmode }}{{ end }}
{{- end }}

{{/*
secretKeyRef (name + key) for the database password.
*/}}
{{- define "homelab-builder.dbPasswordSecretRef" -}}
{{- if and (not .Values.postgresql.enabled) .Values.externalDatabase.existingSecret }}
name: {{ .Values.externalDatabase.existingSecret }}
key: {{ .Values.externalDatabase.existingSecretPasswordKey }}
{{- else }}
name: {{ include "homelab-builder.secretName" . }}
key: DB_PASSWORD
{{- end }}
{{- end }}

{{/*
URL users reach the app on: config.publicAppUrl, else derived from the first ingress host.
*/}}
{{- define "homelab-builder.publicAppUrl" -}}
{{- if .Values.config.publicAppUrl }}
{{- .Values.config.publicAppUrl }}
{{- else if and .Values.ingress.enabled .Values.ingress.hosts }}
{{- printf "%s://%s" (ternary "https" "http" (not (empty .Values.ingress.tls))) (first .Values.ingress.hosts) }}
{{- end }}
{{- end }}

{{/*
Render a single env var only when its value is set. Takes a dict with "name" and "value".
*/}}
{{- define "homelab-builder.optionalEnv" -}}
{{- if and (not (kindIs "invalid" .value)) (ne (toString .value) "") -}}
- name: {{ .name }}
  value: {{ .value | toString | quote }}
{{ end -}}
{{- end }}

{{/*
The backend env vars that are only set when configured.
*/}}
{{- define "homelab-builder.backendOptionalEnv" -}}
{{- include "homelab-builder.optionalEnv" (dict "name" "GOOGLE_CLIENT_ID" "value" .Values.config.googleClientId) }}
{{- include "homelab-builder.optionalEnv" (dict "name" "PUBLIC_APP_URL" "value" (include "homelab-builder.publicAppUrl" .)) }}
{{- include "homelab-builder.optionalEnv" (dict "name" "MCP_ALLOWED_ORIGINS" "value" .Values.config.mcpAllowedOrigins) }}
{{- include "homelab-builder.optionalEnv" (dict "name" "ASSISTANT_ALLOW_PRIVATE_ENDPOINTS" "value" .Values.config.assistantAllowPrivateEndpoints) }}
{{- include "homelab-builder.optionalEnv" (dict "name" "INTEGRATIONS_ALLOW_PRIVATE_ENDPOINTS" "value" .Values.config.integrationsAllowPrivateEndpoints) }}
{{- include "homelab-builder.optionalEnv" (dict "name" "TZ" "value" .Values.timezone) }}
{{- end }}

{{/*
Fail early, with a useful message, instead of rendering a release that cannot start.
*/}}
{{- define "homelab-builder.validate" -}}
{{- if not .Values.secret.existingSecret }}
{{- if and (not .Values.secret.data.DB_PASSWORD) (or .Values.postgresql.enabled (not .Values.externalDatabase.existingSecret)) }}
{{- fail "secret.data.DB_PASSWORD is required (or set secret.existingSecret, or externalDatabase.existingSecret with postgresql.enabled=false)" }}
{{- end }}
{{- if and (eq (toString .Values.config.ginMode) "release") (not .Values.secret.data.JWT_SECRET) }}
{{- fail "secret.data.JWT_SECRET is required when config.ginMode is \"release\": the backend refuses to start without it (or set secret.existingSecret)" }}
{{- end }}
{{- end }}
{{- if and (not .Values.postgresql.enabled) (not .Values.externalDatabase.host) }}
{{- fail "externalDatabase.host is required when postgresql.enabled is false" }}
{{- end }}
{{- end }}

{{/*
Pod spec fields shared by every component. Takes a dict with "root" and "v" (the component's values).
*/}}
{{- define "homelab-builder.podSpec" -}}
serviceAccountName: {{ include "homelab-builder.serviceAccountName" .root }}
automountServiceAccountToken: {{ .root.Values.serviceAccount.automount }}
enableServiceLinks: false
{{- with .root.Values.imagePullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .v.podSecurityContext }}
securityContext:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .v.priorityClassName }}
priorityClassName: {{ . }}
{{- end }}
{{- with .v.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .v.affinity }}
affinity:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .v.tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}
