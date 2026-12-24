// Package auth verifies the identity-service JWT on REST calls. Verify and
// Claims are copied from messaging-service/internal/auth.
package auth

import (
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"github.com/golang-jwt/jwt/v5"
)

var (
	ErrAuthRequired = errors.New("Authentication required")
	ErrInvalidToken = errors.New("Invalid token")
)

// Claims matches JwtPayload in identity-service's types/index.ts.
type Claims struct {
	UserID   string `json:"userId"`
	Email    string `json:"email"`
	Username string `json:"username"`
	// Role is "admin" for admins; tokens issued before roles existed have none.
	Role string `json:"role"`
	jwt.RegisteredClaims
}

var tokenCookie = regexp.MustCompile(`(?:^|;\s*)token=([^;]+)`)

// FromRequest reads the token from the "token" cookie (browser) or the
// Authorization: Bearer header (mobile), then verifies it.
func FromRequest(r *http.Request, secret string) (*Claims, error) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if m := tokenCookie.FindStringSubmatch(r.Header.Get("Cookie")); m != nil {
		if decoded, err := url.PathUnescape(m[1]); err == nil {
			token = decoded
		} else {
			token = m[1]
		}
	}
	return Verify(token, secret)
}

// Verify checks an HS256 token and returns its claims.
func Verify(token, secret string) (*Claims, error) {
	if token == "" {
		return nil, ErrAuthRequired
	}
	claims := &Claims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(*jwt.Token) (any, error) {
		return []byte(secret), nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
	if err != nil || !parsed.Valid || claims.UserID == "" {
		return nil, ErrInvalidToken
	}
	return claims, nil
}
