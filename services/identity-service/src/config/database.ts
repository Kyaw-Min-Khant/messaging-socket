import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI as string;

export const connectDB = async (): Promise<void> => {
  if (mongoose.connection.readyState === 1) return;
  try {
    const conn = await mongoose.connect(MONGODB_URI);
    console.log(`✅ MongoDB Connected: ${conn.connection.host}`);
    // Handle connection events
    mongoose.connection.on("error", (err) => {
      console.error("❌ MongoDB connection error:", err);
    });

    mongoose.connection.on("disconnected", () => {
      console.log("⚠️ MongoDB disconnected");
    });

    // NOTE: shutdown is owned by registerShutdown in src/index.ts, which closes
    // the HTTP server and Socket.IO before disconnecting Mongo and Redis. A
    // SIGINT handler here would race it and exit before the drain completed.
  } catch (error) {
    console.error("❌ Error connecting to MongoDB:", error);
    // Rethrow, don't exit: index.ts exits on startup failure, and on Vercel
    // the lazy connect in app.ts retries on the next request.
    throw error;
  }
};

export default connectDB;
