import { Router } from "express";
import { auth, requireAdmin } from "../middleware/auth";
import { deleteUser, listUsers, setBanned } from "../controllers/admin_controller";

const router = Router();
router.use(auth as any, requireAdmin as any);

router.get("/users", listUsers);
router.put("/users/:id/ban", setBanned);
router.delete("/users/:id", deleteUser);

export default router;

/**
 * @openapi
 * /v1/api/admin/users:
 *   get:
 *     summary: List or search users (admin only), 20 per page
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: q, schema: { type: string }, description: "Matches username or email" }
 *       - { in: query, name: page, schema: { type: integer, minimum: 1 } }
 *     responses:
 *       200: { description: "{ users, pagination }" }
 *       403: { description: Not an admin }
 * /v1/api/admin/users/{id}/ban:
 *   put:
 *     summary: Ban or unban a user (admin only)
 *     description: Blocks login and identity routes at once; the gateway blocks every other service within 30 s.
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [banned]
 *             properties:
 *               banned: { type: boolean }
 *     responses:
 *       200: { description: Updated }
 *       400: { description: Bad body, own account, or target is an admin }
 *       404: { description: User not found }
 * /v1/api/admin/users/{id}:
 *   delete:
 *     summary: Delete a user and their friend records (admin only)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Deleted }
 *       400: { description: Own account, or target is an admin }
 *       404: { description: User not found }
 */
