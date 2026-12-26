// Package tracks is the admin-curated music library: metadata in Postgres,
// audio in Supabase Storage. Users get short-lived signed URLs and stream
// straight from Supabase, which serves HTTP Range requests, so seeking works
// in <audio> natively.
package tracks

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/kmk-mobile/messaging-socket/services/music-service/internal/auth"
)

const (
	streamTTL = 15 * time.Minute
	uploadTTL = 2 * time.Hour // fixed by Supabase for signed upload URLs
)

// Allowed upload types → key prefix + extension.
var uploadTypes = map[string]struct{ prefix, ext string }{
	"audio/mpeg": {"tracks/", ".mp3"},
	"audio/mp4":  {"tracks/", ".m4a"},
	"audio/aac":  {"tracks/", ".aac"},
	"image/jpeg": {"covers/", ".jpg"},
	"image/png":  {"covers/", ".png"},
	"image/webp": {"covers/", ".webp"},
}

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type Store interface {
	List(ctx context.Context, q string, limit, offset int) ([]Track, error)
	Get(ctx context.Context, id string) (Track, error)
	Create(ctx context.Context, t Track) (Track, error)
	Update(ctx context.Context, t Track) (Track, error)
	Delete(ctx context.Context, id string) (Track, error)
}

type Storage interface {
	SignGet(ctx context.Context, key string, ttl time.Duration) (string, error)
	SignGetMany(ctx context.Context, keys []string, ttl time.Duration) (map[string]string, error)
	SignUpload(ctx context.Context, key string) (string, error)
	Delete(ctx context.Context, keys ...string) error
}

type API struct {
	Store     Store
	Storage   Storage
	JWTSecret string
}

func (a *API) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/api/music/tracks", a.user(a.list))
	mux.HandleFunc("GET /v1/api/music/tracks/{id}/stream", a.user(a.stream))
	mux.HandleFunc("POST /v1/api/music/tracks/upload-url", a.admin(a.uploadURL))
	mux.HandleFunc("POST /v1/api/music/tracks", a.admin(a.create))
	mux.HandleFunc("PATCH /v1/api/music/tracks/{id}", a.admin(a.update))
	mux.HandleFunc("DELETE /v1/api/music/tracks/{id}", a.admin(a.delete))
}

func (a *API) user(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if _, err := auth.FromRequest(r, a.JWTSecret); err != nil {
			fail(w, http.StatusUnauthorized, err.Error())
			return
		}
		next(w, r)
	}
}

func (a *API) admin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, err := auth.FromRequest(r, a.JWTSecret)
		if err != nil {
			fail(w, http.StatusUnauthorized, err.Error())
			return
		}
		if c.Role != "admin" {
			fail(w, http.StatusForbidden, "Admin only.")
			return
		}
		next(w, r)
	}
}

func (a *API) list(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	offset, _ := strconv.Atoi(q.Get("offset"))
	tracks, err := a.Store.List(r.Context(), strings.TrimSpace(q.Get("q")), limit, max(offset, 0))
	if err != nil {
		internal(w, "list", err)
		return
	}
	var covers []string
	for _, t := range tracks {
		if t.CoverKey != "" {
			covers = append(covers, t.CoverKey)
		}
	}
	// One signing request for the whole page. Covers are cosmetic: on failure, list without them.
	urls, err := a.Storage.SignGetMany(r.Context(), covers, streamTTL)
	if err != nil {
		log.Printf("⚠️ music sign covers: %v", err)
	}
	for i := range tracks {
		tracks[i].CoverURL = urls[tracks[i].CoverKey]
	}
	ok(w, http.StatusOK, tracks)
}

func (a *API) stream(w http.ResponseWriter, r *http.Request) {
	t, found := a.find(w, r)
	if !found {
		return
	}
	url, err := a.Storage.SignGet(r.Context(), t.ObjectKey, streamTTL)
	if err != nil {
		internal(w, "sign get", err)
		return
	}
	ok(w, http.StatusOK, map[string]any{"url": url, "expiresAt": time.Now().Add(streamTTL)})
}

func (a *API) uploadURL(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ContentType string `json:"contentType"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil {
		fail(w, http.StatusBadRequest, "Invalid JSON.")
		return
	}
	kind, allowed := uploadTypes[body.ContentType]
	if !allowed {
		fail(w, http.StatusBadRequest, "Unsupported contentType.")
		return
	}
	key := kind.prefix + randomHex() + kind.ext
	url, err := a.Storage.SignUpload(r.Context(), key)
	if err != nil {
		internal(w, "sign upload", err)
		return
	}
	ok(w, http.StatusOK, map[string]any{"url": url, "key": key, "expiresAt": time.Now().Add(uploadTTL)})
}

// trackBody is the create/update payload. On update, an empty objectKey or
// coverKey means "keep the current file".
type trackBody struct {
	Title       string `json:"title"`
	Artist      string `json:"artist"`
	Album       string `json:"album"`
	DurationSec int    `json:"durationSec"`
	ObjectKey   string `json:"objectKey"`
	CoverKey    string `json:"coverKey"`
	RemoveCover bool   `json:"removeCover"` // update only
}

// readBody decodes and validates; on failure it has already written the 400.
func readBody(w http.ResponseWriter, r *http.Request, needObject bool) (trackBody, bool) {
	var b trackBody
	if json.NewDecoder(r.Body).Decode(&b) != nil {
		fail(w, http.StatusBadRequest, "Invalid JSON.")
		return b, false
	}
	b.Title, b.Artist, b.Album = strings.TrimSpace(b.Title), strings.TrimSpace(b.Artist), strings.TrimSpace(b.Album)
	msg := ""
	switch {
	case b.Title == "" || len(b.Title) > 200 || len(b.Artist) > 200 || len(b.Album) > 200:
		msg = "title is required; title/artist/album max 200 chars."
	case (needObject || b.ObjectKey != "") && !strings.HasPrefix(b.ObjectKey, "tracks/"):
		msg = "objectKey must come from upload-url."
	case b.CoverKey != "" && !strings.HasPrefix(b.CoverKey, "covers/"):
		msg = "coverKey must come from upload-url."
	case b.DurationSec < 0:
		msg = "durationSec must be >= 0."
	}
	if msg != "" {
		fail(w, http.StatusBadRequest, msg)
		return b, false
	}
	return b, true
}

func (a *API) create(w http.ResponseWriter, r *http.Request) {
	b, valid := readBody(w, r, true)
	if !valid {
		return
	}
	t, err := a.Store.Create(r.Context(), Track{
		Title: b.Title, Artist: b.Artist, Album: b.Album,
		DurationSec: b.DurationSec, ObjectKey: b.ObjectKey, CoverKey: b.CoverKey,
	})
	if err != nil {
		internal(w, "create", err)
		return
	}
	ok(w, http.StatusCreated, t)
}

func (a *API) update(w http.ResponseWriter, r *http.Request) {
	old, found := a.find(w, r)
	if !found {
		return
	}
	b, valid := readBody(w, r, false)
	if !valid {
		return
	}
	t := old
	t.Title, t.Artist, t.Album = b.Title, b.Artist, b.Album
	if b.ObjectKey != "" { // new audio: its duration comes with it
		t.ObjectKey, t.DurationSec = b.ObjectKey, b.DurationSec
	}
	switch {
	case b.CoverKey != "":
		t.CoverKey = b.CoverKey
	case b.RemoveCover:
		t.CoverKey = ""
	}
	t, err := a.Store.Update(r.Context(), t)
	if errors.Is(err, ErrNotFound) {
		fail(w, http.StatusNotFound, "Track not found.")
		return
	}
	if err != nil {
		internal(w, "update", err)
		return
	}
	// Drop files the row no longer points at; a leftover only costs storage.
	var stale []string
	if old.ObjectKey != t.ObjectKey {
		stale = append(stale, old.ObjectKey)
	}
	if old.CoverKey != "" && old.CoverKey != t.CoverKey {
		stale = append(stale, old.CoverKey)
	}
	if len(stale) > 0 {
		if err := a.Storage.Delete(r.Context(), stale...); err != nil {
			log.Printf("⚠️ storage delete %v: %v", stale, err)
		}
	}
	ok(w, http.StatusOK, t)
}

func (a *API) delete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !uuidRe.MatchString(id) {
		fail(w, http.StatusBadRequest, "Invalid ID format.")
		return
	}
	t, err := a.Store.Delete(r.Context(), id)
	if errors.Is(err, ErrNotFound) {
		fail(w, http.StatusNotFound, "Track not found.")
		return
	}
	if err != nil {
		internal(w, "delete", err)
		return
	}
	// Row is gone; a leftover object only costs storage, so log and move on.
	keys := []string{t.ObjectKey}
	if t.CoverKey != "" {
		keys = append(keys, t.CoverKey)
	}
	if err := a.Storage.Delete(r.Context(), keys...); err != nil {
		log.Printf("⚠️ storage delete %v: %v", keys, err)
	}
	ok(w, http.StatusOK, map[string]any{"id": t.ID})
}

func (a *API) find(w http.ResponseWriter, r *http.Request) (Track, bool) {
	id := r.PathValue("id")
	if !uuidRe.MatchString(id) {
		fail(w, http.StatusBadRequest, "Invalid ID format.")
		return Track{}, false
	}
	t, err := a.Store.Get(r.Context(), id)
	if errors.Is(err, ErrNotFound) {
		fail(w, http.StatusNotFound, "Track not found.")
		return t, false
	}
	if err != nil {
		internal(w, "get", err)
		return t, false
	}
	return t, true
}

func randomHex() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func ok(w http.ResponseWriter, status int, data any) {
	writeJSON(w, status, map[string]any{"success": true, "data": data})
}

func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"success": false, "error": msg})
}

func internal(w http.ResponseWriter, op string, err error) {
	log.Printf("❌ music %s: %v", op, err)
	fail(w, http.StatusInternalServerError, "Something went wrong.")
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
