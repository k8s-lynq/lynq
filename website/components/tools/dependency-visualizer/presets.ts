/**
 * Example LynqForms. Each `spec` is the whole Kubernetes object (apiVersion, kind, metadata,
 * spec), as TResource requires — see config/samples/lynqnodes_v1_lynqform.yaml.
 */
export const PRESETS = [
  {
    key: 'simple',
    label: 'Simple app',
    yaml: `apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: simple-app
spec:
  hubId: my-hub

  # 1. Secret (no dependencies)
  secrets:
    - id: app-secret
      nameTemplate: "{{ .uid }}-secret"
      spec:
        apiVersion: v1
        kind: Secret
        stringData:
          password: "{{ .dbPassword }}"  # from extraValueMappings

  # 2. Deployment (depends on the Secret)
  deployments:
    - id: app-deployment
      dependIds: ["app-secret"]
      nameTemplate: "{{ .uid }}-app"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 2
          selector:
            matchLabels:
              app: "{{ .uid }}"
          template:
            metadata:
              labels:
                app: "{{ .uid }}"
            spec:
              containers:
              - name: app
                image: nginx:latest

  # 3. Service (depends on the Deployment)
  services:
    - id: app-service
      dependIds: ["app-deployment"]
      nameTemplate: "{{ .uid }}-svc"
      spec:
        apiVersion: v1
        kind: Service
        spec:
          selector:
            app: "{{ .uid }}"
          ports:
          - port: 80`,
  },
  {
    key: 'multi-tier',
    label: 'Multi-tier stack',
    yaml: `apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: multi-tier-app
spec:
  hubId: my-hub

  # Level 1: Namespace
  namespaces:
    - id: node-namespace
      nameTemplate: "node-{{ .uid }}"
      spec:
        apiVersion: v1
        kind: Namespace

  # Level 2: Secret and PVC (same level)
  secrets:
    - id: db-credentials
      dependIds: ["node-namespace"]
      nameTemplate: "{{ .uid }}-db-secret"
      targetNamespace: "node-{{ .uid }}"
      spec:
        apiVersion: v1
        kind: Secret
        stringData:
          password: "{{ .dbPassword }}"

  persistentVolumeClaims:
    - id: data-pvc
      dependIds: ["node-namespace"]
      nameTemplate: "{{ .uid }}-data"
      targetNamespace: "node-{{ .uid }}"
      spec:
        apiVersion: v1
        kind: PersistentVolumeClaim
        spec:
          accessModes: ["ReadWriteOnce"]
          resources:
            requests:
              storage: 10Gi

  # Level 3: Database
  statefulSets:
    - id: postgres
      dependIds: ["db-credentials", "data-pvc"]
      nameTemplate: "{{ .uid }}-db"
      targetNamespace: "node-{{ .uid }}"
      spec:
        apiVersion: apps/v1
        kind: StatefulSet
        spec:
          serviceName: "{{ .uid }}-db"
          replicas: 1
          selector:
            matchLabels:
              app: "{{ .uid }}-db"
          template:
            metadata:
              labels:
                app: "{{ .uid }}-db"
            spec:
              containers:
              - name: postgres
                image: postgres:15

  # Level 4: Application
  deployments:
    - id: app
      dependIds: ["postgres"]
      nameTemplate: "{{ .uid }}-app"
      targetNamespace: "node-{{ .uid }}"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 3
          selector:
            matchLabels:
              app: "{{ .uid }}"
          template:
            metadata:
              labels:
                app: "{{ .uid }}"
            spec:
              containers:
              - name: app
                image: myapp:latest

  # Level 5: Service
  services:
    - id: app-service
      dependIds: ["app"]
      nameTemplate: "{{ .uid }}-svc"
      targetNamespace: "node-{{ .uid }}"
      spec:
        apiVersion: v1
        kind: Service
        spec:
          selector:
            app: "{{ .uid }}"
          ports:
          - port: 8080

  # Level 6: Ingress
  ingresses:
    - id: app-ingress
      dependIds: ["app-service"]
      nameTemplate: "{{ .uid }}-ingress"
      targetNamespace: "node-{{ .uid }}"
      spec:
        apiVersion: networking.k8s.io/v1
        kind: Ingress
        spec:
          rules:
          - host: "{{ .url | toHost }}"
            http:
              paths:
              - path: /
                pathType: Prefix
                backend:
                  service:
                    name: "{{ .uid }}-svc"
                    port:
                      number: 8080`,
  },
  {
    key: 'parallel',
    label: 'Independent resources',
    yaml: `apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: parallel-app
spec:
  hubId: my-hub

  # Level 1: three resources with no dependencies
  secrets:
    - id: api-secret
      nameTemplate: "{{ .uid }}-api-secret"
      spec:
        apiVersion: v1
        kind: Secret
        stringData:
          key: "{{ .apiKey }}"

  configMaps:
    - id: app-config
      nameTemplate: "{{ .uid }}-config"
      spec:
        apiVersion: v1
        kind: ConfigMap
        data:
          app.conf: "config data"

  persistentVolumeClaims:
    - id: cache-pvc
      nameTemplate: "{{ .uid }}-cache"
      spec:
        apiVersion: v1
        kind: PersistentVolumeClaim
        spec:
          accessModes: ["ReadWriteOnce"]
          resources:
            requests:
              storage: 5Gi

  # Level 2: two apps that depend on the same resources, not on each other
  deployments:
    - id: web-app
      dependIds: ["api-secret", "app-config"]
      nameTemplate: "{{ .uid }}-web"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 2
          selector:
            matchLabels:
              app: "{{ .uid }}-web"
          template:
            metadata:
              labels:
                app: "{{ .uid }}-web"
            spec:
              containers:
              - name: web
                image: web:latest

    - id: worker-app
      dependIds: ["api-secret", "app-config"]
      nameTemplate: "{{ .uid }}-worker"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 1
          selector:
            matchLabels:
              app: "{{ .uid }}-worker"
          template:
            metadata:
              labels:
                app: "{{ .uid }}-worker"
            spec:
              containers:
              - name: worker
                image: worker:latest

  # Level 3: one Service per app
  services:
    - id: web-service
      dependIds: ["web-app"]
      nameTemplate: "{{ .uid }}-web-svc"
      spec:
        apiVersion: v1
        kind: Service
        spec:
          selector:
            app: "{{ .uid }}-web"
          ports:
          - port: 80

    - id: worker-service
      dependIds: ["worker-app"]
      nameTemplate: "{{ .uid }}-worker-svc"
      spec:
        apiVersion: v1
        kind: Service
        spec:
          selector:
            app: "{{ .uid }}-worker"
          ports:
          - port: 8080`,
  },
  {
    key: 'cycle',
    label: 'Cycle example',
    yaml: `apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: invalid-cycle
spec:
  hubId: my-hub

  # This form has a dependency cycle - INVALID!
  deployments:
    - id: service-a
      dependIds: ["service-b"]  # A depends on B
      nameTemplate: "{{ .uid }}-a"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        # ...

  services:
    - id: service-b
      dependIds: ["config-c"]  # B depends on C
      nameTemplate: "{{ .uid }}-b"
      spec:
        apiVersion: v1
        kind: Service
        # ...

  configMaps:
    - id: config-c
      dependIds: ["service-a"]  # C depends on A - CYCLE!
      nameTemplate: "{{ .uid }}-c"
      spec:
        apiVersion: v1
        kind: ConfigMap
        data:
          config: "data"`,
  },
] as const;

export type PresetKey = (typeof PRESETS)[number]['key'];
