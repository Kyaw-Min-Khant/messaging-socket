// Package history serves the conversation list and message history over REST:
// GET /v1/api/conversations and
// GET /v1/api/conversations/{friendID}/messages?page=N. It moved here from
// identity-service so that messaging-service is the only service touching messages.
package history

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/kmk-mobile/messaging-socket/services/messaging-service/internal/auth"
	"github.com/kmk-mobile/messaging-socket/services/messaging-service/internal/store"
)

const pageSize = 20

// Lister is the part of *store.Store this handler needs.
type Lister interface {
	ListMessages(ctx context.Context, a, b string, page, limit int) ([]store.Message, error)
}

func Handler(st Lister, jwtSecret string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		claims := authenticate(w, r, jwtSecret)
		if claims == nil {
			return
		}

		friendID := r.PathValue("friendID")
		if _, err := bson.ObjectIDFromHex(friendID); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"success": false, "error": "Invalid ID format."})
			return
		}
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		page = max(page, 1)

		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		msgs, err := st.ListMessages(ctx, claims.UserID, friendID, page, pageSize)
		if err != nil {
			log.Printf("❌ history error: %v", err)
			writeJSON(w, http.StatusInternalServerError, map[string]any{"success": false, "error": "Failed to load messages"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"success": true, "data": msgs})
	}
}

// ConversationLister is the part of *store.Store ConversationsHandler needs.
type ConversationLister interface {
	ListConversations(ctx context.Context, userID string) ([]store.Conversation, error)
}

func ConversationsHandler(st ConversationLister, jwtSecret string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		claims := authenticate(w, r, jwtSecret)
		if claims == nil {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		convs, err := st.ListConversations(ctx, claims.UserID)
		if err != nil {
			log.Printf("❌ conversations error: %v", err)
			writeJSON(w, http.StatusInternalServerError, map[string]any{"success": false, "error": "Failed to load conversations"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"success": true, "data": convs})
	}
}

// authenticate returns the caller's claims, or answers 401 and returns nil.
func authenticate(w http.ResponseWriter, r *http.Request, jwtSecret string) *auth.Claims {
	bearer := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	token := auth.ExtractToken(r.Header.Get("Cookie"), map[string]any{"token": bearer})
	claims, err := auth.Verify(token, jwtSecret)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"success": false, "error": err.Error()})
		return nil
	}
	return claims
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
