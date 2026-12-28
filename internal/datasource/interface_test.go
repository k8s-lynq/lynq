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

package datasource

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNewDatasource(t *testing.T) {
	tests := []struct {
		name       string
		sourceType SourceType
		config     Config
		wantErr    bool
		errMessage string
	}{
		{
			name:       "mysql datasource",
			sourceType: SourceTypeMySQL,
			config: Config{
				Host:     "127.0.0.1",
				Port:     1, // nothing listens here
				Username: "root",
				Password: "password",
				Database: "nodes",
			},
			wantErr:    true,
			errMessage: "failed to ping MySQL",
		},
		{
			name:       "postgresql datasource",
			sourceType: SourceTypePostgreSQL,
			config: Config{
				Host:     "127.0.0.1",
				Port:     1, // nothing listens here
				Username: "postgres",
				Password: "password",
				Database: "nodes",
			},
			wantErr:    true,
			errMessage: "failed to ping PostgreSQL",
		},
		{
			name:       "unsupported datasource type",
			sourceType: SourceType("mongodb"),
			config:     Config{},
			wantErr:    true,
			errMessage: "unsupported datasource type: mongodb",
		},
		{
			name:       "empty datasource type",
			sourceType: SourceType(""),
			config:     Config{},
			wantErr:    true,
			errMessage: "unsupported datasource type:",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := NewDatasource(tt.sourceType, tt.config)

			if tt.wantErr {
				assert.Error(t, err)
				if tt.errMessage != "" {
					assert.Contains(t, err.Error(), tt.errMessage)
				}
				assert.Nil(t, got)
			} else {
				assert.NoError(t, err)
				assert.NotNil(t, got)
			}
		})
	}
}

func TestSourceType(t *testing.T) {
	// Test that source type constants are defined correctly
	assert.Equal(t, SourceType("mysql"), SourceTypeMySQL)
	assert.Equal(t, SourceType("postgresql"), SourceTypePostgreSQL)
}
