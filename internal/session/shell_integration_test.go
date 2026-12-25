package session

import (
	"reflect"
	"strings"
	"testing"
)

func TestCWDOutputParserFiltersFragmentedPWDReports(t *testing.T) {
	var parser cwdOutputParser
	var directories []string
	var output []byte
	packet := []byte("before\x1b]7771;/app/www/html/trace/css\aafter")
	for _, value := range packet {
		output = append(output, parser.consume([]byte{value}, func(cwd string) {
			directories = append(directories, cwd)
		})...)
	}
	if string(output) != "beforeafter" {
		t.Fatalf("output = %q", output)
	}
	if !reflect.DeepEqual(directories, []string{"/app/www/html/trace/css"}) {
		t.Fatalf("directories = %v", directories)
	}
}

func TestShellIntegrationPreservesExistingPromptHooks(t *testing.T) {
	for _, fragment := range []string{"PROMPT_COMMAND", "precmd_functions", "stty echo", "$PWD"} {
		if !strings.Contains(shellPWDIntegration, fragment) {
			t.Fatalf("integration is missing %q", fragment)
		}
	}
}
