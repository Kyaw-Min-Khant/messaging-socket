package history

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/kmk-mobile/messaging-socket/services/messaging-service/internal/auth"
	"github.com/kmk-mobile/messaging-socket/services/messaging-service/internal/store"
)

const secret = "test-secret"

type fakeStore struct {
	a, b string
	page int
}

func (f *fakeStore) ListMessages(_ context.Context, a, b string, page, _ int) ([]store.Message, error) {
	f.a, f.b, f.page = a, b, page
	return []store.Message{}, nil
}

func TestHandler(t *testing.T) {
	tok, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, auth.Claims{
		UserID:           "650000000000000000000001",
		RegisteredClaims: jwt.RegisteredClaims{ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour))},
	}).SignedString([]byte(secret))

	cases := []struct {
		name, friend, query, cookie string
		wantCode, wantPage          int
	}{
		{"no token", "650000000000000000000002", "", "", http.StatusUnauthorized, 0},
		{"bad friend id", "nope", "", tok, http.StatusBadRequest, 0},
		{"ok, page clamped to 1", "650000000000000000000002", "?page=-3", tok, http.StatusOK, 1},
		{"ok, page 2", "650000000000000000000002", "?page=2", tok, http.StatusOK, 2},
	}
	for _, c := range cases {
		st := &fakeStore{}
		mux := http.NewServeMux()
		mux.Handle("GET /v1/api/conversations/{friendID}/messages", Handler(st, secret))
		r := httptest.NewRequest("GET", "/v1/api/conversations/"+c.friend+"/messages"+c.query, nil)
		if c.cookie != "" {
			r.Header.Set("Cookie", "token="+c.cookie)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)

		if w.Code != c.wantCode {
			t.Errorf("%s: status %d, want %d (%s)", c.name, w.Code, c.wantCode, w.Body)
		}
		if st.page != c.wantPage {
			t.Errorf("%s: page %d, want %d", c.name, st.page, c.wantPage)
		}
		if c.wantCode == http.StatusOK && (st.a != "650000000000000000000001" || !strings.Contains(w.Body.String(), `"data":[]`)) {
			t.Errorf("%s: wrong user or body: %s %s", c.name, st.a, w.Body)
		}
	}
}

type fakeConversations struct{ user string }

func (f *fakeConversations) ListConversations(_ context.Context, userID string) ([]store.Conversation, error) {
	f.user = userID
	return []store.Conversation{}, nil
}

func TestConversationsHandler(t *testing.T) {
	tok, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, auth.Claims{UserID: "650000000000000000000001"}).
		SignedString([]byte(secret))
	for header, want := range map[string]int{"": http.StatusUnauthorized, "Bearer " + tok: http.StatusOK} {
		st := &fakeConversations{}
		r := httptest.NewRequest("GET", "/v1/api/conversations", nil)
		r.Header.Set("Authorization", header)
		w := httptest.NewRecorder()
		ConversationsHandler(st, secret)(w, r)
		if w.Code != want {
			t.Errorf("status %d, want %d (%s)", w.Code, want, w.Body)
		}
		if want == http.StatusOK && (st.user != "650000000000000000000001" || !strings.Contains(w.Body.String(), `"data":[]`)) {
			t.Errorf("wrong user or body: %s %s", st.user, w.Body)
		}
	}
}
