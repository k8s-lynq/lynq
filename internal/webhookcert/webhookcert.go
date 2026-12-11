/*
Copyright 2025.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

// Package webhookcert issues, stores and renews the admission webhooks' serving certificate, and
// puts its CA into the webhook configurations, so that Lynq needs no cert-manager.
package webhookcert

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"sync/atomic"
	"time"

	admissionv1 "k8s.io/api/admissionregistration/v1"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/util/wait"
	"k8s.io/client-go/util/cert"
	"k8s.io/client-go/util/retry"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"

	"github.com/k8s-lynq/lynq/internal/metrics"
)

const (
	// ManagedLabel marks the Secret as Lynq's own. One without it is never overwritten.
	ManagedLabel = "lynq.sh/webhook-cert"

	syncInterval = 10 * time.Second
	// renewBefore is how long before its expiry a certificate (valid for one year) is replaced. The
	// alert LynqWebhookCertExpiring fires at 90 days, so only once renewal has kept failing.
	renewBefore = 120 * 24 * time.Hour

	caKey = "ca.crt"
)

// Names are kustomize's (config/default); the Helm chart writes its own in chart/templates/rbac.yaml.
// +kubebuilder:rbac:groups=admissionregistration.k8s.io,resources=validatingwebhookconfigurations,resourceNames=lynq-validating-webhook-configuration,verbs=get;patch
// +kubebuilder:rbac:groups=admissionregistration.k8s.io,resources=mutatingwebhookconfigurations,resourceNames=lynq-mutating-webhook-configuration,verbs=get;patch
// +kubebuilder:rbac:groups="",resources=secrets,verbs=get;create;update

// Manager keeps the webhook serving certificate usable. It runs on every replica: during a rolling
// update the old pod is still the leader, and the new one must become Ready without it.
type Manager struct {
	Client client.Client
	// Reader reads from the API server: a cache would need list and watch on webhook configurations.
	Reader client.Reader

	SecretName           string
	ValidatingConfigName string
	MutatingConfigName   string

	now     func() time.Time // time.Now when nil
	serving atomic.Pointer[tls.Certificate]
	// next is the certificate the last sync found that is to replace the one in use.
	next []byte
}

// NeedLeaderElection makes every replica run the manager.
func (m *Manager) NeedLeaderElection() bool { return false }

// Start syncs at once and then every syncInterval until ctx is done.
func (m *Manager) Start(ctx context.Context) error {
	log := ctrl.Log.WithName("webhook-cert")
	wait.UntilWithContext(ctx, func(ctx context.Context) {
		if err := m.syncWithRetry(ctx); err != nil && ctx.Err() == nil {
			log.Error(err, "Webhook certificate is not up to date, retrying", "interval", syncInterval)
		}
	}, syncInterval)
	return nil
}

// GetCertificate is the webhook server's tls.Config.GetCertificate.
func (m *Manager) GetCertificate(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	if c := m.serving.Load(); c != nil {
		return c, nil
	}
	return nil, errors.New("the webhook certificate is not ready yet")
}

// syncWithRetry retries at once when another replica wrote the same object first.
func (m *Manager) syncWithRetry(ctx context.Context) error {
	return retry.OnError(retry.DefaultBackoff, func(err error) bool {
		return apierrors.IsConflict(err) || apierrors.IsAlreadyExists(err)
	}, func() error { return m.sync(ctx) })
}

func (m *Manager) sync(ctx context.Context) error {
	validating := &admissionv1.ValidatingWebhookConfiguration{}
	if err := m.Reader.Get(ctx, client.ObjectKey{Name: m.ValidatingConfigName}, validating); err != nil {
		return fmt.Errorf("get ValidatingWebhookConfiguration %s: %w", m.ValidatingConfigName, err)
	}
	mutating := &admissionv1.MutatingWebhookConfiguration{}
	if err := m.Reader.Get(ctx, client.ObjectKey{Name: m.MutatingConfigName}, mutating); err != nil {
		return fmt.Errorf("get MutatingWebhookConfiguration %s: %w", m.MutatingConfigName, err)
	}
	validatingBase, mutatingBase := validating.DeepCopy(), mutating.DeepCopy()

	clientConfigs := make([]*admissionv1.WebhookClientConfig, 0, len(validating.Webhooks)+len(mutating.Webhooks))
	for i := range validating.Webhooks {
		clientConfigs = append(clientConfigs, &validating.Webhooks[i].ClientConfig)
	}
	for i := range mutating.Webhooks {
		clientConfigs = append(clientConfigs, &mutating.Webhooks[i].ClientConfig)
	}

	// The name the API server dials and verifies.
	if len(clientConfigs) == 0 || clientConfigs[0].Service == nil {
		return fmt.Errorf("ValidatingWebhookConfiguration %s calls no Service", m.ValidatingConfigName)
	}
	service := clientConfigs[0].Service

	pair, ca, err := m.ensureSecret(ctx, client.ObjectKey{Namespace: service.Namespace, Name: m.SecretName}, service.Name)
	if err != nil {
		return err
	}

	injected := false
	for _, cc := range clientConfigs {
		if bundle := mergeBundle(cc.CABundle, ca, m.timeNow()); !bytes.Equal(bundle, cc.CABundle) {
			cc.CABundle = bundle
			injected = true
		}
	}
	if injected {
		// shortcut: an unchanged configuration gets an empty patch with a resourceVersion, which the
		// API server does not write.
		if err := m.Client.Patch(ctx, validating, lockedPatch(validatingBase)); err != nil {
			return fmt.Errorf("inject CA into ValidatingWebhookConfiguration %s: %w", m.ValidatingConfigName, err)
		}
		if err := m.Client.Patch(ctx, mutating, lockedPatch(mutatingBase)); err != nil {
			return fmt.Errorf("inject CA into MutatingWebhookConfiguration %s: %w", m.MutatingConfigName, err)
		}
	}

	current := m.serving.Load()
	if current != nil && bytes.Equal(current.Certificate[0], pair.Certificate[0]) {
		return nil
	}
	// A certificate in use is replaced one sync after this replica first saw the new one, whichever
	// replica injected its CA, so that the API servers have seen the CA. With none in use there is
	// nothing to protect.
	if current != nil && !bytes.Equal(m.next, pair.Certificate[0]) {
		m.next = pair.Certificate[0]
		return nil
	}
	m.serving.Store(pair)
	metrics.WebhookCertExpiryTimestamp.WithLabelValues().Set(float64(pair.Leaf.NotAfter.Unix()))
	ctrl.Log.WithName("webhook-cert").Info("Serving webhook certificate", "expires", pair.Leaf.NotAfter)
	return nil
}

// lockedPatch sends only the changed caBundle fields and fails with a conflict, rather than drop a
// CA another replica just added.
func lockedPatch(base client.Object) client.Patch {
	return client.StrategicMergeFrom(base, client.MergeFromWithOptimisticLock{})
}

// ensureSecret returns the certificate stored in the Secret and its CA, issuing a new one when the
// stored one is missing, unusable or due for renewal.
func (m *Manager) ensureSecret(ctx context.Context, key client.ObjectKey, service string) (*tls.Certificate, *x509.Certificate, error) {
	dnsName := fmt.Sprintf("%s.%s.svc", service, key.Namespace)

	secret := &corev1.Secret{}
	err := m.Reader.Get(ctx, key, secret)
	exists := err == nil
	if err != nil && !apierrors.IsNotFound(err) {
		return nil, nil, fmt.Errorf("get Secret %s: %w", key, err)
	}

	reason := "no Secret"
	if exists {
		if _, ok := secret.Labels[ManagedLabel]; !ok {
			return nil, nil, fmt.Errorf("secret %s exists without the label %s: delete it so that Lynq can create its own", key, ManagedLabel)
		}
		pair, ca, err := parse(secret.Data, dnsName, m.timeNow())
		if err == nil {
			return pair, ca, nil
		}
		reason = err.Error()
	}

	ctrl.Log.WithName("webhook-cert").Info("Issuing webhook certificate", "secret", key.String(), "reason", reason)
	certPEM, keyPEM, err := cert.GenerateSelfSignedCertKey(dnsName, nil, []string{dnsName + ".cluster.local"})
	if err != nil {
		return nil, nil, fmt.Errorf("issue webhook certificate: %w", err)
	}
	// The serving certificate, followed by the CA that signed it.
	leaf, caPEM := pem.Decode(certPEM)
	data := map[string][]byte{
		corev1.TLSCertKey:       pem.EncodeToMemory(leaf),
		corev1.TLSPrivateKeyKey: keyPEM,
		caKey:                   caPEM,
	}
	// Issued in real time, unlike the checks above when a test moves the clock.
	pair, ca, err := parse(data, dnsName, time.Now())
	if err != nil {
		return nil, nil, fmt.Errorf("issued webhook certificate is not usable: %w", err)
	}

	secret.Data = data
	if exists {
		err = m.Client.Update(ctx, secret)
	} else {
		secret.ObjectMeta = metav1.ObjectMeta{
			Namespace: key.Namespace, Name: key.Name, Labels: map[string]string{ManagedLabel: "true"},
		}
		secret.Type = corev1.SecretTypeTLS
		err = m.Client.Create(ctx, secret)
	}
	if err != nil {
		return nil, nil, fmt.Errorf("store webhook certificate in Secret %s: %w", key, err)
	}
	return pair, ca, nil
}

func (m *Manager) timeNow() time.Time {
	if m.now != nil {
		return m.now()
	}
	return time.Now()
}

// parse returns the stored certificate and its CA, or why it must be replaced.
func parse(data map[string][]byte, dnsName string, now time.Time) (*tls.Certificate, *x509.Certificate, error) {
	pair, err := tls.X509KeyPair(data[corev1.TLSCertKey], data[corev1.TLSPrivateKeyKey])
	if err != nil {
		return nil, nil, err
	}
	if pair.Leaf, err = x509.ParseCertificate(pair.Certificate[0]); err != nil {
		return nil, nil, err
	}
	cas := parseBundle(data[caKey])
	if len(cas) == 0 {
		return nil, nil, errors.New("no CA certificate")
	}
	roots := x509.NewCertPool()
	roots.AddCert(cas[0])
	if !cas[0].IsCA {
		return nil, nil, errors.New("the CA certificate is not a CA")
	}
	if _, err := pair.Leaf.Verify(x509.VerifyOptions{DNSName: dnsName, Roots: roots, CurrentTime: now}); err != nil {
		return nil, nil, err
	}
	if !now.Before(pair.Leaf.NotAfter.Add(-renewBefore)) {
		return nil, nil, fmt.Errorf("expires at %s", pair.Leaf.NotAfter)
	}
	return &pair, cas[0], nil
}

// mergeBundle adds ca to the PEM bundle. It keeps every unexpired certificate already there, CA or
// not: another replica, or cert-manager's self-signed leaf during a migration, may still serve it.
func mergeBundle(bundle []byte, ca *x509.Certificate, now time.Time) []byte {
	var out bytes.Buffer
	seen := map[string]bool{}
	for _, c := range append(parseBundle(bundle), ca) {
		if seen[string(c.Raw)] || now.After(c.NotAfter) {
			continue
		}
		seen[string(c.Raw)] = true
		out.Write(pem.EncodeToMemory(&pem.Block{Type: cert.CertificateBlockType, Bytes: c.Raw}))
	}
	return out.Bytes()
}

// parseBundle returns the certificates in the PEM bundle, skipping anything else.
func parseBundle(bundle []byte) []*x509.Certificate {
	var certs []*x509.Certificate
	for block, rest := pem.Decode(bundle); block != nil; block, rest = pem.Decode(rest) {
		if c, err := x509.ParseCertificate(block.Bytes); err == nil {
			certs = append(certs, c)
		}
	}
	return certs
}
