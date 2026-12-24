package tracks

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Supabase is Supabase Storage through its REST API (the same calls
// @supabase/storage-js makes). Clients fetch audio directly from Supabase with
// signed URLs; bytes never pass through our services. The bucket must be private.
type Supabase struct {
	base   string // https://<ref>.supabase.co/storage/v1
	key    string // service_role / secret key: server-side only
	bucket string
	http   *http.Client
}

func NewSupabase(projectURL, key, bucket string) *Supabase {
	return &Supabase{
		base:   strings.TrimRight(projectURL, "/") + "/storage/v1",
		key:    key,
		bucket: bucket,
		http:   &http.Client{Timeout: 10 * time.Second},
	}
}

// SignGet returns a time-limited download URL. Supabase serves Range requests
// on it, so <audio> can seek.
func (s *Supabase) SignGet(ctx context.Context, key string, ttl time.Duration) (string, error) {
	var res struct {
		SignedURL string `json:"signedURL"`
	}
	err := s.do(ctx, "POST", "/object/sign/"+s.bucket+"/"+escapePath(key),
		map[string]any{"expiresIn": int(ttl.Seconds())}, &res)
	if err != nil {
		return "", err
	}
	return s.base + res.SignedURL, nil
}

// SignGetMany signs several keys in one request (cover art in a list).
func (s *Supabase) SignGetMany(ctx context.Context, keys []string, ttl time.Duration) (map[string]string, error) {
	out := map[string]string{}
	if len(keys) == 0 {
		return out, nil
	}
	var res []struct {
		Path      string  `json:"path"`
		SignedURL *string `json:"signedURL"`
	}
	err := s.do(ctx, "POST", "/object/sign/"+s.bucket,
		map[string]any{"expiresIn": int(ttl.Seconds()), "paths": keys}, &res)
	if err != nil {
		return nil, err
	}
	for _, r := range res {
		if r.SignedURL != nil {
			out[r.Path] = s.base + *r.SignedURL
		}
	}
	return out, nil
}

// SignUpload returns a one-time upload URL. The client PUTs the raw file to it
// with its Content-Type. Supabase fixes its lifetime at 2 hours.
func (s *Supabase) SignUpload(ctx context.Context, key string) (string, error) {
	var res struct {
		URL string `json:"url"`
	}
	if err := s.do(ctx, "POST", "/object/upload/sign/"+s.bucket+"/"+escapePath(key), map[string]any{}, &res); err != nil {
		return "", err
	}
	return s.base + res.URL, nil
}

func (s *Supabase) Delete(ctx context.Context, keys ...string) error {
	return s.do(ctx, "DELETE", "/object/"+s.bucket, map[string]any{"prefixes": keys}, nil)
}

func (s *Supabase) do(ctx context.Context, method, path string, body, out any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, s.base+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("apikey", s.key)
	req.Header.Set("Authorization", "Bearer "+s.key)
	res, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		return fmt.Errorf("supabase %s %s: %d %s", method, path, res.StatusCode, msg)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(res.Body).Decode(out)
}

// escapePath escapes each segment but keeps the "/" separators.
func escapePath(key string) string {
	parts := strings.Split(key, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}
