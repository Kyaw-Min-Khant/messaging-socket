import mongoose from "mongoose";
import User from "../models/User";
import { CustomError, ValidationError } from "./custom_error_service";
import Firend from "../models/Friend";
import Friend from "../models/Friend";

class UserService {
  async getAllUserListForMobile(id: mongoose.Types.ObjectId) {
    const relations = await Friend.find({
      $or: [{ requester: id }, { receiver: id }],
    });
    const excludedUserIds = relations.flatMap((rel) =>
      rel.requester.equals(id) ? rel.receiver : rel.requester,
    );
    const userList = await User.find({
      _id: { $nin: [id, ...excludedUserIds] },
    }).select("username avatar");
    return userList;
  }

  async addFriend(
    requester_id: mongoose.Types.ObjectId,
    receiver_id: mongoose.Types.ObjectId,
  ) {
    const friendRequest = await Firend.findOne({
      requester: requester_id,
      receiver: receiver_id,
    });

    if (friendRequest) {
      throw new ValidationError("Friend request already sent");
    }

    const newFriend = new Firend({
      requester: requester_id,
      receiver: receiver_id,
    });
    await newFriend.save();
  }

  async getFriendRequestList(user_id: mongoose.Types.ObjectId) {
    const friendRequests = await Firend.find({
      receiver: user_id,
      status: "pending",
    })
      .populate("requester", "username avatar")
      .select("_id requester status createdAt");
    return friendRequests;
  }

  /** Only the receiver can accept. Accepting twice is fine (double tap). */
  async confirmFriendRequest(id: string, receiver_id: mongoose.Types.ObjectId) {
    const request = await Friend.findOneAndUpdate(
      { _id: id, receiver: receiver_id, status: { $ne: "blocked" } },
      { $set: { status: "accepted" } },
    );
    if (!request) throw new CustomError("Friend request not found", 404);
  }

  async getFriendList(user_id: mongoose.Types.ObjectId) {
    const releations = await Friend.find({
      $or: [{ requester: user_id }, { receiver: user_id }],
      status: "accepted",
    }).populate("requester receiver", "username avatar");

    const friends = releations.map((rel) =>
      rel.requester._id.equals(user_id) ? rel.receiver : rel.requester,
    );
    return friends;
  }

  async updateAvatar(user_id: mongoose.Types.ObjectId, avatar: string) {
    await User.findByIdAndUpdate(user_id, { avatar });
  }
}

export default new UserService();
