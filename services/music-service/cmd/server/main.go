// Command server is the music service: an admin-curated track library.
// Metadata lives in Postgres (schema "music"); audio lives in Supabase Storage
// and is streamed by clients directly via signed URLs.
package main

import (
	"context"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/joho/godotenv"

	"github.com/kmk-mobile/messaging-socket/services/music-service/internal/tracks"
)

const internalSecretHeader = "X-Internal-Secret"

//go:embed openapi.json
var openapiSpec []byte

// Swagger UI from a CDN: no Go dependency for a docs page.
const docsPage = `<!doctype html><html><head><meta charset="utf-8"><title>Music Service API</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head>
<body><div id="ui"></div><script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({url:"/api-docs.json",dom_id:"#ui",persistAuthorization:true,withCredentials:true})</script>
</body></html>`

func main() {
	_ = godotenv.Load()

	need := func(k string) string {
		v := strings.TrimSpace(os.Getenv(k))
		if v == "" {
			log.Fatalf("❌ %s is not set", k)
		}
		return v
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "1700"
	}
	secret := os.Getenv("INTERNAL_SECRET")
	if secret == "" {
		log.Println("⚠️ INTERNAL_SECRET is not set — this service accepts direct public traffic.")
	}
	bucket := os.Getenv("SUPABASE_BUCKET")
	if bucket == "" {
		bucket = "music"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	db, err := tracks.Connect(ctx, need("DATABASE_URL"))
	if err != nil {
		log.Fatalf("❌ Postgres: %v", err)
	}
	log.Println("✅ Postgres connected")

	api := &tracks.API{
		Store:     db,
		Storage:   tracks.NewSupabase(need("SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), bucket),
		JWTSecret: need("JWT_SECRET"),
	}

	mux := http.NewServeMux()
	api.Register(mux)

	root := http.NewServeMux()
	root.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		c, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()
		status := http.StatusOK
		if db.Ping(c) != nil {
			status = http.StatusServiceUnavailable
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]any{"success": status == http.StatusOK, "service": "music-service"})
	})
	// Docs are public, like expense-service's: reading the spec needs no secret,
	// and Try it out still needs a JWT.
	root.HandleFunc("GET /api-docs.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(openapiSpec)
	})
	root.HandleFunc("GET /api-docs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(docsPage))
	})
	root.Handle("/", internalOnly(secret, mux))

	srv := &http.Server{Addr: ":" + port, Handler: root, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Printf("🎵 Music service running on port %s", port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("❌ Server error: %v", err)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM, syscall.SIGINT)
	log.Printf("🛑 %s received, draining…", <-sig)
	sctx, scancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer scancel()
	_ = srv.Shutdown(sctx)
	db.Close()
}

// internalOnly rejects calls that did not come through the gateway.
func internalOnly(secret string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := r.Header.Get(internalSecretHeader)
		if secret != "" && subtle.ConstantTimeCompare([]byte(got), []byte(secret)) != 1 {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			_ = json.NewEncoder(w).Encode(map[string]any{"success": false, "error": "Forbidden."})
			return
		}
		next.ServeHTTP(w, r)
	})
}
