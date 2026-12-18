// Package presence owns online/last-seen state in Redis: the "connectedUsers"
// hash (one entry per socket) and the "lastSeen" hash (userId → ISO time of
// the user's last disconnect). Only messaging-service writes these keys.
package presence

import (
	"context"
	"encoding/json"
	"net"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	connectedUsersKey = "connectedUsers"
	lastSeenKey       = "lastSeen"
)

type Entry struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	UserID   string `json:"userId"`
	SocketID string `json:"socketId"`
	IsOnline bool   `json:"isOnline"`
	LastSeen string `json:"lastSeen"`
}

type Presence struct {
	rdb *redis.Client
}

// New mirrors identity-service's config/redis.ts: host and port are separate, and
// a password means the "default" ACL user.
func New(host, port, password string) *Presence {
	opts := &redis.Options{Addr: net.JoinHostPort(host, port)}
	if password != "" {
		opts.Username = "default"
		opts.Password = password
	}
	return &Presence{rdb: redis.NewClient(opts)}
}

func (p *Presence) Ping(ctx context.Context) error { return p.rdb.Ping(ctx).Err() }

func (p *Presence) Close() error { return p.rdb.Close() }

func (p *Presence) Add(ctx context.Context, socketID, userID, username string) error {
	entry, err := json.Marshal(Entry{
		ID:       socketID,
		Username: username,
		UserID:   userID,
		SocketID: socketID,
		IsOnline: true,
		LastSeen: ISOTime(time.Now()),
	})
	if err != nil {
		return err
	}
	return p.rdb.HSet(ctx, connectedUsersKey, socketID, entry).Err()
}

func (p *Presence) Remove(ctx context.Context, socketID string) error {
	return p.rdb.HDel(ctx, connectedUsersKey, socketID).Err()
}

func (p *Presence) SetLastSeen(ctx context.Context, userID string, t time.Time) error {
	return p.rdb.HSet(ctx, lastSeenKey, userID, ISOTime(t)).Err()
}

// LastSeen returns userId → ISO time for the ids that have one.
func (p *Presence) LastSeen(ctx context.Context, userIDs []string) (map[string]string, error) {
	out := map[string]string{}
	if len(userIDs) == 0 {
		return out, nil
	}
	vals, err := p.rdb.HMGet(ctx, lastSeenKey, userIDs...).Result()
	if err != nil {
		return nil, err
	}
	for i, v := range vals {
		if s, ok := v.(string); ok {
			out[userIDs[i]] = s
		}
	}
	return out, nil
}

// ISOTime formats like JavaScript's Date.prototype.toISOString.
func ISOTime(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}
