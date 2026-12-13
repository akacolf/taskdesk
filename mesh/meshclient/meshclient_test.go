package meshclient

import "testing"

func TestHasOriginPrefix(t *testing.T) {
	for _, tc := range []struct {
		name   string
		loc    string
		origin string
		want   bool
	}{
		{"exact match", "http://localhost", "http://localhost", true},
		{"path boundary", "http://localhost/login", "http://localhost", true},
		{"query boundary", "http://localhost?next=/app", "http://localhost", true},
		{"fragment boundary", "http://localhost#top", "http://localhost", true},
		{"case insensitive origin", "HTTP://LocalHost/login", "http://localhost", true},
		{"port exact match", "http://127.0.0.1:8080", "http://127.0.0.1:8080", true},
		{"port path boundary", "http://127.0.0.1:8080/api?a=1#b", "http://127.0.0.1:8080", true},
		{"port prefix collision", "http://127.0.0.1:80800/path", "http://127.0.0.1:8080", false},
		{"subdomain suffix collision", "http://localhost.evil.example/path", "http://localhost", false},
		{"hyphenated host collision", "http://localhost-other/path", "http://localhost", false},
		{"different port on default-80 origin", "http://localhost:9000/path", "http://localhost", false},
		{"explicit port 80 does not double-port", "http://localhost:80/path", "http://localhost", false},
		{"userinfo collision", "http://localhost@evil.example/path", "http://localhost", false},
		{"backslash after host", `http://localhost\evil.example/path`, "http://localhost", false},
		{"scheme mismatch", "https://localhost/path", "http://localhost", false},
		{"relative path", "/login", "http://localhost", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := hasOriginPrefix(tc.loc, tc.origin); got != tc.want {
				t.Fatalf("hasOriginPrefix(%q, %q) = %v, want %v", tc.loc, tc.origin, got, tc.want)
			}
		})
	}
}

func TestRewriteLocation(t *testing.T) {
	const (
		self      = "http://127.0.0.1:23456"
		localPort = "23456"
	)
	for _, tc := range []struct {
		name   string
		host   string
		origin string
		loc    string
		want   string
	}{
		{
			name:   "empty location",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "",
			want:   "",
		},
		{
			name:   "same origin exact",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "http://localhost",
			want:   self,
		},
		{
			name:   "same origin path query fragment",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "http://localhost/login?next=%2Fhome#top",
			want:   self + "/login?next=%2Fhome#top",
		},
		{
			name:   "same origin query without slash",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "http://localhost?tab=1",
			want:   self + "?tab=1",
		},
		{
			name:   "same origin fragment without slash",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "http://localhost#section",
			want:   self + "#section",
		},
		{
			name:   "same origin case insensitive",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "HTTP://LOCALHOST/Callback?Code=AbC",
			want:   self + "/Callback?Code=AbC",
		},
		{
			name:   "host suffix collision left untouched",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "http://localhost.evil.example/path",
			want:   "http://localhost.evil.example/path",
		},
		{
			name:   "different port left untouched",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "http://localhost:9000/path",
			want:   "http://localhost:9000/path",
		},
		{
			name:   "userinfo lookalike left untouched",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "http://localhost@evil.example/path",
			want:   "http://localhost@evil.example/path",
		},
		{
			name:   "non-80 port same origin rewritten",
			host:   "127.0.0.1",
			origin: "http://127.0.0.1:8080",
			loc:    "http://127.0.0.1:8080/tasks?view=all",
			want:   self + "/tasks?view=all",
		},
		{
			name:   "non-80 port prefix collision left untouched",
			host:   "127.0.0.1",
			origin: "http://127.0.0.1:8080",
			loc:    "http://127.0.0.1:80800/path",
			want:   "http://127.0.0.1:80800/path",
		},
		{
			name:   "non-80 port userinfo collision left untouched",
			host:   "127.0.0.1",
			origin: "http://127.0.0.1:8080",
			loc:    "http://127.0.0.1:8080@evil.example/path",
			want:   "http://127.0.0.1:8080@evil.example/path",
		},
		{
			name:   "per-share origin rewritten",
			host:   "taskdesk.mesh.internal",
			origin: "http://taskdesk.mesh.internal",
			loc:    "http://0123456789abcdef.share.taskdesk.mesh.internal/app?x=1",
			want:   "http://0123456789abcdef.share.localhost:" + localPort + "/app?x=1",
		},
		{
			name:   "mesh host suffix collision left untouched",
			host:   "taskdesk.mesh.internal",
			origin: "http://taskdesk.mesh.internal",
			loc:    "http://taskdesk.mesh.internal.evil.example/path",
			want:   "http://taskdesk.mesh.internal.evil.example/path",
		},
		{
			name:   "relative redirect left untouched",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "/login",
			want:   "/login",
		},
		{
			name:   "external https redirect left untouched",
			host:   "localhost",
			origin: "http://localhost",
			loc:    "https://example.com/auth",
			want:   "https://example.com/auth",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := rewriteLocation(tc.loc, tc.origin, self, tc.host, localPort); got != tc.want {
				t.Fatalf("rewriteLocation(%q) = %q, want %q", tc.loc, got, tc.want)
			}
		})
	}
}
