package session

import (
	"path"
	"strings"
)

// cwdTracker only observes complete, locally entered commands. It never probes
// a remote host in the background and never changes the shell's working state.
type cwdTracker struct {
	input  []byte
	cursor int
	escape []byte
}

func (t *cwdTracker) reset() {
	t.input = t.input[:0]
	t.cursor = 0
}

func (t *cwdTracker) insert(value byte) {
	t.input = append(t.input, 0)
	copy(t.input[t.cursor+1:], t.input[t.cursor:])
	t.input[t.cursor] = value
	t.cursor++
}

func (t *cwdTracker) backspace() {
	if t.cursor == 0 {
		return
	}
	copy(t.input[t.cursor-1:], t.input[t.cursor:])
	t.input = t.input[:len(t.input)-1]
	t.cursor--
}

func (t *cwdTracker) deleteForward() {
	if t.cursor >= len(t.input) {
		return
	}
	copy(t.input[t.cursor:], t.input[t.cursor+1:])
	t.input = t.input[:len(t.input)-1]
}

func (t *cwdTracker) deleteWord() {
	start := t.cursor
	for start > 0 && t.input[start-1] == ' ' {
		start--
	}
	for start > 0 && t.input[start-1] != ' ' {
		start--
	}
	copy(t.input[start:], t.input[t.cursor:])
	t.input = t.input[:len(t.input)-(t.cursor-start)]
	t.cursor = start
}

func (t *cwdTracker) applyEscape(sequence []byte) {
	value := string(sequence)
	switch {
	case value == "\x1bb":
		for t.cursor > 0 && t.input[t.cursor-1] == ' ' {
			t.cursor--
		}
		for t.cursor > 0 && t.input[t.cursor-1] != ' ' {
			t.cursor--
		}
	case value == "\x1bf":
		for t.cursor < len(t.input) && t.input[t.cursor] == ' ' {
			t.cursor++
		}
		for t.cursor < len(t.input) && t.input[t.cursor] != ' ' {
			t.cursor++
		}
	case value == "\x1b[3~":
		t.deleteForward()
	case value == "\x1b[H", value == "\x1bOH", value == "\x1b[1~":
		t.cursor = 0
	case value == "\x1b[F", value == "\x1bOF", value == "\x1b[4~":
		t.cursor = len(t.input)
	case len(value) >= 3 && value[0] == '\x1b' && value[len(value)-1] == 'D':
		if t.cursor > 0 {
			t.cursor--
		}
	case len(value) >= 3 && value[0] == '\x1b' && value[len(value)-1] == 'C':
		if t.cursor < len(t.input) {
			t.cursor++
		}
	}
}

func escapeComplete(sequence []byte) bool {
	if len(sequence) < 2 {
		return false
	}
	if sequence[1] == '[' {
		return len(sequence) >= 3 && sequence[len(sequence)-1] >= 0x40 && sequence[len(sequence)-1] <= 0x7e
	}
	if sequence[1] == 'O' {
		return len(sequence) >= 3
	}
	return true
}

func (t *cwdTracker) write(data []byte, cwd, home string) []string {
	var changes []string
	for _, value := range data {
		if len(t.escape) > 0 {
			t.escape = append(t.escape, value)
			if !escapeComplete(t.escape) {
				continue
			}
			t.applyEscape(t.escape)
			t.escape = t.escape[:0]
			continue
		}
		switch value {
		case 27:
			t.escape = append(t.escape[:0], value)
		case 3:
			t.reset()
		case 8, 127:
			t.backspace()
		case 1:
			t.cursor = 0
		case 5:
			t.cursor = len(t.input)
		case 21:
			copy(t.input, t.input[t.cursor:])
			t.input = t.input[:len(t.input)-t.cursor]
			t.cursor = 0
		case 11:
			t.input = t.input[:t.cursor]
		case 23:
			t.deleteWord()
		case 4:
			t.deleteForward()
		case '\r', '\n':
			command := string(t.input)
			t.reset()
			for _, part := range splitCommand(command) {
				if next, ok := cdTarget(part, cwd, home); ok {
					cwd = next
					changes = append(changes, next)
				}
			}
		default:
			if value >= 32 {
				t.insert(value)
			}
		}
	}
	return changes
}

func splitCommand(command string) []string {
	var result []string
	start := 0
	var quote byte
	escaped := false
	for i := 0; i < len(command); i++ {
		c := command[i]
		if escaped {
			escaped = false
			continue
		}
		if c == '\\' {
			escaped = true
			continue
		}
		if quote != 0 {
			if c == quote {
				quote = 0
			}
			continue
		}
		if c == '\'' || c == '"' {
			quote = c
			continue
		}
		if c == ';' || ((c == '&' || c == '|') && i+1 < len(command) && command[i+1] == c) {
			result = append(result, command[start:i])
			if c != ';' {
				i++
			}
			start = i + 1
		}
	}
	return append(result, command[start:])
}

func cdTarget(command, cwd, home string) (string, bool) {
	command = strings.TrimSpace(command)
	if command == "cd" {
		if home != "" {
			return home, true
		}
		return "", false
	}
	if !strings.HasPrefix(command, "cd ") {
		return "", false
	}
	target := strings.TrimSpace(strings.TrimPrefix(command, "cd "))
	target = strings.TrimSpace(strings.TrimPrefix(target, "-- "))
	if target == "" || target == "-" {
		return "", false
	}
	if len(target) >= 2 && ((target[0] == '\'' && target[len(target)-1] == '\'') || (target[0] == '"' && target[len(target)-1] == '"')) {
		target = target[1 : len(target)-1]
	}
	target = strings.ReplaceAll(target, "\\ ", " ")
	switch {
	case target == "~":
		return home, home != ""
	case strings.HasPrefix(target, "~/"):
		return path.Join(home, target[2:]), home != ""
	case strings.HasPrefix(target, "/"):
		return path.Clean(target), true
	default:
		return path.Join(cwd, target), cwd != ""
	}
}
