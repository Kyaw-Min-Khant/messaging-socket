import { Router } from "express";
import {
  sendOtp,
  register,
  login,
  logout,
  getUser,
  updateFcmToken,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  changePassword,
} from "../controllers/auth_controller";
import { auth } from "../middleware/auth";

const router = Router();

// Public routes
// Under /register/ so the gateway's auth rate limiter covers it too.
router.post("/register/send-otp", sendOtp);
router.post("/register", register);
router.post("/login", login);
// Under /password so the gateway's auth rate limiter covers it too.
router.post("/password/forgot", forgotPassword);
router.post("/password/verify-otp", verifyResetOtp);
router.post("/password/reset", resetPassword);

// Protected routes
router.get("/user", auth as any, getUser as any);
router.post("/logout", auth as any, logout as any);
router.put("/fcmtoken", auth as any, updateFcmToken as any);
router.put("/password", auth as any, changePassword as any);

export default router;

/**
 * @openapi
 * /v1/api/auth/register/send-otp:
 *   post:
 *     summary: Email a 6-digit sign-up code (valid 10 minutes, one per minute)
 *     tags:
 *       - Auth
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: "johndoe@example.com"
 *     responses:
 *       200:
 *         description: Code sent
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessMessage'
 *       400:
 *         description: Invalid email, email already registered, or asked again within a minute
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       503:
 *         description: The email could not be sent
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */

/**
 * @openapi
 * /v1/api/auth/register:
 *   post:
 *     summary: Register a new user
 *     tags:
 *       - Auth
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - email
 *               - password
 *               - otp
 *             properties:
 *               otp:
 *                 type: string
 *                 description: Code from POST /v1/api/auth/register/send-otp
 *                 example: "482913"
 *               username:
 *                 type: string
 *                 minLength: 3
 *                 maxLength: 30
 *                 example: "johndoe"
 *               email:
 *                 type: string
 *                 format: email
 *                 example: "johndoe@example.com"
 *               password:
 *                 type: string
 *                 minLength: 6
 *                 example: "securepassword"
 *     responses:
 *       201:
 *         description: User registered successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessMessage'
 *             example:
 *               success: true
 *               message: "User registered successfully"
 *       400:
 *         description: Validation error (missing fields, short username/password)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       409:
 *         description: Email or username already exists
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *             example:
 *               success: false
 *               message: "email already exists."
 *       429:
 *         description: Too many registration attempts (10 per 15 min)
 */

/**
 * @openapi
 * /v1/api/auth/login:
 *   post:
 *     summary: Login and get JWT token
 *     tags:
 *       - Auth
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - password
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: "johndoe@example.com"
 *               password:
 *                 type: string
 *                 example: "securepassword"
 *               fcmtoken:
 *                 type: string
 *                 description: Firebase Cloud Messaging token for push notifications (optional)
 *                 example: "fcm_token_here"
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Login successful"
 *                 data:
 *                   type: object
 *                   properties:
 *                     token:
 *                       type: string
 *                       description: JWT bearer token. Pass in the Authorization header as "Bearer <token>"
 *                       example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *       400:
 *         description: Missing email or password
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       401:
 *         description: Invalid credentials
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       429:
 *         description: Too many login attempts (10 per 15 min)
 */

/**
 * @openapi
 * /v1/api/auth/password/forgot:
 *   post:
 *     summary: Email a 6-digit password-reset code (valid 10 minutes, one per minute)
 *     description: Replies the same whether or not the email is registered.
 *     tags:
 *       - Auth
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: "johndoe@example.com"
 *     responses:
 *       200:
 *         description: Code sent (if the account exists)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessMessage'
 *       400:
 *         description: Invalid email, or asked again within a minute
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       503:
 *         description: The email could not be sent
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */

/**
 * @openapi
 * /v1/api/auth/password/verify-otp:
 *   post:
 *     summary: "Forgot password step 2: check the emailed code, get a one-time resetToken (valid 10 minutes)"
 *     tags:
 *       - Auth
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, otp]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: "johndoe@example.com"
 *               otp:
 *                 type: string
 *                 description: Code from POST /v1/api/auth/password/forgot
 *                 example: "482913"
 *     responses:
 *       200:
 *         description: Code is correct
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: "Code verified" }
 *                 data:
 *                   type: object
 *                   properties:
 *                     resetToken: { type: string }
 *       400:
 *         description: Wrong or expired code (5 wrong tries voids it)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */

/**
 * @openapi
 * /v1/api/auth/password/reset:
 *   post:
 *     summary: "Forgot password step 3: set the new password with the resetToken"
 *     description: Older clients may send email + otp instead of resetToken.
 *     tags:
 *       - Auth
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [password]
 *             properties:
 *               resetToken:
 *                 type: string
 *                 description: From POST /v1/api/auth/password/verify-otp (single use)
 *               password:
 *                 type: string
 *                 minLength: 6
 *                 example: "newsecurepassword"
 *               confirmPassword:
 *                 type: string
 *                 description: Optional; must equal password when sent
 *               email:
 *                 type: string
 *                 format: email
 *                 description: Legacy, with otp
 *               otp:
 *                 type: string
 *                 description: Legacy, with email
 *     responses:
 *       200:
 *         description: Password reset
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessMessage'
 *       400:
 *         description: Short or mismatched password, or expired/used token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */

/**
 * @openapi
 * /v1/api/auth/password:
 *   put:
 *     summary: Change the current user's password
 *     tags:
 *       - Auth
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [currentPassword, newPassword]
 *             properties:
 *               currentPassword:
 *                 type: string
 *                 example: "securepassword"
 *               newPassword:
 *                 type: string
 *                 minLength: 6
 *                 example: "newsecurepassword"
 *     responses:
 *       200:
 *         description: Password changed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessMessage'
 *       400:
 *         description: Missing fields, short password, or same as current
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       401:
 *         description: Not logged in, or current password is incorrect
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */

/**
 * @openapi
 * /v1/api/auth/user:
 *   get:
 *     summary: Get the currently authenticated user
 *     tags:
 *       - Auth
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current user data
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *       401:
 *         description: Missing or invalid token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */

/**
 * @openapi
 * /v1/api/auth/logout:
 *   post:
 *     summary: Logout the current user
 *     description: Sets the user's online status to false and invalidates the server-side user cache.
 *     tags:
 *       - Auth
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Logout successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessMessage'
 *             example:
 *               success: true
 *               message: "Logout successful"
 *       401:
 *         description: Missing or invalid token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */

/**
 * @openapi
 * /v1/api/auth/fcmtoken:
 *   put:
 *     summary: Update Firebase Cloud Messaging token
 *     description: Call this after the client receives a refreshed FCM token from Firebase to keep push notifications working.
 *     tags:
 *       - Auth
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - fcmtoken
 *             properties:
 *               fcmtoken:
 *                 type: string
 *                 example: "fcm_device_token_here"
 *     responses:
 *       200:
 *         description: FCM token updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessMessage'
 *             example:
 *               success: true
 *               message: "FCM token updated"
 *       400:
 *         description: fcmtoken is required
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       401:
 *         description: Missing or invalid token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */

/**
 * @openapi
 * /socket.io:
 *   get:
 *     summary: Socket.IO real-time connection
 *     description: |
 *       Connect via Socket.IO for real-time messaging. Pass the JWT token in the handshake auth object — unauthenticated connections are rejected before they open.
 *
 *       ## Connection
 *       ```javascript
 *       const socket = io('http://localhost:3001', {
 *         auth: { token: 'your_jwt_token' }
 *       });
 *       ```
 *
 *       ## Client → Server Events
 *
 *       **authenticate** (optional, backward compat)
 *       - Payload: none required
 *       - Description: Triggers `authenticated` confirmation. Identity comes from the JWT handshake, not the payload.
 *
 *       **sendDirectMessage**
 *       - Payload: `{ recipientId: string, message: string, messageType?: "text" | "image" | "audio" | "file" }`
 *       - Description: Send a direct message. Creates a conversation if one doesn't exist.
 *
 *       **typing**
 *       - Payload: `{ recipientId: string, isTyping: boolean }`
 *       - Description: Broadcast typing indicator to the recipient.
 *
 *       **markAsRead**
 *       - Payload: `{ messageId: string, senderId: string }`
 *       - Description: Mark a message as seen. Persists `status: "seen"` and `seenAt` to the database and notifies the sender.
 *
 *       ## Server → Client Events
 *
 *       **authenticated**
 *       - Payload: `{ user: { id: string, username: string } }`
 *
 *       **messageSent**
 *       - Payload: `{ _id, conversationId, senderId, senderUsername, recipientId, message, messageType, timestamp, status: "sent" }`
 *       - Description: Confirmed by server after message is saved. Emitted only to sender.
 *
 *       **newDirectMessage**
 *       - Payload: same as `messageSent` but `status: "delivered"`
 *       - Description: Emitted to the recipient when they are online. Message is automatically marked `delivered` in the database.
 *
 *       **userOnline** / **userOffline**
 *       - Payload: `{ id: string, username: string, isOnline: boolean, lastSeen?: string }`
 *
 *       **userTyping**
 *       - Payload: `{ senderId: string, senderUsername: string, isTyping: boolean }`
 *
 *       **messageRead**
 *       - Payload: `{ messageId: string, readBy: string, readAt: string }`
 *       - Description: Emitted to the original sender when their message is marked as read.
 *
 *       **error**
 *       - Payload: `{ message: string }`
 *     tags:
 *       - WebSocket
 *     responses:
 *       101:
 *         description: WebSocket upgrade successful
 *       401:
 *         description: Missing or invalid JWT token in handshake auth
 */
