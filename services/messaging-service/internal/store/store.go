// Package store owns the conversations and messages collections: messaging-service is
// the only service that reads or writes them. The users and friends collections
// belong to identity-service; this package only reads them (users.fcmtoken,
// users.banned, and whether two users are friends).
package store

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
	"go.mongodb.org/mongo-driver/v2/x/mongo/driver/connstring"
)

const maxContentLength = 1000

var messageTypes = []string{"text", "image", "audio", "file"}

// ErrValidation mirrors a Mongoose ValidationError.
var ErrValidation = errors.New("validation failed")

// Message is both the stored document and the JSON returned by the history
// endpoint, so the field names match what the client already reads.
type Message struct {
	ID           bson.ObjectID `bson:"_id" json:"_id"`
	Conversation bson.ObjectID `bson:"conversation" json:"conversation"`
	Sender       bson.ObjectID `bson:"sender" json:"sender"`
	Content      string        `bson:"content" json:"content"`
	MessageType  string        `bson:"messageType" json:"messageType"`
	FileURL      string        `bson:"fileUrl,omitempty" json:"fileUrl,omitempty"`
	Status       string        `bson:"status" json:"status"`
	SeenAt       *time.Time    `bson:"seenAt,omitempty" json:"seenAt,omitempty"`
	CreatedAt    time.Time     `bson:"createdAt" json:"createdAt"`
	UpdatedAt    time.Time     `bson:"updatedAt" json:"updatedAt"`
	V            int           `bson:"__v" json:"-"`
}

type Store struct {
	client        *mongo.Client
	users         *mongo.Collection
	friends       *mongo.Collection
	conversations *mongo.Collection
	messages      *mongo.Collection
}

func Connect(ctx context.Context, uri string) (*Store, error) {
	client, err := mongo.Connect(options.Client().ApplyURI(uri))
	if err != nil {
		return nil, err
	}
	if err := client.Ping(ctx, nil); err != nil {
		return nil, err
	}
	// Mongoose uses the database named in the URI path.
	db := client.Database(dbName(uri))
	st := &Store{
		client:        client,
		users:         db.Collection("users"),
		friends:       db.Collection("friends"),
		conversations: db.Collection("conversations"),
		messages:      db.Collection("messages"),
	}
	if err := st.ensureIndexes(ctx); err != nil {
		return nil, err
	}
	return st, nil
}

// ensureIndexes creates the indexes our queries use (a no-op when they
// exist). Same keys and default names Mongoose used, so old databases match.
func (s *Store) ensureIndexes(ctx context.Context) error {
	if _, err := s.conversations.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: bson.D{{Key: "participants", Value: 1}},
	}); err != nil {
		return fmt.Errorf("conversations index: %w", err)
	}
	if _, err := s.messages.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: bson.D{{Key: "conversation", Value: 1}, {Key: "createdAt", Value: -1}},
	}); err != nil {
		return fmt.Errorf("messages index: %w", err)
	}
	return nil
}

// dbName returns the database from the URI path, or "test" (the driver and
// Mongoose default) when there is none.
func dbName(uri string) string {
	cs, err := connstring.Parse(uri)
	if err != nil || cs.Database == "" {
		return "test"
	}
	return cs.Database
}

func (s *Store) Ping(ctx context.Context) error { return s.client.Ping(ctx, nil) }

func (s *Store) Close(ctx context.Context) error { return s.client.Disconnect(ctx) }

// Blocked reports whether the user is banned or no longer exists. Tokens stay
// valid for days, so a good JWT alone doesn't prove the account is.
func (s *Store) Blocked(ctx context.Context, userID string) (bool, error) {
	id, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return false, err
	}
	var doc struct {
		Banned bool `bson:"banned"`
	}
	err = s.users.FindOne(ctx, bson.M{"_id": id},
		options.FindOne().SetProjection(bson.M{"banned": 1})).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return true, nil
	}
	return doc.Banned, err
}

// AreFriends reports whether either user accepted the other's friend request.
func (s *Store) AreFriends(ctx context.Context, a, b string) (bool, error) {
	aID, err := bson.ObjectIDFromHex(a)
	if err != nil {
		return false, err
	}
	bID, err := bson.ObjectIDFromHex(b)
	if err != nil {
		return false, err
	}
	err = s.friends.FindOne(ctx, bson.M{
		"status": "accepted",
		"$or": bson.A{
			bson.M{"requester": aID, "receiver": bID},
			bson.M{"requester": bID, "receiver": aID},
		},
	}).Err()
	if errors.Is(err, mongo.ErrNoDocuments) {
		return false, nil
	}
	return err == nil, err
}

// FCMToken returns the user's push token, or "" if none.
func (s *Store) FCMToken(ctx context.Context, userID string) (string, error) {
	id, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return "", err
	}
	var doc struct {
		FCMToken string `bson:"fcmtoken"`
	}
	err = s.users.FindOne(ctx, bson.M{"_id": id},
		options.FindOne().SetProjection(bson.M{"fcmtoken": 1})).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return "", nil
	}
	return doc.FCMToken, err
}

// FindOrCreateConversation finds the conversation containing both users, or
// creates one. Same query ($all participants) as the former Node handler.
func (s *Store) FindOrCreateConversation(ctx context.Context, a, b string) (bson.ObjectID, error) {
	aID, err := bson.ObjectIDFromHex(a)
	if err != nil {
		return bson.ObjectID{}, err
	}
	bID, err := bson.ObjectIDFromHex(b)
	if err != nil {
		return bson.ObjectID{}, err
	}
	participants := bson.A{aID, bID}

	var existing struct {
		ID bson.ObjectID `bson:"_id"`
	}
	err = s.conversations.FindOne(ctx, bson.M{"participants": bson.M{"$all": participants}}).Decode(&existing)
	if err == nil {
		return existing.ID, nil
	}
	if !errors.Is(err, mongo.ErrNoDocuments) {
		return bson.ObjectID{}, err
	}

	now := time.Now()
	id := bson.NewObjectID()
	_, err = s.conversations.InsertOne(ctx, bson.D{
		{Key: "_id", Value: id},
		{Key: "participants", Value: participants},
		{Key: "unreadCount", Value: bson.M{}},
		{Key: "createdAt", Value: now},
		{Key: "updatedAt", Value: now},
		{Key: "__v", Value: 0},
	})
	return id, err
}

// CreateMessage applies the Mongoose schema rules for Message and inserts it.
func (s *Store) CreateMessage(ctx context.Context, conversation bson.ObjectID, sender, content, messageType string) (*Message, error) {
	senderID, err := bson.ObjectIDFromHex(sender)
	if err != nil {
		return nil, err
	}
	content = strings.TrimSpace(content)
	if err := validateMessage(content, messageType); err != nil {
		return nil, err
	}
	now := time.Now()
	msg := &Message{
		ID:           bson.NewObjectID(),
		Conversation: conversation,
		Sender:       senderID,
		Content:      content,
		MessageType:  messageType,
		Status:       "sent",
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if _, err := s.messages.InsertOne(ctx, msg); err != nil {
		return nil, err
	}
	return msg, nil
}

// ListMessages returns one page (newest first) of the conversation between
// two users. No conversation yet means no messages; reading never creates one.
func (s *Store) ListMessages(ctx context.Context, a, b string, page, limit int) ([]Message, error) {
	aID, err := bson.ObjectIDFromHex(a)
	if err != nil {
		return nil, err
	}
	bID, err := bson.ObjectIDFromHex(b)
	if err != nil {
		return nil, err
	}
	var conv struct {
		ID bson.ObjectID `bson:"_id"`
	}
	err = s.conversations.FindOne(ctx, bson.M{"participants": bson.M{"$all": bson.A{aID, bID}}}).Decode(&conv)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return []Message{}, nil
	}
	if err != nil {
		return nil, err
	}
	cur, err := s.messages.Find(ctx, bson.M{"conversation": conv.ID}, options.Find().
		SetSort(bson.D{{Key: "createdAt", Value: -1}}).
		SetSkip(int64((page-1)*limit)).
		SetLimit(int64(limit)))
	if err != nil {
		return nil, err
	}
	msgs := []Message{}
	if err := cur.All(ctx, &msgs); err != nil {
		return nil, err
	}
	return msgs, nil
}

// Conversation is one row of the conversation list. The friend's name and
// avatar belong to identity-service (GET /v1/api/users/friends).
type Conversation struct {
	ID          bson.ObjectID `json:"_id"`
	FriendID    bson.ObjectID `json:"friendId"`
	LastMessage Message       `json:"lastMessage"`
	UnreadCount int           `json:"unreadCount"`
}

// ListConversations returns the user's conversations that have messages, most
// recent first, with the number of messages they haven't seen.
//
// ponytail: unread is counted by scanning each conversation's messages; store
// a counter on the conversation if histories get long enough to be slow.
func (s *Store) ListConversations(ctx context.Context, userID string) ([]Conversation, error) {
	me, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return nil, err
	}
	messagesOf := func(as string, pipeline bson.A) bson.D {
		return bson.D{{Key: "$lookup", Value: bson.M{
			"from": s.messages.Name(), "localField": "_id", "foreignField": "conversation",
			"pipeline": pipeline, "as": as,
		}}}
	}
	cur, err := s.conversations.Aggregate(ctx, mongo.Pipeline{
		{{Key: "$match", Value: bson.M{"participants": me}}},
		messagesOf("last", bson.A{
			bson.M{"$sort": bson.M{"createdAt": -1}},
			bson.M{"$limit": 1},
		}),
		{{Key: "$unwind", Value: "$last"}},
		messagesOf("unread", bson.A{
			bson.M{"$match": bson.M{"sender": bson.M{"$ne": me}, "status": bson.M{"$ne": "seen"}}},
			bson.M{"$count": "n"},
		}),
		{{Key: "$sort", Value: bson.M{"last.createdAt": -1}}},
	})
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID           bson.ObjectID   `bson:"_id"`
		Participants []bson.ObjectID `bson:"participants"`
		Last         Message         `bson:"last"`
		Unread       []struct {
			N int `bson:"n"`
		} `bson:"unread"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	out := make([]Conversation, 0, len(rows))
	for _, r := range rows {
		i := slices.IndexFunc(r.Participants, func(id bson.ObjectID) bool { return id != me })
		if i < 0 {
			continue
		}
		c := Conversation{ID: r.ID, FriendID: r.Participants[i], LastMessage: r.Last}
		if len(r.Unread) > 0 {
			c.UnreadCount = r.Unread[0].N
		}
		out = append(out, c)
	}
	return out, nil
}

func validateMessage(content, messageType string) error {
	if content == "" {
		return fmt.Errorf("%w: Message content is required", ErrValidation)
	}
	if utf8.RuneCountInString(content) > maxContentLength {
		return fmt.Errorf("%w: Message cannot exceed 1000 characters", ErrValidation)
	}
	if !slices.Contains(messageTypes, messageType) {
		return fmt.Errorf("%w: invalid messageType %q", ErrValidation, messageType)
	}
	// The socket event carries no fileUrl, and the schema requires one for
	// non-text types, so these fail exactly as they do under Mongoose.
	if messageType != "text" {
		return fmt.Errorf("%w: fileUrl is required for %s messages", ErrValidation, messageType)
	}
	return nil
}

func (s *Store) MarkDelivered(ctx context.Context, id bson.ObjectID) error {
	// Only from "sent": the recipient may already have marked it seen.
	_, err := s.messages.UpdateOne(ctx, bson.M{"_id": id, "status": "sent"}, bson.M{"$set": bson.M{
		"status":    "delivered",
		"updatedAt": time.Now(),
	}})
	return err
}

// ErrNotRecipient means the message doesn't exist or wasn't sent to this user.
var ErrNotRecipient = errors.New("message not found for this recipient")

// MarkSeen marks the message, and everything its author sent before it in the
// conversation, as seen by readerID. It returns the author's id.
func (s *Store) MarkSeen(ctx context.Context, messageID, readerID string) (string, error) {
	id, err := bson.ObjectIDFromHex(messageID)
	if err != nil {
		return "", err
	}
	reader, err := bson.ObjectIDFromHex(readerID)
	if err != nil {
		return "", err
	}
	var msg Message
	err = s.messages.FindOne(ctx, bson.M{"_id": id, "sender": bson.M{"$ne": reader}}).Decode(&msg)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return "", ErrNotRecipient
	}
	if err != nil {
		return "", err
	}
	err = s.conversations.FindOne(ctx, bson.M{"_id": msg.Conversation, "participants": reader}).Err()
	if errors.Is(err, mongo.ErrNoDocuments) {
		return "", ErrNotRecipient
	}
	if err != nil {
		return "", err
	}
	now := time.Now()
	_, err = s.messages.UpdateMany(ctx, bson.M{
		"conversation": msg.Conversation,
		"sender":       msg.Sender,
		"createdAt":    bson.M{"$lte": msg.CreatedAt},
		"status":       bson.M{"$ne": "seen"},
	}, bson.M{"$set": bson.M{
		"status":    "seen",
		"seenAt":    now,
		"updatedAt": now,
	}})
	return msg.Sender.Hex(), err
}
