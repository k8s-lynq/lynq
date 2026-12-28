# Container Image Deployment

This project automatically builds and publishes container images to GitHub Container Registry (GHCR).

## Image Location

```
ghcr.io/k8s-lynq/lynq
```

## Automated Builds

The `build-push.yml` workflow automatically builds and publishes images on:

### 1. **Main Branch Push**
- Triggered on every push to `main` branch
- Tags: `main`, `latest`, `main-<git-sha>`
- Platforms: `linux/amd64`, `linux/arm64`

### 2. **Version Tags**
- Triggered on version tags (e.g., `v1.0.0`, `v1.2.3`)
- Tags, without the `v`: `1.2.3`, `1.2`, `1`, `latest`
- Platforms: `linux/amd64`, `linux/arm64`

### 3. **Pull Requests**
- Build-only (no push to registry)
- Tags: `pr-<number>`, `sha-<commit-sha>` (for validation only)
- Validates that the image builds successfully

## Using the Image

### Pull the latest image
```bash
docker pull ghcr.io/k8s-lynq/lynq:latest
```

### Pull a specific version
```bash
docker pull ghcr.io/k8s-lynq/lynq:1.3.1
```

### Deploy to Kubernetes
```bash
# Using kubectl
kubectl -n lynq-system set image deployment/lynq-controller-manager \
  manager=ghcr.io/k8s-lynq/lynq:1.3.1

# Or update your manifests
# config/manager/manager.yaml
spec:
  template:
    spec:
      containers:
      - name: manager
        image: ghcr.io/k8s-lynq/lynq:1.3.1
```

## Authentication

### Public Access
Images are publicly accessible for pulling. No authentication required.

## Image Tagging Strategy

| Event | Tags Generated | Example |
|-------|---------------|---------|
| Push to `main` | `main`, `latest`, `main-<sha>` | `main`, `latest`, `main-74bab2c` |
| Tag `v1.2.3` | `1.2.3`, `1.2`, `1`, `latest` | `1.2.3`, `1.2`, `1` |
| PR #123 | `pr-123`, `sha-<sha>` | `pr-123`, `sha-74bab2c` (build only, not pushed) |

## Multi-Platform Support

All images are built for multiple platforms:
- `linux/amd64` (Intel/AMD 64-bit)
- `linux/arm64` (ARM 64-bit, including Apple Silicon)

Docker will automatically pull the correct image for your platform.

## Build Provenance

Images include SLSA build provenance attestations for supply chain security.

You can verify the attestation:
```bash
gh attestation verify oci://ghcr.io/k8s-lynq/lynq:1.3.1 --repo k8s-lynq/lynq
```

## Manual Build (for testing)

```bash
# Build locally
make docker-build IMG=ghcr.io/k8s-lynq/lynq:dev

# Push manually (requires authentication)
make docker-push IMG=ghcr.io/k8s-lynq/lynq:dev
```

## Troubleshooting

### Image not found
- Check if the repository is public: https://github.com/k8s-lynq/lynq/pkgs/container/lynq
- Ensure you're using the correct image name: `ghcr.io/k8s-lynq/lynq`

### Authentication errors
- Verify your GitHub token has `read:packages` permission
- Check token expiration
- Ensure the token belongs to a user with access to the repository

### Platform mismatch
- Docker will automatically select the correct platform
- To force a specific platform: `docker pull --platform linux/amd64 ghcr.io/k8s-lynq/lynq:latest`

## CI/CD Integration

The workflow includes:
- ✅ Multi-platform builds (amd64, arm64)
- ✅ Automatic tagging based on git refs
- ✅ Build caching for faster builds
- ✅ SLSA provenance attestation
- ✅ PR validation (build without push)

## Permissions

The workflow requires these permissions (automatically granted):
- `contents: read` - Read repository contents
- `packages: write` - Push to GHCR
- `id-token: write` - Generate provenance attestations
