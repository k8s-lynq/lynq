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
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	admissionv1 "k8s.io/api/admissionregistration/v1"
	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/envtest"
	"sigs.k8s.io/yaml"
)

// TestAgainstRealAPIServer runs the manager with the permissions of config/rbac/role.yaml.
func TestAgainstRealAPIServer(t *testing.T) {
	if os.Getenv("KUBEBUILDER_ASSETS") == "" {
		t.Skip("needs the envtest binaries: run it with make test")
	}
	ctx := t.Context()
	env := &envtest.Environment{}
	cfg, err := env.Start()
	require.NoError(t, err)
	t.Cleanup(func() { _ = env.Stop() })
	admin, err := client.New(cfg, client.Options{})
	require.NoError(t, err)

	objs := webhookConfigs()
	foreign := objs[0].DeepCopyObject().(*admissionv1.ValidatingWebhookConfiguration)
	foreign.Name = "someone-elses"
	objs = append(objs, foreign, &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: testNS}})
	for _, obj := range objs {
		complete(obj)
		require.NoError(t, admin.Create(ctx, obj))
	}

	user, err := env.AddUser(envtest.User{Name: "lynq"}, nil)
	require.NoError(t, err)
	lynq, err := client.New(user.Config(), client.Options{})
	require.NoError(t, err)
	m := &Manager{Client: lynq, Reader: lynq, SecretName: testSecret, ValidatingConfigName: vName, MutatingConfigName: mName}

	err = m.sync(ctx)
	require.True(t, apierrors.IsForbidden(err), "without permissions: %v", err)
	_, err = m.GetCertificate(nil)
	require.Error(t, err)

	role := &rbacv1.ClusterRole{}
	raw, err := os.ReadFile(filepath.Join("..", "..", "config", "rbac", "role.yaml"))
	require.NoError(t, err)
	require.NoError(t, yaml.Unmarshal(raw, role))
	require.NoError(t, admin.Create(ctx, role))
	require.NoError(t, admin.Create(ctx, &rbacv1.ClusterRoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: "lynq"},
		RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "ClusterRole", Name: role.Name},
		Subjects:   []rbacv1.Subject{{Kind: rbacv1.UserKind, Name: "lynq"}},
	}))
	require.Eventually(t, func() bool { return m.syncWithRetry(ctx) == nil }, 10*time.Second, 100*time.Millisecond)

	get := func(name string) *admissionv1.ValidatingWebhookConfiguration {
		t.Helper()
		v := &admissionv1.ValidatingWebhookConfiguration{}
		require.NoError(t, admin.Get(ctx, client.ObjectKey{Name: name}, v))
		return v
	}
	trusted := func() {
		t.Helper()
		for _, bundle := range bundles(t, admin) {
			require.NoError(t, handshake(m.GetCertificate, bundle, testDNS))
		}
	}
	trusted()

	// Only the CA bundles changed, and Lynq owns nothing else.
	before, after := objs[0].(*admissionv1.ValidatingWebhookConfiguration), get(vName)
	for i := range after.Webhooks {
		after.Webhooks[i].ClientConfig.CABundle = nil
	}
	assert.Equal(t, before.Webhooks, after.Webhooks)
	assert.Empty(t, get("someone-elses").Webhooks[0].ClientConfig.CABundle)

	// Nothing to do writes nothing.
	resourceVersion := get(vName).ResourceVersion
	require.NoError(t, m.sync(ctx))
	assert.Equal(t, resourceVersion, get(vName).ResourceVersion)

	// A cleared bundle is restored.
	cleared := get(vName)
	cleared.Webhooks[0].ClientConfig.CABundle = nil
	require.NoError(t, admin.Update(ctx, cleared))
	require.NoError(t, m.sync(ctx))
	trusted()

	// Another configuration is out of reach.
	theirs := get("someone-elses")
	theirs.Labels = map[string]string{"x": "y"}
	require.True(t, apierrors.IsForbidden(lynq.Patch(ctx, theirs, client.MergeFrom(get("someone-elses")))))
}

// complete fills in what the API server requires and the fake client does not.
func complete(obj client.Object) {
	none := admissionv1.SideEffectClassNone
	switch o := obj.(type) {
	case *admissionv1.ValidatingWebhookConfiguration:
		for i := range o.Webhooks {
			o.Webhooks[i].Name += ".kb.io"
			o.Webhooks[i].SideEffects = &none
			o.Webhooks[i].AdmissionReviewVersions = []string{"v1"}
		}
	case *admissionv1.MutatingWebhookConfiguration:
		for i := range o.Webhooks {
			o.Webhooks[i].Name += ".kb.io"
			o.Webhooks[i].SideEffects = &none
			o.Webhooks[i].AdmissionReviewVersions = []string{"v1"}
		}
	}
}
