import admin from "firebase-admin";

const initializeFirebase = (): void => {
  if (admin.apps.length > 0) return;

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");

  if (!projectId || !clientEmail || !privateKey) {
    if (process.env.NODE_ENV === "development") {
      console.warn("⚠️  Firebase credentials not set — push notifications are off");
      return;
    }
    throw new Error("Firebase credentials missing");
  }

  admin.initializeApp({
    credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
  });
  console.log("✅ Firebase Admin SDK initialized");
};

export default initializeFirebase;
