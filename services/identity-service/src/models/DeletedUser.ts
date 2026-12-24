import mongoose, { Schema } from "mongoose";

// IDs of deleted accounts, kept only while one of their JWTs could still be
// valid (JWT_EXPIRES_IN defaults to 15d). The gateway blocks these IDs.
const TOKEN_LIFETIME_SEC = 15 * 24 * 60 * 60;

const deletedUserSchema = new Schema({
  _id: { type: Schema.Types.ObjectId, required: true },
  deletedAt: { type: Date, default: Date.now, expires: TOKEN_LIFETIME_SEC },
});

export default mongoose.model("DeletedUser", deletedUserSchema);
