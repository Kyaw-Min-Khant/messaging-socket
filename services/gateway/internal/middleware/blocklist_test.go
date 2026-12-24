package middleware

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"testing"
)

func fakeToken(userID string) string {
	enc := base64.RawURLEncoding.EncodeToString
	return enc([]byte(`{"alg":"HS256"}`)) + "." + enc([]byte(`{"userId":"`+userID+`"}`)) + ".sig"
}

func TestBlocklist(t *testing.T) {
	identity := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/blocked-users" || r.Header.Get("X-Internal-Secret") != "s3cret" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		_, _ = w.Write([]byte(`{"ids":["banned1"]}`))
	}))
	defer identity.Close()

	b := NewBlocklist(identity.URL, "s3cret")
	if err := b.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	h := b.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))

	do := func(set func(*http.Request)) int {
		req := httptest.NewRequest("GET", "/v1/api/expenses", nil)
		set(req)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		return w.Code
	}
	cases := map[string]struct {
		set  func(*http.Request)
		want int
	}{
		"banned bearer": {func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+fakeToken("banned1")) }, 403},
		"banned cookie": {func(r *http.Request) { r.AddCookie(&http.Cookie{Name: "token", Value: fakeToken("banned1")}) }, 403},
		"other user":    {func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+fakeToken("ok1")) }, 200},
		"no token":      {func(r *http.Request) {}, 200},
		"garbage token": {func(r *http.Request) { r.Header.Set("Authorization", "Bearer x.%%%.y") }, 200},
	}
	for name, c := range cases {
		if got := do(c.set); got != c.want {
			t.Errorf("%s: %d, want %d", name, got, c.want)
		}
	}

	// A failed refresh keeps the last good list.
	bad := NewBlocklist(identity.URL, "wrong")
	bad.ids = map[string]bool{"banned1": true}
	if err := bad.Refresh(context.Background()); err == nil {
		t.Error("expected error with wrong secret")
	}
	if !bad.ids["banned1"] {
		t.Error("list dropped after failed refresh")
	}
}
