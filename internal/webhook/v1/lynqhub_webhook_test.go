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

package v1

import (
	"context"
	"strings"
	"testing"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

func TestLynqHubValidatorValidatesNameOnCreate(t *testing.T) {
	tests := []struct {
		name    string
		hubName string
		wantErr string
	}{
		{name: "63-character name is accepted", hubName: strings.Repeat("a", 63)},
		{name: "64-character name is rejected", hubName: strings.Repeat("a", 64), wantErr: "63 characters"},
		{name: "invalid label character is rejected", hubName: "hub/name", wantErr: "alphanumeric"},
	}

	v := &LynqHubValidator{}
	ctx := context.Background()
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			hub := &lynqv1.LynqHub{
				ObjectMeta: metav1.ObjectMeta{Name: tt.hubName},
				Spec: lynqv1.LynqHubSpec{
					ValueMappings: lynqv1.ValueMappings{UID: "id", Activate: "active"},
				},
			}
			_, err := v.ValidateCreate(ctx, hub)
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("create rejected: %v", err)
				}
			} else if err == nil || !strings.Contains(err.Error(), "metadata.name must be a valid value for the lynq.sh/hub label") ||
				!strings.Contains(err.Error(), tt.wantErr) {
				t.Errorf("create error = %v, want a metadata.name label error containing %q", err, tt.wantErr)
			}

			oldHub := hub.DeepCopy()
			oldHub.Finalizers = []string{"lynq.sh/hub-finalizer"}
			if _, err := v.ValidateUpdate(ctx, oldHub, hub); err != nil {
				t.Errorf("removing a finalizer from an existing hub was rejected: %v", err)
			}
		})
	}
}
