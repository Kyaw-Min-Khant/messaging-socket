package store

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
)

// Needs a real MongoDB; run with
// TEST_MONGODB_URI=mongodb://127.0.0.1:27017 go test ./internal/store
// It uses its own database, named after a random id, and drops it afterwards.
func TestAccessRulesAndConversations(t *testing.T) {
	uri := os.Getenv("TEST_MONGODB_URI")
	if uri == "" {
		t.Skip("TEST_MONGODB_URI is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	st, err := Connect(ctx, uri+"/test_"+bson.NewObjectID().Hex())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close(ctx)
	defer st.users.Database().Drop(ctx)

	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	alice, bob, carol, banned := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
	_, err = st.users.InsertMany(ctx, []any{
		bson.M{"_id": alice}, // older accounts have no banned field
		bson.M{"_id": bob, "banned": false},
		bson.M{"_id": carol, "banned": false},
		bson.M{"_id": banned, "banned": true},
	})
	must(err)
	_, err = st.friends.InsertMany(ctx, []any{
		bson.M{"requester": alice, "receiver": bob, "status": "accepted"},
		bson.M{"requester": alice, "receiver": carol, "status": "pending"},
	})
	must(err)

	for id, want := range map[bson.ObjectID]bool{alice: false, bob: false, banned: true, bson.NewObjectID(): true} {
		if got, err := st.Blocked(ctx, id.Hex()); err != nil || got != want {
			t.Errorf("Blocked = %v, %v; want %v", got, err, want)
		}
	}
	for _, c := range []struct {
		a, b bson.ObjectID
		want bool
	}{{alice, bob, true}, {bob, alice, true}, {alice, carol, false}, {bob, carol, false}, {alice, alice, false}} {
		if got, err := st.AreFriends(ctx, c.a.Hex(), c.b.Hex()); err != nil || got != c.want {
			t.Errorf("AreFriends = %v, %v; want %v", got, err, c.want)
		}
	}

	send := func(from, to bson.ObjectID, text string) *Message {
		t.Helper()
		conv, err := st.FindOrCreateConversation(ctx, from.Hex(), to.Hex())
		must(err)
		m, err := st.CreateMessage(ctx, conv, from.Hex(), text, "text")
		must(err)
		time.Sleep(2 * time.Millisecond) // Mongo keeps milliseconds
		return m
	}
	send(alice, bob, "1")
	second := send(alice, bob, "2")
	send(alice, bob, "3")
	send(alice, carol, "newest")

	unread := func(who, friend bson.ObjectID) int {
		t.Helper()
		list, err := st.ListConversations(ctx, who.Hex())
		must(err)
		for _, c := range list {
			if c.FriendID == friend {
				return c.UnreadCount
			}
		}
		t.Fatal("conversation not listed")
		return -1
	}
	list, err := st.ListConversations(ctx, alice.Hex())
	must(err)
	if len(list) != 2 || list[0].FriendID != carol || list[1].LastMessage.Content != "3" {
		t.Errorf("wrong list or order: %+v", list)
	}
	if n := unread(alice, bob); n != 0 {
		t.Errorf("own messages counted as unread: %d", n)
	}
	if n := unread(bob, alice); n != 3 {
		t.Errorf("unread = %d, want 3", n)
	}

	// Neither an outsider nor the author can mark it seen.
	for _, who := range []bson.ObjectID{carol, alice} {
		if _, err := st.MarkSeen(ctx, second.ID.Hex(), who.Hex()); !errors.Is(err, ErrNotRecipient) {
			t.Errorf("MarkSeen error = %v, want ErrNotRecipient", err)
		}
	}
	if n := unread(bob, alice); n != 3 {
		t.Errorf("rejected MarkSeen changed unread to %d", n)
	}
	author, err := st.MarkSeen(ctx, second.ID.Hex(), bob.Hex())
	if err != nil || author != alice.Hex() {
		t.Errorf("MarkSeen = %q, %v", author, err)
	}
	if n := unread(bob, alice); n != 1 {
		t.Errorf("unread = %d, want 1: earlier messages are seen too, later ones aren't", n)
	}
	// A late "delivered" must not undo "seen".
	must(st.MarkDelivered(ctx, second.ID))
	if n := unread(bob, alice); n != 1 {
		t.Errorf("MarkDelivered undid seen: unread = %d", n)
	}
}
