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
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// EDIT THIS FILE!  THIS IS SCAFFOLDING FOR YOU TO OWN!
// NOTE: json tags are required.  Any new fields you add must have json tags for the fields to be serialized.

// SourceType defines the type of external datasource
// +kubebuilder:validation:Enum=mysql;postgresql;sqlite
type SourceType string

const (
	SourceTypeMySQL      SourceType = "mysql"
	SourceTypePostgreSQL SourceType = "postgresql"
	SourceTypeSQLite     SourceType = "sqlite"
)

// MySQLSource defines MySQL connection parameters
type MySQLSource struct {
	// Host is the MySQL server hostname or IP
	// +kubebuilder:validation:Required
	Host string `json:"host"`

	// Port is the MySQL server port
	// +kubebuilder:validation:Required
	// +kubebuilder:validation:Minimum=1
	// +kubebuilder:validation:Maximum=65535
	// +kubebuilder:default=3306
	Port int32 `json:"port"`

	// Username is the MySQL username
	// +kubebuilder:validation:Required
	Username string `json:"username"`

	// PasswordRef references a Secret containing the MySQL password
	// +optional
	PasswordRef *SecretRef `json:"passwordRef,omitempty"`

	// Database is the MySQL database name
	// +kubebuilder:validation:Required
	Database string `json:"database"`

	// Table is the MySQL table name containing node data
	// +kubebuilder:validation:Required
	Table string `json:"table"`
}

// PostgreSQLSource defines PostgreSQL connection parameters
type PostgreSQLSource struct {
	// Host is the PostgreSQL server hostname or IP
	// +kubebuilder:validation:Required
	Host string `json:"host"`

	// Port is the PostgreSQL server port
	// +kubebuilder:validation:Required
	// +kubebuilder:validation:Minimum=1
	// +kubebuilder:validation:Maximum=65535
	// +kubebuilder:default=5432
	Port int32 `json:"port"`

	// Username is the PostgreSQL username
	// +kubebuilder:validation:Required
	Username string `json:"username"`

	// PasswordRef references a Secret containing the PostgreSQL password
	// +optional
	PasswordRef *SecretRef `json:"passwordRef,omitempty"`

	// Database is the PostgreSQL database name
	// +kubebuilder:validation:Required
	Database string `json:"database"`

	// Table is the PostgreSQL table name containing node data
	// +kubebuilder:validation:Required
	Table string `json:"table"`
	// Schema optionally qualifies the table or view.
	Schema string `json:"schema,omitempty"`
	// SSLMode controls server certificate verification. verify-full uses the system trust store.
	// +kubebuilder:validation:Enum=disable;require;verify-ca;verify-full
	// +kubebuilder:default="verify-full"
	SSLMode string `json:"sslMode,omitempty"`
}

// SQLiteSource reads an operator-mounted file under /var/lib/lynq/sqlite/<hub namespace>/.
type SQLiteSource struct {
	// File is a single file name within the namespace's administrator-provisioned directory.
	// +kubebuilder:validation:Pattern=`^[a-zA-Z0-9][a-zA-Z0-9_.-]*$`
	File string `json:"file"`
	// Table names a table or view.
	// +kubebuilder:validation:MinLength=1
	Table string `json:"table"`
}

// DataSource defines the external datasource configuration
// +kubebuilder:validation:XValidation:rule="(self.type == 'mysql') == has(self.mysql) && (self.type == 'postgresql') == has(self.postgresql) && (self.type == 'sqlite') == has(self.sqlite)",message="configure exactly the selected datasource"
type DataSource struct {
	// Type selects the datasource engine: mysql, postgresql or sqlite
	// +kubebuilder:validation:Required
	Type SourceType `json:"type"`

	// SyncInterval is how often to sync from the datasource
	// +kubebuilder:validation:Required
	// +kubebuilder:validation:Pattern=`^[0-9]+(s|m|h)$`
	// +kubebuilder:default="30s"
	SyncInterval string `json:"syncInterval"`

	// MySQL contains MySQL-specific configuration
	// +optional
	MySQL *MySQLSource `json:"mysql,omitempty"`
	// PostgreSQL contains PostgreSQL-specific configuration
	// +optional
	PostgreSQL *PostgreSQLSource `json:"postgresql,omitempty"`

	// SQLite reads an operator-mounted file under /var/lib/lynq/sqlite/<hub namespace>/.
	// +optional
	SQLite *SQLiteSource `json:"sqlite,omitempty"`
}

// ValueMappings defines required column mappings
type ValueMappings struct {
	// UID is the column name for the node unique identifier
	// +kubebuilder:validation:Required
	UID string `json:"uid"`

	// HostOrURL is the column name for the node host or URL
	// Deprecated: Use extraValueMappings with the toHost() function instead
	// This field will be removed in v1.4.0
	// +optional
	HostOrURL string `json:"hostOrUrl,omitempty"`

	// Activate is the column name for the activation status
	// +kubebuilder:validation:Required
	Activate string `json:"activate"`
}

// LynqHubSpec defines the desired state of LynqHub.
type LynqHubSpec struct {
	// Source defines the external datasource configuration
	// +kubebuilder:validation:Required
	Source DataSource `json:"source"`

	// ValueMappings defines required column to variable mappings
	// +kubebuilder:validation:Required
	ValueMappings ValueMappings `json:"valueMappings"`

	// ExtraValueMappings defines additional custom column to variable mappings
	// Keys become template variables, values are column names
	// +optional
	ExtraValueMappings map[string]string `json:"extraValueMappings,omitempty"`
}

// LynqHubStatus defines the observed state of LynqHub.
type LynqHubStatus struct {
	// ObservedGeneration is the generation observed by the controller
	// +optional
	ObservedGeneration int64 `json:"observedGeneration,omitempty"`

	// ReferencingTemplates is the number of LynqForms referencing this hub
	// +optional
	ReferencingTemplates int32 `json:"referencingTemplates,omitempty"`

	// Desired is the total number of LynqNode CRs that should exist
	// Calculated as: ReferencingTemplates * ActiveRows
	// +optional
	Desired int32 `json:"desired,omitempty"`

	// Ready is the number of ready LynqNode resources
	// +optional
	Ready int32 `json:"ready,omitempty"`

	// Failed is the number of failed LynqNode resources
	// +optional
	Failed int32 `json:"failed,omitempty"`

	// Conditions represent the latest available observations of the hub's state
	// +optional
	// +patchMergeKey=type
	// +patchStrategy=merge
	Conditions []metav1.Condition `json:"conditions,omitempty" patchStrategy:"merge" patchMergeKey:"type"`
}

// +kubebuilder:object:root=true
// +kubebuilder:subresource:status
// +kubebuilder:printcolumn:name="Templates",type="integer",JSONPath=".status.referencingTemplates",description="Number of referencing templates"
// +kubebuilder:printcolumn:name="Desired",type="integer",JSONPath=".status.desired",description="Total node CRs (Templates * Rows)"
// +kubebuilder:printcolumn:name="Ready",type="integer",JSONPath=".status.ready",description="Number of ready nodes"
// +kubebuilder:printcolumn:name="Failed",type="integer",JSONPath=".status.failed",description="Number of failed nodes"
// +kubebuilder:printcolumn:name="Conditions",type="string",JSONPath=".status.conditions[?(@.type=='Ready')].reason",description="Condition reason"
// +kubebuilder:printcolumn:name="Age",type="date",JSONPath=".metadata.creationTimestamp"

// LynqHub is the Schema for the lynqhubs API.
type LynqHub struct {
	metav1.TypeMeta   `json:",inline"`
	metav1.ObjectMeta `json:"metadata,omitempty"`

	Spec   LynqHubSpec   `json:"spec,omitempty"`
	Status LynqHubStatus `json:"status,omitempty"`
}

// +kubebuilder:object:root=true

// LynqHubList contains a list of LynqHub.
type LynqHubList struct {
	metav1.TypeMeta `json:",inline"`
	metav1.ListMeta `json:"metadata,omitempty"`
	Items           []LynqHub `json:"items"`
}

func init() {
	SchemeBuilder.Register(&LynqHub{}, &LynqHubList{})
}
