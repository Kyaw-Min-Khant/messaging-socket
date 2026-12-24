package middleware

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Blocklist rejects requests from banned or deleted users at the gateway, so
// every backend (messaging, expense, music) is covered, not just
// identity-service. The list comes from identity-service's
// /internal/blocked-users.
//
// The JWT signature is NOT verified here, on purpose: each backend still
// verifies it. Reading the unverified userId can only block a request, never
// let one through. A forged token naming a banned user is blocked, and a
// banned user who edits their own token fails the backend's signature check.
//
// ponytail: polled every 30 s, so a ban takes up to 30 s to apply, and an
// already-open WebSocket stays open until it reconnects. Mobile sockets that
// send the token in the Socket.IO auth payload (not a cookie or header) are
// not seen here. Kicking live sockets is a messaging-service change.
type Blocklist struct {
	url, secret string
	client      *http.Client

	mu  sync.RWMutex
	ids map[string]bool
}

func NewBlocklist(identityURL, internalSecret string) *Blocklist {
	return &Blocklist{
		url:    strings.TrimRight(identityURL, "/") + "/internal/blocked-users",
		secret: internalSecret,
		client: &http.Client{Timeout: 10 * time.Second},
		ids:    map[string]bool{},
	}
}

// Run refreshes the list now and then every interval until ctx ends. On a
// failed fetch it keeps the last good list (fail-open: backends still check auth).
func (b *Blocklist) Run(ctx context.Context, interval time.Duration) {
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		if err := b.Refresh(ctx); err != nil {
			log.Printf("⚠️ blocklist refresh: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (b *Blocklist) Refresh(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, "GET", b.url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("X-Internal-Secret", b.secret)
	res, err := b.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return &statusError{res.StatusCode}
	}
	var body struct {
		IDs []string `json:"ids"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return err
	}
	ids := make(map[string]bool, len(body.IDs))
	for _, id := range body.IDs {
		ids[id] = true
	}
	b.mu.Lock()
	b.ids = ids
	b.mu.Unlock()
	return nil
}

func (b *Blocklist) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id := userID(r); id != "" {
			b.mu.RLock()
			blocked := b.ids[id]
			b.mu.RUnlock()
			if blocked {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusForbidden)
				_ = json.NewEncoder(w).Encode(map[string]any{"success": false, "error": "Account is banned."})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// userID reads the unverified userId claim from the token cookie or Bearer header.
func userID(r *http.Request) string {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if c, err := r.Cookie("token"); err == nil {
		token = c.Value
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return ""
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return ""
	}
	var claims struct {
		UserID string `json:"userId"`
	}
	if json.Unmarshal(raw, &claims) != nil {
		return ""
	}
	return claims.UserID
}

type statusError struct{ code int }

func (e *statusError) Error() string { return "identity-service answered " + http.StatusText(e.code) }
