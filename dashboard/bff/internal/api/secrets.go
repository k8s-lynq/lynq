package api

import (
	"strings"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func redactSecretData(value interface{}) {
	switch value := value.(type) {
	case *unstructured.Unstructured:
		redactSecretData(value.Object)
	case *unstructured.UnstructuredList:
		redactSecretData(value.Object)
		for _, item := range value.Items {
			redactSecretData(item.Object)
		}
	case map[string]interface{}:
		kind, _ := value["kind"].(string)
		if strings.EqualFold(kind, "Secret") {
			_, hasData := value["data"].(map[string]interface{})
			_, hasStringData := value["stringData"].(map[string]interface{})
			_, hasMetadata := value["metadata"].(map[string]interface{})
			if hasData || hasStringData || hasMetadata {
				redactSecret(value)
			}
		}
		if kind == "LynqForm" || kind == "LynqNode" {
			// The annotation can contain a copy of a Secret template since removed from spec.
			removeLastApplied(value)
			templates, _, _ := unstructured.NestedFieldNoCopy(value, "spec", "secrets")
			if entries, ok := templates.([]interface{}); ok {
				for _, entry := range entries {
					if template, ok := entry.(map[string]interface{}); ok {
						if spec, ok := template["spec"].(map[string]interface{}); ok {
							redactSecret(spec)
						}
					}
				}
			}
		}
		for _, field := range value {
			redactSecretData(field)
		}
	case []interface{}:
		for _, item := range value {
			redactSecretData(item)
		}
	case []map[string]interface{}:
		for _, item := range value {
			redactSecretData(item)
		}
	}
}

func redactSecret(object map[string]interface{}) {
	delete(object, "data")
	delete(object, "stringData")
	removeLastApplied(object)
}

func removeLastApplied(object map[string]interface{}) {
	unstructured.RemoveNestedField(object, "metadata", "annotations", "kubectl.kubernetes.io/last-applied-configuration")
}
