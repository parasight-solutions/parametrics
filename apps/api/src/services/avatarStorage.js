import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, unlink, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import sharp from "sharp";

import { detectImageType } from "./postImageStorage.js";

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const avatarKey = /^[0-9a-f]{64}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.webp$/;
const ownerPrefix = (userId) => createHash("sha256").update(userId).digest("hex");

function resolveConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const directory = env.USER_AVATAR_DIR;
  const base = env.USER_AVATAR_PUBLIC_BASE_URL;
  if (production && (!directory || !path.isAbsolute(directory) || !base)) {
    throw new Error("Configure USER_AVATAR_DIR as an absolute persistent path and USER_AVATAR_PUBLIC_BASE_URL as an HTTPS /avatars URL");
  }
  const url = new URL(base || `http://localhost:${env.PORT || 5050}/avatars`);
  if (!(production ? ["https:"] : ["http:", "https:"]).includes(url.protocol) ||
      url.username || url.password || url.search || url.hash ||
      !url.pathname.replace(/\/$/, "").endsWith("/avatars")) {
    throw new Error("Invalid USER_AVATAR_PUBLIC_BASE_URL");
  }
  return { root: path.resolve(directory || "avatars"), publicBase: url.href.replace(/\/$/, "") };
}

export async function validateAvatarStorage() {
  const { root } = resolveConfig();
  await mkdir(root, { recursive: true });
  await access(root, constants.R_OK | constants.W_OK);
}

export function createAvatarStorage({ root, publicBase } = resolveConfig()) {
  const filePath = (key) => typeof key === "string" && avatarKey.test(key) ? path.join(root, key) : null;
  return {
    filePath,
    async save(userId, buffer) {
      if (!Buffer.isBuffer(buffer) || !buffer.length) {
        throw Object.assign(new Error("Select a profile photo"), { code: "invalid_image" });
      }
      if (buffer.length > AVATAR_MAX_BYTES) {
        throw Object.assign(new Error("Profile photo must be at most 2 MiB"), { code: "image_too_large" });
      }
      let image;
      try {
        detectImageType(buffer);
        image = await sharp(buffer, { limitInputPixels: 16_000_000 })
          .rotate()
          .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
          .webp()
          .toBuffer();
      } catch {
        throw Object.assign(new Error("Choose a valid JPG, PNG or WebP image up to 16 megapixels"), { code: "invalid_image" });
      }
      const key = `${ownerPrefix(userId)}-${randomUUID()}.webp`;
      const target = filePath(key);
      await mkdir(root, { recursive: true });
      try {
        await writeFile(target, image, { flag: "wx" });
      } catch (error) {
        if (error.code !== "EEXIST") await unlink(target).catch(() => {});
        throw error;
      }
      return { key, photo: { url: `${publicBase}/${key}` } };
    },
    async remove(userId, key) {
      const target = filePath(key);
      if (!target || !key.startsWith(`${ownerPrefix(userId)}-`)) return;
      await unlink(target).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    },
  };
}

export function serveAvatar(req, res, next) {
  const target = createAvatarStorage().filePath(req.params.key);
  if (!target) return res.sendStatus(404);
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  res.set("Cache-Control", "no-store");
  res.type("webp");
  return res.sendFile(target, { cacheControl: false }, (error) => {
    if (!error) return;
    if ((error.status === 404 || error.code === "ENOENT") && !res.headersSent) {
      res.sendStatus(404);
      return;
    }
    next(error);
  });
}
