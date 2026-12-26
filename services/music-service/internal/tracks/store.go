package tracks

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Own schema so expense-service's Prisma migrations (schema "public") never see it.
const schemaSQL = `
CREATE SCHEMA IF NOT EXISTS music;
CREATE TABLE IF NOT EXISTS music.tracks (
	id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	title        text NOT NULL,
	artist       text NOT NULL DEFAULT '',
	album        text NOT NULL DEFAULT '',
	duration_sec int  NOT NULL DEFAULT 0,
	object_key   text NOT NULL UNIQUE,
	cover_key    text NOT NULL DEFAULT '',
	created_at   timestamptz NOT NULL DEFAULT now()
);`

var ErrNotFound = errors.New("not found")

type Track struct {
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	Artist      string    `json:"artist"`
	Album       string    `json:"album"`
	DurationSec int       `json:"durationSec"`
	ObjectKey   string    `json:"-"`
	CoverKey    string    `json:"-"`
	CoverURL    string    `json:"coverUrl,omitempty"`
	CreatedAt   time.Time `json:"createdAt"`
}

type PG struct{ pool *pgxpool.Pool }

func Connect(ctx context.Context, url string) (*PG, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, err
	}
	if _, err := pool.Exec(ctx, schemaSQL); err != nil {
		pool.Close()
		return nil, err
	}
	return &PG{pool}, nil
}

func (p *PG) Ping(ctx context.Context) error { return p.pool.Ping(ctx) }
func (p *PG) Close()                         { p.pool.Close() }

const cols = `id, title, artist, album, duration_sec, object_key, cover_key, created_at`

func scan(row pgx.Row) (Track, error) {
	var t Track
	err := row.Scan(&t.ID, &t.Title, &t.Artist, &t.Album, &t.DurationSec, &t.ObjectKey, &t.CoverKey, &t.CreatedAt)
	return t, err
}

// ponytail: OFFSET paging + ILIKE scan, fine for a curated library of thousands; keyset + trigram index if it grows.
func (p *PG) List(ctx context.Context, q string, limit, offset int) ([]Track, error) {
	like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q) + "%"
	rows, err := p.pool.Query(ctx, `SELECT `+cols+` FROM music.tracks
		WHERE $1 = '%%' OR title ILIKE $1 OR artist ILIKE $1 OR album ILIKE $1
		ORDER BY created_at DESC, id LIMIT $2 OFFSET $3`, like, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Track{}
	for rows.Next() {
		t, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (p *PG) Get(ctx context.Context, id string) (Track, error) {
	t, err := scan(p.pool.QueryRow(ctx, `SELECT `+cols+` FROM music.tracks WHERE id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

func (p *PG) Create(ctx context.Context, t Track) (Track, error) {
	return scan(p.pool.QueryRow(ctx, `INSERT INTO music.tracks
		(title, artist, album, duration_sec, object_key, cover_key)
		VALUES ($1, $2, $3, $4, $5, $6) RETURNING `+cols,
		t.Title, t.Artist, t.Album, t.DurationSec, t.ObjectKey, t.CoverKey))
}

func (p *PG) Update(ctx context.Context, t Track) (Track, error) {
	t, err := scan(p.pool.QueryRow(ctx, `UPDATE music.tracks SET
		title = $2, artist = $3, album = $4, duration_sec = $5, object_key = $6, cover_key = $7
		WHERE id = $1 RETURNING `+cols,
		t.ID, t.Title, t.Artist, t.Album, t.DurationSec, t.ObjectKey, t.CoverKey))
	if errors.Is(err, pgx.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

func (p *PG) Delete(ctx context.Context, id string) (Track, error) {
	t, err := scan(p.pool.QueryRow(ctx, `DELETE FROM music.tracks WHERE id = $1 RETURNING `+cols, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}
