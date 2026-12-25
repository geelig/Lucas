package session

import "bytes"

// shellPWDIntegration installs a prompt hook after the user's shell startup
// files have loaded. ECHO is disabled by the PTY until this command completes,
// so the setup itself is not echoed into the terminal.
const shellPWDIntegration = `__lucasterm_pwd() { printf '\033]7771;%s\007' "$PWD"; }; case "$SHELL" in */zsh) precmd_functions+=(__lucasterm_pwd);; */bash) PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND; }__lucasterm_pwd";; esac; stty echo; __lucasterm_pwd` + "\n"

var pwdOSCPrefix = []byte("\x1b]7771;")

// cwdOutputParser removes private OSC PWD reports from terminal output. It
// handles packets split at any byte and never emits the control sequence.
type cwdOutputParser struct {
	pending []byte
}

func partialPrefixLength(data, prefix []byte) int {
	limit := len(data)
	if len(prefix)-1 < limit {
		limit = len(prefix) - 1
	}
	for length := limit; length > 0; length-- {
		if bytes.Equal(data[len(data)-length:], prefix[:length]) {
			return length
		}
	}
	return 0
}

func pwdOSCEnd(data []byte) (end, consumed int) {
	for index, value := range data {
		if value == 7 {
			return index, index + 1
		}
		if value == 0x1b && index+1 < len(data) && data[index+1] == '\\' {
			return index, index + 2
		}
	}
	return -1, 0
}

func (p *cwdOutputParser) consume(packet []byte, onCwd func(string)) []byte {
	data := make([]byte, 0, len(p.pending)+len(packet))
	data = append(data, p.pending...)
	data = append(data, packet...)
	p.pending = p.pending[:0]
	output := make([]byte, 0, len(data))
	for len(data) > 0 {
		start := bytes.Index(data, pwdOSCPrefix)
		if start < 0 {
			keep := partialPrefixLength(data, pwdOSCPrefix)
			output = append(output, data[:len(data)-keep]...)
			p.pending = append(p.pending, data[len(data)-keep:]...)
			break
		}
		output = append(output, data[:start]...)
		body := data[start+len(pwdOSCPrefix):]
		end, consumed := pwdOSCEnd(body)
		if end < 0 {
			p.pending = append(p.pending, data[start:]...)
			break
		}
		if cwd := string(body[:end]); cwd != "" {
			onCwd(cwd)
		}
		data = body[consumed:]
	}
	return output
}
