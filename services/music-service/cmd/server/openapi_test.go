package main

import (
	"encoding/json"
	"testing"
)

// The spec is hand-written: fail the build if it stops parsing.
func TestOpenAPISpecParses(t *testing.T) {
	var spec struct {
		Paths map[string]any `json:"paths"`
	}
	if err := json.Unmarshal(openapiSpec, &spec); err != nil {
		t.Fatal(err)
	}
	if len(spec.Paths) == 0 {
		t.Fatal("no paths")
	}
}
