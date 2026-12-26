package tracks

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/kmk-mobile/messaging-socket/services/music-service/internal/auth"
)

const secret = "test-secret"

type memStore struct{ tracks map[string]Track }

func (m *memStore) List(context.Context, string, int, int) ([]Track, error) {
	out := []Track{}
	for _, t := range m.tracks {
		out = append(out, t)
	}
	return out, nil
}
func (m *memStore) Get(_ context.Context, id string) (Track, error) {
	t, ok := m.tracks[id]
	if !ok {
		return t, ErrNotFound
	}
	return t, nil
}
func (m *memStore) Create(_ context.Context, t Track) (Track, error) {
	t.ID = "11111111-1111-1111-1111-111111111111"
	m.tracks[t.ID] = t
	return t, nil
}
func (m *memStore) Update(_ context.Context, t Track) (Track, error) {
	if _, ok := m.tracks[t.ID]; !ok {
		return t, ErrNotFound
	}
	m.tracks[t.ID] = t
	return t, nil
}
func (m *memStore) Delete(_ context.Context, id string) (Track, error) {
	t, ok := m.tracks[id]
	if !ok {
		return t, ErrNotFound
	}
	delete(m.tracks, id)
	return t, nil
}

func token(t *testing.T, userID, role string) string {
	s, err := jwt.NewWithClaims(jwt.SigningMethodHS256, auth.Claims{
		UserID:           userID,
		Role:             role,
		RegisteredClaims: jwt.RegisteredClaims{ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour))},
	}).SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// fakeSupabase answers the Storage REST calls the way the real API does
// (shapes taken from @supabase/storage-js) and records what it was asked.
func fakeSupabase(t *testing.T, deleted *[]string) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("apikey") != "svc" || r.Header.Get("Authorization") != "Bearer svc" {
			w.WriteHeader(401)
			return
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		p := strings.TrimPrefix(r.URL.Path, "/storage/v1")
		switch {
		case r.Method == "POST" && strings.HasPrefix(p, "/object/upload/sign/music/"):
			_ = json.NewEncoder(w).Encode(map[string]any{"url": p + "?token=up"})
		case r.Method == "POST" && p == "/object/sign/music":
			out := []map[string]any{}
			for _, k := range body["paths"].([]any) {
				out = append(out, map[string]any{"path": k, "signedURL": "/object/sign/music/" + k.(string) + "?token=c"})
			}
			_ = json.NewEncoder(w).Encode(out)
		case r.Method == "POST" && strings.HasPrefix(p, "/object/sign/music/"):
			if body["expiresIn"] != float64(900) {
				t.Errorf("expiresIn = %v", body["expiresIn"])
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"signedURL": p + "?token=dl"})
		case r.Method == "DELETE" && p == "/object/music":
			for _, k := range body["prefixes"].([]any) {
				*deleted = append(*deleted, k.(string))
			}
			_, _ = w.Write([]byte("[]"))
		default:
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
			w.WriteHeader(404)
		}
	}))
}

func TestTracksAPI(t *testing.T) {
	var deleted []string
	sb := fakeSupabase(t, &deleted)
	defer sb.Close()
	store := &memStore{tracks: map[string]Track{}}
	api := &API{
		Store:     store,
		Storage:   NewSupabase(sb.URL, "svc", "music"),
		JWTSecret: secret,
	}
	mux := http.NewServeMux()
	api.Register(mux)

	do := func(method, path, tok, body string) (int, map[string]any) {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out
	}
	admin, user := token(t, "admin1", "admin"), token(t, "user1", "")

	if code, _ := do("GET", "/v1/api/music/tracks", "", ""); code != 401 {
		t.Errorf("no token: %d, want 401", code)
	}
	if code, _ := do("POST", "/v1/api/music/tracks/upload-url", user, `{"contentType":"audio/mpeg"}`); code != 403 {
		t.Errorf("non-admin upload-url: %d, want 403", code)
	}
	if code, _ := do("POST", "/v1/api/music/tracks/upload-url", admin, `{"contentType":"text/html"}`); code != 400 {
		t.Errorf("bad content type: %d, want 400", code)
	}

	code, res := do("POST", "/v1/api/music/tracks/upload-url", admin, `{"contentType":"audio/mpeg"}`)
	if code != 200 {
		t.Fatalf("upload-url: %d %v", code, res)
	}
	data := res["data"].(map[string]any)
	key := data["key"].(string)
	if !strings.HasPrefix(key, "tracks/") || !strings.HasSuffix(key, ".mp3") {
		t.Errorf("key %q", key)
	}
	if u := data["url"].(string); u != sb.URL+"/storage/v1/object/upload/sign/music/"+key+"?token=up" {
		t.Errorf("upload url %q", u)
	}

	if code, _ := do("POST", "/v1/api/music/tracks", admin, `{"title":"x","objectKey":"../etc"}`); code != 400 {
		t.Errorf("foreign key: %d, want 400", code)
	}
	code, res = do("POST", "/v1/api/music/tracks", admin, `{"title":"Song","artist":"A","objectKey":"`+key+`","coverKey":"covers/c1.jpg"}`)
	if code != 201 {
		t.Fatalf("create: %d %v", code, res)
	}
	id := res["data"].(map[string]any)["id"].(string)

	code, res = do("GET", "/v1/api/music/tracks/"+id+"/stream", user, "")
	if code != 200 || res["data"].(map[string]any)["url"] != sb.URL+"/storage/v1/object/sign/music/"+key+"?token=dl" {
		t.Errorf("stream: %d %v", code, res)
	}
	code, res = do("GET", "/v1/api/music/tracks", user, "")
	if list := res["data"].([]any); code != 200 || len(list) != 1 ||
		list[0].(map[string]any)["coverUrl"] != sb.URL+"/storage/v1/object/sign/music/covers/c1.jpg?token=c" {
		t.Errorf("list: %d %v", code, res)
	}
	if code, _ := do("GET", "/v1/api/music/tracks/not-a-uuid/stream", user, ""); code != 400 {
		t.Errorf("bad id: %d, want 400", code)
	}
	if code, _ := do("GET", "/v1/api/music/tracks/22222222-2222-2222-2222-222222222222/stream", user, ""); code != 404 {
		t.Errorf("missing: %d, want 404", code)
	}
	// Edit: metadata only keeps both files.
	if code, _ := do("PATCH", "/v1/api/music/tracks/"+id, user, `{"title":"x"}`); code != 403 {
		t.Errorf("non-admin patch: %d, want 403", code)
	}
	if code, _ := do("PATCH", "/v1/api/music/tracks/"+id, admin, `{"title":" "}`); code != 400 {
		t.Errorf("blank title: %d, want 400", code)
	}
	code, res = do("PATCH", "/v1/api/music/tracks/"+id, admin, `{"title":"Song 2","artist":"B"}`)
	if got := res["data"].(map[string]any); code != 200 || got["title"] != "Song 2" || got["artist"] != "B" {
		t.Errorf("patch meta: %d %v", code, res)
	}
	if s := store.tracks[id]; s.ObjectKey != key || s.CoverKey != "covers/c1.jpg" || len(deleted) != 0 {
		t.Errorf("meta edit touched files: %+v deleted=%v", s, deleted)
	}
	// Edit: replace audio, remove cover → both old files deleted.
	if code, _ := do("PATCH", "/v1/api/music/tracks/"+id, admin, `{"title":"Song 2","objectKey":"../x"}`); code != 400 {
		t.Errorf("foreign key on patch: %d, want 400", code)
	}
	code, _ = do("PATCH", "/v1/api/music/tracks/"+id, admin, `{"title":"Song 2","objectKey":"tracks/new.mp3","durationSec":99,"removeCover":true}`)
	if s := store.tracks[id]; code != 200 || s.ObjectKey != "tracks/new.mp3" || s.DurationSec != 99 || s.CoverKey != "" {
		t.Errorf("patch files: %d %+v", code, s)
	}
	if strings.Join(deleted, ",") != key+",covers/c1.jpg" {
		t.Errorf("patch deleted %v", deleted)
	}
	deleted, key = nil, "tracks/new.mp3"
	store.tracks[id] = Track{ID: id, Title: "Song 2", ObjectKey: key, CoverKey: "covers/c1.jpg"}

	if code, _ := do("DELETE", "/v1/api/music/tracks/"+id, user, ""); code != 403 {
		t.Errorf("non-admin delete: %d, want 403", code)
	}
	if code, _ := do("DELETE", "/v1/api/music/tracks/"+id, admin, ""); code != 200 {
		t.Errorf("admin delete: %d", code)
	}
	if strings.Join(deleted, ",") != key+",covers/c1.jpg" {
		t.Errorf("deleted %v", deleted)
	}
}
