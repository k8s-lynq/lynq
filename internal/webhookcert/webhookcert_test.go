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

package webhookcert

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"math/big"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus/testutil"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	admissionv1 "k8s.io/api/admissionregistration/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/util/cert"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	"github.com/k8s-lynq/lynq/internal/metrics"
)

const (
	testNS      = "lynq-system"
	testService = "lynq-webhook-service"
	testDNS     = testService + "." + testNS + ".svc"
	testSecret  = "lynq-webhook-cert"
	vName       = "lynq-validating-webhook-configuration"
	mName       = "lynq-mutating-webhook-configuration"
)

func webhookConfigs() []client.Object {
	cc := admissionv1.WebhookClientConfig{Service: &admissionv1.ServiceReference{Name: testService, Namespace: testNS}}
	return []client.Object{
		&admissionv1.ValidatingWebhookConfiguration{
			ObjectMeta: metav1.ObjectMeta{Name: vName},
			Webhooks:   []admissionv1.ValidatingWebhook{{Name: "vhub", ClientConfig: cc}, {Name: "vform", ClientConfig: cc}},
		},
		&admissionv1.MutatingWebhookConfiguration{
			ObjectMeta: metav1.ObjectMeta{Name: mName},
			Webhooks:   []admissionv1.MutatingWebhook{{Name: "mhub", ClientConfig: cc}, {Name: "mform", ClientConfig: cc}},
		},
	}
}

// cluster is a fake API server that counts writes and can fail them.
type cluster struct {
	client.Client
	mu     sync.Mutex
	writes int
	fail   func(obj client.Object) error
}

func newCluster(objs ...client.Object) *cluster {
	c := &cluster{}
	write := func(obj client.Object) error {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.fail != nil {
			if err := c.fail(obj); err != nil {
				return err
			}
		}
		c.writes++
		return nil
	}
	c.Client = fake.NewClientBuilder().WithObjects(objs...).WithInterceptorFuncs(interceptor.Funcs{
		Create: func(ctx context.Context, w client.WithWatch, obj client.Object, opts ...client.CreateOption) error {
			if err := write(obj); err != nil {
				return err
			}
			return w.Create(ctx, obj, opts...)
		},
		Update: func(ctx context.Context, w client.WithWatch, obj client.Object, opts ...client.UpdateOption) error {
			if err := write(obj); err != nil {
				return err
			}
			return w.Update(ctx, obj, opts...)
		},
		Patch: func(ctx context.Context, w client.WithWatch, obj client.Object, p client.Patch, opts ...client.PatchOption) error {
			if err := write(obj); err != nil {
				return err
			}
			return w.Patch(ctx, obj, p, opts...)
		},
	}).Build()
	return c
}

func (c *cluster) manager() *Manager {
	return &Manager{Client: c, Reader: c, SecretName: testSecret, ValidatingConfigName: vName, MutatingConfigName: mName}
}

func (c *cluster) secret(t *testing.T) *corev1.Secret {
	t.Helper()
	s := &corev1.Secret{}
	require.NoError(t, c.Get(t.Context(), client.ObjectKey{Namespace: testNS, Name: testSecret}, s))
	return s
}

func (c *cluster) bundles(t *testing.T) [][]byte {
	t.Helper()
	return bundles(t, c.Client)
}

func bundles(t *testing.T, c client.Client) [][]byte {
	t.Helper()
	v, m := &admissionv1.ValidatingWebhookConfiguration{}, &admissionv1.MutatingWebhookConfiguration{}
	require.NoError(t, c.Get(t.Context(), client.ObjectKey{Name: vName}, v))
	require.NoError(t, c.Get(t.Context(), client.ObjectKey{Name: mName}, m))
	return [][]byte{
		v.Webhooks[0].ClientConfig.CABundle, v.Webhooks[1].ClientConfig.CABundle,
		m.Webhooks[0].ClientConfig.CABundle, m.Webhooks[1].ClientConfig.CABundle,
	}
}

// handshake opens a new TLS connection to a server using getCert, as the API server would.
func handshake(getCert func(*tls.ClientHelloInfo) (*tls.Certificate, error), bundle []byte, serverName string) error {
	clientConn, serverConn := net.Pipe()
	defer func() { _ = clientConn.Close(); _ = serverConn.Close() }()
	go func() { _ = tls.Server(serverConn, &tls.Config{GetCertificate: getCert}).Handshake() }()
	_ = clientConn.SetDeadline(time.Now().Add(10 * time.Second))
	roots := x509.NewCertPool()
	roots.AppendCertsFromPEM(bundle)
	return tls.Client(clientConn, &tls.Config{RootCAs: roots, ServerName: serverName}).Handshake()
}

// requireTrusted checks that the API server trusts m through every webhook.
func requireTrusted(t *testing.T, c *cluster, m *Manager) {
	t.Helper()
	for _, bundle := range c.bundles(t) {
		require.NoError(t, handshake(m.GetCertificate, bundle, testDNS))
	}
}

// selfSigned returns a certificate like the one cert-manager issues for the chart: self-signed and
// not marked as a CA.
func selfSigned(t *testing.T, notAfter time.Time) tls.Certificate {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "old"}, DNSNames: []string{testDNS},
		NotBefore: time.Now().Add(-48 * time.Hour), NotAfter: notAfter,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, key.Public(), key)
	require.NoError(t, err)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
}

func toPEM(c tls.Certificate) []byte {
	return pem.EncodeToMemory(&pem.Block{Type: cert.CertificateBlockType, Bytes: c.Certificate[0]})
}

func issue(t *testing.T, dnsName string) map[string][]byte {
	t.Helper()
	certPEM, keyPEM, err := cert.GenerateSelfSignedCertKey(dnsName, nil, nil)
	require.NoError(t, err)
	leaf, ca := pem.Decode(certPEM)
	return map[string][]byte{corev1.TLSCertKey: pem.EncodeToMemory(leaf), corev1.TLSPrivateKeyKey: keyPEM, caKey: ca}
}

func TestFirstSyncIssuesInjectsAndServes(t *testing.T) {
	c := newCluster(webhookConfigs()...)
	m := c.manager()
	_, err := m.GetCertificate(nil)
	require.Error(t, err, "no certificate yet")

	require.NoError(t, m.sync(t.Context()))

	requireTrusted(t, c, m)
	require.Error(t, handshake(m.GetCertificate, c.bundles(t)[0], "other.lynq-system.svc"))

	s := c.secret(t)
	assert.Equal(t, corev1.SecretTypeTLS, s.Type)
	assert.Contains(t, s.Labels, ManagedLabel)
	require.Len(t, parseBundle(c.bundles(t)[0]), 1, "only the CA is injected")
	assert.Equal(t, s.Data[caKey], c.bundles(t)[0])
	block, rest := pem.Decode(s.Data[corev1.TLSPrivateKeyKey])
	require.NotNil(t, block)
	assert.Empty(t, rest, "the CA key is not stored")

	leaf := m.serving.Load().Leaf
	assert.False(t, leaf.IsCA)
	assert.Equal(t, []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}, leaf.ExtKeyUsage)
	assert.Equal(t, float64(leaf.NotAfter.Unix()), testutil.ToFloat64(metrics.WebhookCertExpiryTimestamp.WithLabelValues()))

	// Nothing to do: no write. A restarted process serves the stored certificate at once.
	writes := c.writes
	for range 3 {
		require.NoError(t, m.sync(t.Context()))
	}
	restarted := c.manager()
	require.NoError(t, restarted.sync(t.Context()))
	assert.Equal(t, writes, c.writes)
	assert.Equal(t, leaf.Raw, restarted.serving.Load().Certificate[0])
}

func TestUnusableSecretIsReplaced(t *testing.T) {
	other := issue(t, testDNS)
	tests := map[string]func(d map[string][]byte){
		"no data":             func(d map[string][]byte) { clear(d) },
		"empty certificate":   func(d map[string][]byte) { d[corev1.TLSCertKey] = nil },
		"empty key":           func(d map[string][]byte) { d[corev1.TLSPrivateKeyKey] = nil },
		"no CA":               func(d map[string][]byte) { delete(d, caKey) },
		"garbage certificate": func(d map[string][]byte) { d[corev1.TLSCertKey] = []byte("x") },
		"garbage CA":          func(d map[string][]byte) { d[caKey] = []byte("x") },
		"key of another":      func(d map[string][]byte) { d[corev1.TLSPrivateKeyKey] = other[corev1.TLSPrivateKeyKey] },
		"CA of another":       func(d map[string][]byte) { d[caKey] = other[caKey] },
		"CA is not a CA":      func(d map[string][]byte) { d[caKey] = d[corev1.TLSCertKey] },
		"another DNS name":    func(d map[string][]byte) { copyInto(d, issue(t, "other.lynq-system.svc")) },
	}
	for name, corrupt := range tests {
		t.Run(name, func(t *testing.T) {
			data := issue(t, testDNS)
			corrupt(data)
			c := newCluster(append(webhookConfigs(), &corev1.Secret{
				ObjectMeta: metav1.ObjectMeta{Namespace: testNS, Name: testSecret, Labels: map[string]string{ManagedLabel: "true"}},
				Data:       data,
			})...)
			m := c.manager()
			require.NoError(t, m.sync(t.Context()))
			requireTrusted(t, c, m)
		})
	}
}

func copyInto(dst, src map[string][]byte) {
	for k, v := range src {
		dst[k] = v
	}
}

func TestParseValidity(t *testing.T) {
	data := issue(t, testDNS)
	pair, _, err := parse(data, testDNS, time.Now())
	require.NoError(t, err, "a certificate just issued is not due for renewal")
	renewAt := pair.Leaf.NotAfter.Add(-renewBefore)

	for name, tt := range map[string]struct {
		now time.Time
		ok  bool
	}{
		"before renewal": {renewAt.Add(-time.Minute), true},
		"after renewal":  {renewAt.Add(time.Minute), false},
		"expired":        {pair.Leaf.NotAfter.Add(time.Minute), false},
		"not yet valid":  {pair.Leaf.NotBefore.Add(-time.Minute), false},
	} {
		t.Run(name, func(t *testing.T) {
			_, _, err := parse(data, testDNS, tt.now)
			assert.Equal(t, tt.ok, err == nil, "%v", err)
		})
	}

	for k := range data {
		data[k] = append(data[k], "\n\n"...)
	}
	_, _, err = parse(data, testDNS, time.Now())
	require.NoError(t, err, "trailing blank lines")
}

func TestForeignSecretIsNotOverwritten(t *testing.T) {
	foreign := &corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{Namespace: testNS, Name: testSecret},
		Data:       map[string][]byte{"mine": []byte("x")},
	}
	c := newCluster(append(webhookConfigs(), foreign)...)
	require.ErrorContains(t, c.manager().sync(t.Context()), ManagedLabel)
	assert.Equal(t, foreign.Data, c.secret(t).Data)
	assert.Zero(t, c.writes)
}

func TestMergeBundle(t *testing.T) {
	now := time.Now()
	ca, oldCA := issue(t, testDNS)[caKey], issue(t, testDNS)[caKey]
	newCA := parseBundle(ca)[0]
	certManagerLeaf := toPEM(selfSigned(t, now.Add(time.Hour)))
	expired := toPEM(selfSigned(t, now.Add(-time.Hour)))
	key := issue(t, testDNS)[corev1.TLSPrivateKeyKey]
	join := func(p ...[]byte) []byte { return bytes.Join(p, nil) }

	for name, tt := range map[string]struct{ in, want []byte }{
		"empty":                            {nil, ca},
		"unchanged":                        {join(oldCA, ca), join(oldCA, ca)},
		"keeps a CA":                       {oldCA, join(oldCA, ca)},
		"keeps cert-manager's non-CA leaf": {certManagerLeaf, join(certManagerLeaf, ca)},
		"drops expired":                    {join(expired, oldCA), join(oldCA, ca)},
		"drops duplicates":                 {join(oldCA, oldCA, ca, ca), join(oldCA, ca)},
		"drops garbage":                    {[]byte("not PEM"), ca},
		"drops a private key":              {join(key, oldCA), join(oldCA, ca)},
	} {
		t.Run(name, func(t *testing.T) {
			assert.Equal(t, string(tt.want), string(mergeBundle(tt.in, newCA, now)))
		})
	}

	// Two CAs may have the same subject (client-go names them by the second).
	for _, d := range []map[string][]byte{issue(t, testDNS), issue(t, testDNS)} {
		pair, _, err := parse(d, testDNS, now)
		require.NoError(t, err)
		get := func(*tls.ClientHelloInfo) (*tls.Certificate, error) { return pair, nil }
		bundle := mergeBundle(join(oldCA, d[caKey]), newCA, now)
		require.NoError(t, handshake(get, bundle, testDNS))
	}

	// Yearly CAs are pruned as they expire, so renewals do not grow the bundle.
	var bundle []byte
	at := now
	for range 10 {
		next, err := x509.ParseCertificate(selfSigned(t, at.Add(365*24*time.Hour)).Certificate[0])
		require.NoError(t, err)
		bundle = mergeBundle(bundle, next, at)
		at = at.Add(365*24*time.Hour - renewBefore)
	}
	assert.LessOrEqual(t, len(parseBundle(bundle)), 2)
}

func TestMigrationKeepsTheOldPodTrusted(t *testing.T) {
	old := selfSigned(t, time.Now().Add(time.Hour))
	objs := webhookConfigs()
	v, mu := objs[0].(*admissionv1.ValidatingWebhookConfiguration), objs[1].(*admissionv1.MutatingWebhookConfiguration)
	for i := range 2 {
		v.Webhooks[i].ClientConfig.CABundle = toPEM(old)
		mu.Webhooks[i].ClientConfig.CABundle = toPEM(old)
	}
	c := newCluster(objs...)
	m := c.manager()
	require.NoError(t, m.sync(t.Context()))

	requireTrusted(t, c, m)
	for _, bundle := range c.bundles(t) {
		require.NoError(t, handshake(func(*tls.ClientHelloInfo) (*tls.Certificate, error) { return &old, nil }, bundle, testDNS))
	}
}

func TestRenewalServesTheNewCertificateOnlyOnceItsCAIsInjected(t *testing.T) {
	c := newCluster(webhookConfigs()...)
	a, b := c.manager(), c.manager()
	require.NoError(t, a.sync(t.Context()))
	require.NoError(t, b.sync(t.Context()))
	old := a.serving.Load().Certificate[0]
	require.Equal(t, old, b.serving.Load().Certificate[0])

	// The Secret goes bad, and one of the two webhook configurations cannot be written.
	s := c.secret(t)
	s.Data[corev1.TLSCertKey] = []byte("x")
	require.NoError(t, c.Client.Update(t.Context(), s))
	c.fail = func(obj client.Object) error {
		if _, ok := obj.(*admissionv1.MutatingWebhookConfiguration); ok {
			return errors.New("API server down")
		}
		return nil
	}
	for range 3 {
		require.Error(t, a.sync(t.Context()))
		require.Error(t, b.sync(t.Context()))
		requireTrusted(t, c, a)
		requireTrusted(t, c, b)
	}
	require.Equal(t, old, a.serving.Load().Certificate[0])

	// It recovers: the CA first, the certificate one sync later. Both replicas stay trusted.
	c.fail = nil
	require.NoError(t, a.sync(t.Context()))
	require.Equal(t, old, a.serving.Load().Certificate[0])
	requireTrusted(t, c, a)
	require.NoError(t, a.sync(t.Context()))
	require.NotEqual(t, old, a.serving.Load().Certificate[0])
	requireTrusted(t, c, a)
	requireTrusted(t, c, b)

	// b waits as well, although a had already injected the CA.
	require.NoError(t, b.sync(t.Context()))
	require.Equal(t, old, b.serving.Load().Certificate[0])
	require.NoError(t, b.sync(t.Context()))
	require.Equal(t, a.serving.Load().Certificate[0], b.serving.Load().Certificate[0])
}

func TestRenewalIsDue(t *testing.T) {
	c := newCluster(webhookConfigs()...)
	m := c.manager()
	require.NoError(t, m.sync(t.Context()))
	old := c.secret(t).Data[corev1.TLSCertKey]

	m.now = func() time.Time { return time.Now().Add(366*24*time.Hour - renewBefore) }
	require.NoError(t, m.sync(t.Context()))
	assert.NotEqual(t, old, c.secret(t).Data[corev1.TLSCertKey])
}

func TestMissingWebhookConfigurationIsRetried(t *testing.T) {
	objs := webhookConfigs()
	c := newCluster(objs[0])
	m := c.manager()
	require.ErrorContains(t, m.sync(t.Context()), mName)
	assert.Zero(t, c.writes)

	require.NoError(t, c.Create(t.Context(), objs[1]))
	require.NoError(t, m.sync(t.Context()))
	requireTrusted(t, c, m)
}

func TestReplicasStartingTogetherConverge(t *testing.T) {
	c := newCluster(webhookConfigs()...)
	managers := []*Manager{c.manager(), c.manager(), c.manager()}
	var wg sync.WaitGroup
	for _, m := range managers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			assert.NoError(t, m.syncWithRetry(t.Context()))
		}()
	}
	wg.Wait()
	for _, m := range managers {
		require.NoError(t, m.sync(t.Context()))
		requireTrusted(t, c, m)
		assert.Equal(t, managers[0].serving.Load().Certificate[0], m.serving.Load().Certificate[0])
	}
}

func TestStartStopsWithItsContext(t *testing.T) {
	c := newCluster(webhookConfigs()...)
	m := c.manager()
	assert.False(t, m.NeedLeaderElection())
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error)
	go func() { done <- m.Start(ctx) }()
	require.Eventually(t, func() bool { return m.serving.Load() != nil }, 10*time.Second, 10*time.Millisecond,
		"the first sync does not wait for the interval")
	cancel()
	require.NoError(t, <-done)
}
